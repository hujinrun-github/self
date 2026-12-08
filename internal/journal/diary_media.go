package journal

import (
	"bytes"
	"encoding/binary"
	"errors"
	"strings"
)

// Media MIME is determined from the file structure, never from a supplied
// extension or multipart Content-Type. The allowed containers are browser-native
// image, MP3/WAV/Ogg/WebM audio and MP4/QuickTime/WebM video.
func detectDiaryMedia(data []byte) (string, string, error) {
	invalid := errors.New("Choose a valid JPEG, PNG, WebP, MP3, WAV, Ogg, M4A, MP4, MOV or WebM file")
	if validWave(data) {
		return "audio", "audio/wav", nil
	}
	if validOggAudio(data) {
		return "audio", "audio/ogg", nil
	}
	if kind, quicktime, ok := inspectMP4(data); ok {
		if kind == "audio" {
			return kind, "audio/mp4", nil
		}
		if quicktime {
			return kind, "video/quicktime", nil
		}
		return kind, "video/mp4", nil
	}
	if kind, ok := inspectWebM(data); ok {
		return kind, kind + "/webm", nil
	}
	if validMP3(data) {
		return "audio", "audio/mpeg", nil
	}
	return "", "", invalid
}
func validWave(d []byte) bool {
	if len(d) < 44 || string(d[:4]) != "RIFF" || string(d[8:12]) != "WAVE" {
		return false
	}
	end := uint64(binary.LittleEndian.Uint32(d[4:8])) + 8
	if end > uint64(len(d)) || end < 44 {
		return false
	}
	hasFormat, hasData := false, false
	for pos := uint64(12); pos+8 <= end; {
		size := uint64(binary.LittleEndian.Uint32(d[pos+4 : pos+8]))
		start := pos + 8
		if size > end-start {
			return false
		}
		switch string(d[pos : pos+4]) {
		case "fmt ":
			if size < 16 {
				return false
			}
			format := binary.LittleEndian.Uint16(d[start : start+2])
			channels := binary.LittleEndian.Uint16(d[start+2 : start+4])
			rate := binary.LittleEndian.Uint32(d[start+4 : start+8])
			if (format != 1 && format != 3 && format != 0xfffe) || channels < 1 || channels > 32 || rate == 0 {
				return false
			}
			hasFormat = true
		case "data":
			hasData = size > 0
		}
		pos = start + size + (size % 2)
	}
	return hasFormat && hasData
}
func validOggAudio(d []byte) bool {
	if len(d) < 28 || string(d[:4]) != "OggS" || d[4] != 0 {
		return false
	}
	segments := int(d[26])
	if len(d) < 27+segments {
		return false
	}
	size := 0
	for _, n := range d[27 : 27+segments] {
		size += int(n)
	}
	start := 27 + segments
	if size == 0 || size > len(d)-start {
		return false
	}
	packet := d[start : start+size]
	return (len(packet) >= 19 && bytes.HasPrefix(packet, []byte("OpusHead"))) || (len(packet) >= 30 && bytes.HasPrefix(packet, []byte("\x01vorbis")))
}
func validMP3(d []byte) bool {
	start := 0
	if len(d) >= 10 && string(d[:3]) == "ID3" {
		for _, b := range d[6:10] {
			if b&0x80 != 0 {
				return false
			}
		}
		size := (int(d[6]) << 21) | (int(d[7]) << 14) | (int(d[8]) << 7) | int(d[9])
		start = 10 + size
		if d[5]&0x10 != 0 {
			start += 10
		}
		if start > len(d) {
			return false
		}
	}
	// Two consecutive complete MPEG frames with compatible version/layer/sample
	// rate are required. Looking for one sync word inside arbitrary payloads
	// misclassifies compressed MP4, Ogg and WebM bytes as MP3.
	length, signature, ok := mp3Frame(d[start:])
	if !ok || length > len(d)-start {
		return false
	}
	next := start + length
	length, nextSignature, ok := mp3Frame(d[next:])
	return ok && signature == nextSignature && length <= len(d)-next
}
func mp3Frame(d []byte) (int, uint32, bool) {
	if len(d) < 4 {
		return 0, 0, false
	}
	h := binary.BigEndian.Uint32(d[:4])
	if h>>21 != 0x7ff {
		return 0, 0, false
	}
	version := (h >> 19) & 3
	layer := (h >> 17) & 3
	bi := (h >> 12) & 15
	si := (h >> 10) & 3
	if version == 1 || layer == 0 || bi == 0 || bi == 15 || si == 3 {
		return 0, 0, false
	}
	rates := []int{44100, 48000, 32000}
	rate := rates[si]
	if version == 2 {
		rate /= 2
	} else if version == 0 {
		rate /= 4
	}
	var kbps int
	if version == 3 {
		tables := [][]int{{}, {0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320}, {0, 32, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320, 384}, {0, 32, 64, 96, 128, 160, 192, 224, 256, 288, 320, 352, 384, 416, 448}}
		kbps = tables[layer][bi]
	} else if layer == 3 {
		kbps = []int{0, 32, 48, 56, 64, 80, 96, 112, 128, 144, 160, 176, 192, 224, 256}[bi]
	} else {
		kbps = []int{0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160}[bi]
	}
	padding := int((h >> 9) & 1)
	length := 144*kbps*1000/rate + padding
	if layer == 3 {
		length = (12*kbps*1000/rate + padding) * 4
	} else if layer == 1 && version != 3 {
		length = 72*kbps*1000/rate + padding
	}
	return length, h & ((3 << 19) | (3 << 17) | (3 << 10)), length >= 4
}
func inspectMP4(d []byte) (string, bool, bool) {
	foundType, hasMedia, hasMovie, video, audio, quicktime := false, false, false, false, false, false
	count := 0
	var walk func([]byte, int) bool
	walk = func(part []byte, depth int) bool {
		if depth > 5 {
			return false
		}
		for pos := 0; pos < len(part); {
			if len(part)-pos < 8 {
				return false
			}
			count++
			if count > 100000 {
				return false
			}
			size := uint64(binary.BigEndian.Uint32(part[pos : pos+4]))
			header := 8
			if size == 1 {
				if len(part)-pos < 16 {
					return false
				}
				size = binary.BigEndian.Uint64(part[pos+8 : pos+16])
				header = 16
			} else if size == 0 {
				size = uint64(len(part) - pos)
			}
			if size < uint64(header) || size > uint64(len(part)-pos) {
				return false
			}
			kind := string(part[pos+4 : pos+8])
			body := part[pos+header : pos+int(size)]
			switch kind {
			case "ftyp":
				if depth != 0 || len(body) < 8 {
					return false
				}
				foundType = true
				quicktime = string(body[:4]) == "qt  "
			case "mdat":
				if depth == 0 && len(body) > 0 {
					hasMedia = true
				}
			case "moov":
				hasMovie = true
				if !walk(body, depth+1) {
					return false
				}
			case "trak", "mdia":
				if !walk(body, depth+1) {
					return false
				}
			case "hdlr":
				if len(body) < 12 {
					return false
				}
				handler := string(body[8:12])
				if handler == "vide" {
					video = true
				}
				if handler == "soun" {
					audio = true
				}
			}
			pos += int(size)
		}
		return true
	}
	if len(d) < 16 || !walk(d, 0) || !foundType || !hasMovie || !hasMedia {
		return "", false, false
	}
	if video {
		return "video", quicktime, true
	}
	if audio {
		return "audio", false, true
	}
	return "", false, false
}
func ebmlInteger(d []byte, id bool) (value uint64, length int, unknown bool, ok bool) {
	if len(d) == 0 || d[0] == 0 {
		return 0, 0, false, false
	}
	mask := byte(0x80)
	length = 1
	for d[0]&mask == 0 {
		mask >>= 1
		length++
	}
	if length > 8 || (id && length > 4) || len(d) < length {
		return 0, 0, false, false
	}
	first := d[0]
	if !id {
		first &= mask - 1
	}
	value = uint64(first)
	for _, b := range d[1:length] {
		value = value<<8 | uint64(b)
	}
	unknown = !id && value == (uint64(1)<<(7*length))-1
	return value, length, unknown, true
}
func inspectWebM(d []byte) (string, bool) {
	if !bytes.HasPrefix(d, []byte{0x1a, 0x45, 0xdf, 0xa3}) {
		return "", false
	}
	doc, segment, cluster, video, audio := false, false, false, false, false
	count := 0
	var walk func([]byte, int) bool
	walk = func(part []byte, depth int) bool {
		if depth > 6 {
			return false
		}
		for pos := 0; pos < len(part); {
			count++
			if count > 100000 {
				return false
			}
			id, n, _, ok := ebmlInteger(part[pos:], true)
			if !ok {
				return false
			}
			pos += n
			size, n, unknown, ok := ebmlInteger(part[pos:], false)
			if !ok {
				return false
			}
			pos += n
			if unknown {
				size = uint64(len(part) - pos)
			}
			if size > uint64(len(part)-pos) {
				return false
			}
			body := part[pos : pos+int(size)]
			switch id {
			case 0x1a45dfa3, 0x1654ae6b, 0xae:
				if !walk(body, depth+1) {
					return false
				}
			case 0x18538067:
				segment = true
				if !walk(body, depth+1) {
					return false
				}
			case 0x4282:
				doc = strings.TrimRight(string(body), "\x00") == "webm"
			case 0x83:
				if len(body) != 1 {
					return false
				}
				if body[0] == 1 {
					video = true
				}
				if body[0] == 2 {
					audio = true
				}
			case 0x1f43b675:
				cluster = len(body) > 0
			}
			pos += int(size)
		}
		return true
	}
	if !walk(d, 0) || !doc || !segment || !cluster {
		return "", false
	}
	if video {
		return "video", true
	}
	return "audio", audio
}
