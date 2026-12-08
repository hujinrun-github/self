package journal

import (
	"bytes"
	"context"
	"database/sql"
	"database/sql/driver"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"strconv"
	"testing"
	"time"
)

// This driver exercises the real SQL path while counting database round trips;
// tests need neither a production connection nor a PostgreSQL test instance.
type diaryReadCall struct{ start, length int64 }
type diaryChunkDriver struct {
	data  []byte
	calls []diaryReadCall
	fail  error
	after func()
}

func (d *diaryChunkDriver) Open(string) (driver.Conn, error) { return &diaryChunkConn{d}, nil }
func (d *diaryChunkDriver) Connect(context.Context) (driver.Conn, error) {
	return &diaryChunkConn{d}, nil
}
func (d *diaryChunkDriver) Driver() driver.Driver { return d }

type diaryChunkConn struct{ source *diaryChunkDriver }

func (c *diaryChunkConn) Prepare(string) (driver.Stmt, error) {
	return nil, errors.New("unexpected prepared statement")
}
func (c *diaryChunkConn) Close() error { return nil }
func (c *diaryChunkConn) Begin() (driver.Tx, error) {
	return nil, errors.New("unexpected transaction")
}
func (c *diaryChunkConn) QueryContext(ctx context.Context, query string, args []driver.NamedValue) (driver.Rows, error) {
	if err := ctx.Err(); err != nil {
		return nil, err
	}
	if query != `SELECT substring(data FROM $2::integer FOR $3::integer) FROM diary_assets WHERE id=$1` || len(args) != 3 || args[0].Value != int64(17) {
		return nil, errors.New("unexpected media query")
	}
	start, length := args[1].Value.(int64), args[2].Value.(int64)
	c.source.calls = append(c.source.calls, diaryReadCall{start, length})
	if c.source.fail != nil {
		return nil, c.source.fail
	}
	if start < 1 || length < 1 || length > diaryReadAheadBytes {
		return nil, errors.New("invalid or unbounded media read")
	}
	from := min(start-1, int64(len(c.source.data)))
	to := min(from+length, int64(len(c.source.data)))
	chunk := c.source.data[from:to]
	if c.source.after != nil {
		c.source.after()
	}
	return &diaryChunkRows{chunk: chunk}, nil
}

type diaryChunkRows struct {
	chunk []byte
	done  bool
}

func (r *diaryChunkRows) Columns() []string { return []string{"substring"} }
func (r *diaryChunkRows) Close() error      { return nil }
func (r *diaryChunkRows) Next(values []driver.Value) error {
	if r.done {
		return io.EOF
	}
	r.done = true
	values[0] = r.chunk
	return nil
}

func newTestDiaryReader(t *testing.T, data []byte) (*diaryBlobReader, *diaryChunkDriver) {
	t.Helper()
	source := &diaryChunkDriver{data: data}
	database := sql.OpenDB(source)
	database.SetMaxOpenConns(1)
	t.Cleanup(func() { _ = database.Close() })
	return &diaryBlobReader{ctx: context.Background(), db: database, id: 17, size: int64(len(data))}, source
}

func diaryTestBytes(length int) []byte {
	data := make([]byte, length)
	for index := range data {
		data[index] = byte(index*31 + index/251)
	}
	return data
}

func TestDiaryBlobReaderReadAheadBoundsDatabaseQueries(t *testing.T) {
	data := diaryTestBytes(2123830)
	reader, source := newTestDiaryReader(t, data)
	var actual bytes.Buffer
	small := make([]byte, 32<<10)
	for {
		n, err := reader.Read(small)
		actual.Write(small[:n])
		if errors.Is(err, io.EOF) {
			break
		}
		if err != nil {
			t.Fatal(err)
		}
	}
	if !bytes.Equal(actual.Bytes(), data) {
		t.Fatal("read-ahead changed media bytes")
	}
	wantQueries := (len(data) + diaryReadAheadBytes - 1) / diaryReadAheadBytes
	if len(source.calls) != wantQueries || wantQueries != 5 {
		t.Fatalf("2.1 MB in 32 KiB reads used %d queries, want %d", len(source.calls), wantQueries)
	}
	for index, call := range source.calls {
		wantStart := int64(index*diaryReadAheadBytes + 1)
		wantLength := min(int64(diaryReadAheadBytes), int64(len(data))-wantStart+1)
		if call.start != wantStart || call.length != wantLength {
			t.Fatalf("query %d = %+v, want start=%d length=%d", index, call, wantStart, wantLength)
		}
	}
}

func TestDiaryBlobReaderSeekReusesOnlyItsCurrentWindow(t *testing.T) {
	data := diaryTestBytes(2*diaryReadAheadBytes + 123)
	reader, source := newTestDiaryReader(t, data)
	assertRead := func(offset int64, size int) {
		t.Helper()
		actual := make([]byte, size)
		if _, err := io.ReadFull(reader, actual); err != nil || !bytes.Equal(actual, data[offset:offset+int64(size)]) {
			t.Fatalf("read at %d: error=%v bytes_match=%v", offset, err, bytes.Equal(actual, data[offset:offset+int64(size)]))
		}
	}
	assertRead(0, 64)
	if position, err := reader.Seek(123, io.SeekStart); err != nil || position != 123 {
		t.Fatalf("seek start: %d %v", position, err)
	}
	assertRead(123, 37)
	if position, err := reader.Seek(-10, io.SeekCurrent); err != nil || position != 150 {
		t.Fatalf("seek current: %d %v", position, err)
	}
	assertRead(150, 15)
	if len(source.calls) != 1 {
		t.Fatal("seeking within the fetched window queried the database again")
	}
	if position, err := reader.Seek(-20, io.SeekEnd); err != nil || position != int64(len(data)-20) {
		t.Fatalf("seek end: %d %v", position, err)
	}
	assertRead(int64(len(data)-20), 20)
	if n, err := reader.Read(make([]byte, 1)); n != 0 || !errors.Is(err, io.EOF) {
		t.Fatalf("EOF: n=%d error=%v", n, err)
	}
	if len(source.calls) != 2 || source.calls[1].length != 20 {
		t.Fatalf("tail read fetched beyond the file: %+v", source.calls)
	}
	_, _ = reader.Seek(0, io.SeekStart)
	assertRead(0, 12)
	if len(source.calls) != 3 {
		t.Fatal("backward seek outside the evicted window did not refill")
	}
	position := reader.offset
	for _, seek := range []struct {
		offset int64
		whence int
	}{{-1, io.SeekStart}, {0, 99}, {int64(^uint64(0) >> 1), io.SeekCurrent}} {
		if _, err := reader.Seek(seek.offset, seek.whence); err == nil || reader.offset != position {
			t.Fatal("invalid seek changed the reader position")
		}
	}
	_, _ = reader.Seek(100, io.SeekEnd)
	if n, err := reader.Read(make([]byte, 1)); n != 0 || !errors.Is(err, io.EOF) || len(source.calls) != 3 {
		t.Fatalf("seek beyond EOF: n=%d error=%v queries=%d", n, err, len(source.calls))
	}
}

func TestDiaryBlobReaderEmptyLargeAndTruncatedReads(t *testing.T) {
	data := diaryTestBytes(diaryReadAheadBytes + 7)
	reader, source := newTestDiaryReader(t, data)
	if n, err := reader.Read(nil); n != 0 || err != nil || len(source.calls) != 0 {
		t.Fatal("zero-length read touched the database")
	}
	large := make([]byte, 2*diaryReadAheadBytes)
	if n, err := reader.Read(large); err != nil || n != diaryReadAheadBytes || !bytes.Equal(large[:n], data[:n]) {
		t.Fatalf("large read must remain bounded: n=%d error=%v", n, err)
	}
	if n, err := reader.Read(large); err != nil || n != 7 || !bytes.Equal(large[:n], data[diaryReadAheadBytes:]) {
		t.Fatalf("last partial window: n=%d error=%v", n, err)
	}
	if n, err := reader.Read(large); n != 0 || !errors.Is(err, io.EOF) || len(source.calls) != 2 {
		t.Fatalf("final EOF: n=%d error=%v queries=%d", n, err, len(source.calls))
	}
	truncated, _ := newTestDiaryReader(t, data[:32])
	truncated.size = 64
	if n, err := truncated.Read(large); n != 0 || !errors.Is(err, io.ErrUnexpectedEOF) || truncated.offset != 0 {
		t.Fatalf("truncated stored media: n=%d error=%v offset=%d", n, err, truncated.offset)
	}
	empty, emptySource := newTestDiaryReader(t, nil)
	if n, err := empty.Read(large); n != 0 || !errors.Is(err, io.EOF) || len(emptySource.calls) != 0 {
		t.Fatal("empty asset was queried")
	}
}

func TestDiaryBlobReaderCancellationAndDatabaseFailures(t *testing.T) {
	data := diaryTestBytes(diaryReadAheadBytes + 7)
	reader, source := newTestDiaryReader(t, data)
	ctx, cancel := context.WithCancel(context.Background())
	reader.ctx = ctx
	if n, err := reader.Read(make([]byte, 32)); err != nil || n != 32 {
		t.Fatalf("initial read: n=%d error=%v", n, err)
	}
	cancel()
	if n, err := reader.Read(make([]byte, 32)); n != 0 || !errors.Is(err, context.Canceled) || len(source.calls) != 1 {
		t.Fatal("canceled request continued reading cached media")
	}
	duringQuery, duringSource := newTestDiaryReader(t, data)
	ctx, cancel = context.WithCancel(context.Background())
	duringQuery.ctx = ctx
	duringSource.after = cancel
	if n, err := duringQuery.Read(make([]byte, 32)); n != 0 || !errors.Is(err, context.Canceled) || duringQuery.offset != 0 {
		t.Fatal("cancellation during fetch emitted media")
	}
	failing, failureSource := newTestDiaryReader(t, data)
	expected := errors.New("synthetic database failure")
	failureSource.fail = expected
	if n, err := failing.Read(make([]byte, 32)); n != 0 || !errors.Is(err, expected) || failing.offset != 0 {
		t.Fatal("database error was hidden or changed position")
	}
	failureSource.fail = nil
	if n, err := failing.Read(make([]byte, 32)); err != nil || n != 32 || len(failureSource.calls) != 2 {
		t.Fatal("retry after a failed fetch did not restart at the same position")
	}
}

func TestDiaryBlobReaderServeContentKeepsHeadAndRangesCorrect(t *testing.T) {
	data := diaryTestBytes(2*diaryReadAheadBytes + 123)
	for _, test := range []struct {
		method, byteRange string
		status            int
		queries           int
		body              []byte
		maximumFetch      int64
	}{
		{"HEAD", "", http.StatusOK, 0, nil, 0},
		{"GET", "bytes=0-0", http.StatusPartialContent, 1, data[:1], 16},
		{"GET", "bytes=2-9", http.StatusPartialContent, 1, data[2:10], 128},
		{"GET", "bytes=" + strconv.Itoa(len(data)-10) + "-", http.StatusPartialContent, 1, data[len(data)-10:], 160},
		{"GET", "bytes=99999999-", http.StatusRequestedRangeNotSatisfiable, 0, nil, 0},
	} {
		t.Run(test.method+test.byteRange, func(t *testing.T) {
			reader, source := newTestDiaryReader(t, data)
			request := httptest.NewRequest(test.method, "/private-media", nil)
			if test.byteRange != "" {
				request.Header.Set("Range", test.byteRange)
			}
			response := httptest.NewRecorder()
			response.Header().Set("Content-Type", "video/mp4")
			http.ServeContent(privateMediaWriter{response}, request, "private.mp4", time.Time{}, reader)
			if response.Code != test.status || len(source.calls) != test.queries {
				t.Fatalf("status=%d queries=%d, want %d/%d", response.Code, len(source.calls), test.status, test.queries)
			}
			for _, call := range source.calls {
				if call.length > test.maximumFetch {
					t.Fatalf("tiny range fetched %d bytes, limit %d", call.length, test.maximumFetch)
				}
			}
			if test.status != http.StatusRequestedRangeNotSatisfiable && !bytes.Equal(response.Body.Bytes(), test.body) {
				t.Fatal("range or HEAD returned different bytes")
			}
			if response.Header().Get("Cache-Control") != "private, no-store" {
				t.Fatal("private media response lost its cache protection")
			}
		})
	}
}
