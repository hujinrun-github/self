import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { createMemoryRouter, RouterProvider } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { diaryAPI } from "./api";
import { DiaryEntryPage } from "./DiaryEntryPage";
import { DiaryAdminPage } from "./DiaryAdminPage";
import { DiaryRecorder } from "./DiaryRecorder";
import type { DiaryEntry, DiaryNotebook } from "./types";
import { editorText, replaceEditorText, selectEditorText } from "../../test/prose";

const session = vi.hoisted(() => ({ expired: false, checking: false, setExpired: vi.fn(), listeners: new Set<() => void>() }));
vi.mock("./useDiaryAdminSession", async () => {
  const { useSyncExternalStore } = await import("react");
  return { useDiaryAdminSession: () => {
    useSyncExternalStore((listener) => { session.listeners.add(listener); return () => { session.listeners.delete(listener); }; }, () => session.expired);
    return session;
  } };
});

let constructorFails = false;
let startFails = false;
class RecorderStub {
  static instances: RecorderStub[] = [];
  static isTypeSupported = () => true;
  state = "inactive";
  mimeType = "audio/mp4";
  ondataavailable: ((event: BlobEvent) => void) | null = null;
  onstop: (() => void) | null = null;
  onerror: (() => void) | null = null;
  constructor() {
    if (constructorFails) throw new Error("Constructor failed");
    RecorderStub.instances.push(this);
  }
  start = vi.fn(() => { if (startFails) throw new Error("Start failed"); this.state = "recording"; });
  stop = vi.fn(() => { this.state = "inactive"; this.onstop?.(); });
  pause = vi.fn(() => { this.state = "paused"; });
  resume = vi.fn(() => { this.state = "recording"; });
}
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((accept) => { resolve = accept; });
  return { promise, resolve };
}
function microphone() {
  const tracks = [{ stop: vi.fn() }, { stop: vi.fn() }];
  const stream = { getTracks: () => tracks } as unknown as MediaStream;
  return { tracks, stream };
}
function mountRecorder() { return render(<DiaryRecorder onFile={vi.fn()} onClose={vi.fn()} onUpload={vi.fn()} />); }
const book: DiaryNotebook = { id: 2, name: "日常", public_title: "", cover_color: "#789888", paper: "plain", public_enabled: false, has_password: false, archived: false, version: 1, created_at: "2026-12-08T12:00:00Z", updated_at: "2026-12-08T12:00:00Z" };
const entry: DiaryEntry = { id: 7, notebook_id: 2, title: "", body: "第一版", entry_date: "2026-12-08", attachments: [], version: 1, created_at: book.created_at, updated_at: book.updated_at };
function mountEditor(path = "/admin/diary/new?notebook=2", realList = false) {
  const router = createMemoryRouter([
    { path: "/admin/diary/new", element: <DiaryEntryPage /> },
    { path: "/admin/diary/entries/:entryId", element: <DiaryEntryPage /> },
    { path: "/admin/diary", element: realList ? <DiaryAdminPage /> : <p>日记列表</p> },
  ], { initialEntries: [path] });
  const view = render(<RouterProvider router={router} />);
  return { router, ...view };
}

beforeEach(() => {
  constructorFails = false; startFails = false; RecorderStub.instances = [];
  session.expired = false; session.checking = false; session.setExpired.mockReset();
  vi.stubGlobal("MediaRecorder", RecorderStub);
  vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(() => {});
  vi.spyOn(HTMLMediaElement.prototype, "load").mockImplementation(() => {});
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); vi.useRealTimers(); });

describe("diary recording resource lifecycle", () => {
  it.each(["constructor", "start"])("releases every acquired track when recorder %s throws", async (failure) => {
    const input = microphone();
    const getUserMedia = vi.fn().mockResolvedValue(input.stream);
    vi.stubGlobal("navigator", Object.assign(Object.create(navigator), { mediaDevices: { getUserMedia } }));
    constructorFails = failure === "constructor"; startFails = failure === "start";
    mountRecorder();
    fireEvent.click(screen.getByRole("button", { name: "开始录音" }));
    await screen.findByRole("alert");
    expect(input.tracks.every((track) => track.stop.mock.calls.length > 0)).toBe(true);
    expect(screen.getByRole("button", { name: "开始录音" })).toBeEnabled();
  });

  it("stops tracks acquired after the recording sheet was dismissed", async () => {
    const permission = deferred<MediaStream>();
    const input = microphone();
    vi.stubGlobal("navigator", Object.assign(Object.create(navigator), { mediaDevices: { getUserMedia: vi.fn(() => permission.promise) } }));
    const view = mountRecorder();
    fireEvent.click(screen.getByRole("button", { name: "开始录音" }));
    expect(screen.getByRole("button", { name: "正在请求麦克风…" })).toBeDisabled();
    view.unmount();
    await act(async () => { permission.resolve(input.stream); });
    expect(input.tracks.every((track) => track.stop.mock.calls.length > 0)).toBe(true);
    expect(RecorderStub.instances).toHaveLength(0);
  });

  it("stops a recording when accumulated chunks exceed the upload memory limit", async () => {
    const input = microphone();
    vi.stubGlobal("navigator", Object.assign(Object.create(navigator), { mediaDevices: { getUserMedia: vi.fn().mockResolvedValue(input.stream) } }));
    mountRecorder();
    fireEvent.click(screen.getByRole("button", { name: "开始录音" }));
    await screen.findByRole("button", { name: "完成录音" });
    const recorder = RecorderStub.instances[0];
    const chunk = new Blob([new Uint8Array(16 * 1024 * 1024)], { type: "audio/mp4" });
    act(() => { recorder.ondataavailable?.({ data: chunk } as BlobEvent); recorder.ondataavailable?.({ data: chunk } as BlobEvent); });
    expect(recorder.stop).toHaveBeenCalledTimes(1);
    expect(input.tracks.every((track) => track.stop.mock.calls.length > 0)).toBe(true);
    expect(screen.getByRole("alert")).toHaveTextContent("录音超过 30 MB");
    expect(screen.queryByRole("button", { name: "添加到日记" })).not.toBeInTheDocument();
  });

  it("stops a late microphone grant after the editor session expires", async () => {
    const permission = deferred<MediaStream>(), input = microphone();
    vi.stubGlobal("navigator", Object.assign(Object.create(navigator), { mediaDevices: { getUserMedia: vi.fn(() => permission.promise) } }));
    vi.spyOn(diaryAPI, "adminBooks").mockResolvedValue({ items: [book] });
    mountEditor();
    await screen.findByLabelText("日记正文");
    fireEvent.click(screen.getByRole("button", { name: "语音" }));
    fireEvent.click(screen.getByRole("button", { name: "开始录音" }));
    act(() => { session.expired = true; session.listeners.forEach((listener) => listener()); });
    await screen.findByRole("heading", { name: "管理员登录已过期" });
    await act(async () => { permission.resolve(input.stream); });
    expect(input.tracks.every((track) => track.stop.mock.calls.length > 0)).toBe(true);
    expect(RecorderStub.instances).toHaveLength(0);
  });
});

describe("diary save concurrency", () => {
  it("autosaves formatting-only edits as metadata while keeping the searchable body plain", async () => {
    vi.spyOn(diaryAPI, "adminBooks").mockResolvedValue({ items: [book] });
    vi.spyOn(diaryAPI, "entry").mockResolvedValue({ ...entry, body: "记住今天" });
    const save = vi.spyOn(diaryAPI, "saveEntry").mockImplementation(async (_id, input) => ({ ...entry, ...input, version: 2 }));
    mountEditor("/admin/diary/entries/7");
    selectEditorText(await screen.findByRole("textbox", { name: "日记正文" }));
    vi.useFakeTimers();
    fireEvent.click(screen.getByRole("button", { name: "加粗" }));
    fireEvent.change(screen.getByLabelText("文字颜色"), { target: { value: "purple" } });
    await act(async () => { await vi.advanceTimersByTimeAsync(950); });
    expect(save).toHaveBeenCalledWith(7, expect.objectContaining({ body: "记住今天", text_styles: { body: [{ from: 0, to: 4, bold: true, color: "purple" }] } }));
  });

  it("autosaves paragraph indentation and its removal through the existing diary revision flow", async () => {
    const original = { ...entry, body: "第一段\n第二段" };
    vi.spyOn(diaryAPI, "adminBooks").mockResolvedValue({ items: [book] });
    vi.spyOn(diaryAPI, "entry").mockResolvedValue(original);
    const update = vi.spyOn(diaryAPI, "saveEntry").mockImplementation(async (_id, input) => ({ ...original, ...input, version: (input.version ?? 0) + 1 }));
    mountEditor("/admin/diary/entries/7");
    const body = await screen.findByRole("textbox", { name: "日记正文" });
    selectEditorText(body);
    vi.useFakeTimers();
    fireEvent.click(screen.getByRole("button", { name: "首行缩进" }));
    expect(editorText(body)).toBe("　　第一段\n　　第二段");
    await act(async () => { await vi.advanceTimersByTimeAsync(950); });
    expect(update).toHaveBeenLastCalledWith(7, expect.objectContaining({ body: "　　第一段\n　　第二段", version: 1 }));
    expect(screen.getByRole("status")).toHaveTextContent("已保存于");

    selectEditorText(body);
    fireEvent.click(screen.getByRole("button", { name: "取消缩进" }));
    await act(async () => { await vi.advanceTimersByTimeAsync(950); });
    expect(update).toHaveBeenLastCalledWith(7, expect.objectContaining({ body: original.body, version: 2 }));
    expect(editorText(body)).toBe(original.body);
  });

  it("creates once while typing continues, then saves the latest revision with PUT", async () => {
    vi.spyOn(diaryAPI, "adminBooks").mockResolvedValue({ items: [book] });
    const firstSave = deferred<DiaryEntry>();
    const create = vi.spyOn(diaryAPI, "createEntry").mockImplementation(() => firstSave.promise);
    const update = vi.spyOn(diaryAPI, "saveEntry").mockImplementation(async (_id, input) => ({ ...entry, ...input, version: (input.version ?? 0) + 1 }));
    const view = mountEditor();
    const body = await screen.findByLabelText("日记正文");
    vi.useFakeTimers();
    replaceEditorText(body, "第一版");
    await act(async () => { await vi.advanceTimersByTimeAsync(950); });
    expect(create).toHaveBeenCalledTimes(1);
    replaceEditorText(body, "保存过程中继续写下的第二版");
    await act(async () => { await vi.advanceTimersByTimeAsync(950); });
    expect(create).toHaveBeenCalledTimes(1);
    expect(update).not.toHaveBeenCalled();
    await act(async () => { firstSave.resolve(entry); });
    expect(update).toHaveBeenCalledTimes(1);
    expect(update).toHaveBeenCalledWith(7, expect.objectContaining({ body: "保存过程中继续写下的第二版", version: 1 }));
    expect(editorText(screen.getByLabelText("日记正文"))).toBe("保存过程中继续写下的第二版");
    expect(view.router.state.location.pathname).toBe("/admin/diary/entries/7");
    fireEvent.click(screen.getByRole("button", { name: "完成" }));
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    expect(screen.getByText("日记列表")).toBeInTheDocument();
    expect(screen.queryByRole("dialog", { name: "还有内容未保存" })).not.toBeInTheDocument();
  });

  it("continues autosaving after a clean online event performs a no-op save", async () => {
    vi.spyOn(diaryAPI, "adminBooks").mockResolvedValue({ items: [book] });
    vi.spyOn(diaryAPI, "entry").mockResolvedValue(entry);
    const update = vi.spyOn(diaryAPI, "saveEntry").mockImplementation(async (_id, input) => ({ ...entry, ...input, version: 2 }));
    mountEditor("/admin/diary/entries/7");
    const body = await screen.findByLabelText("日记正文");
    vi.useFakeTimers();
    fireEvent(window, new Event("online"));
    replaceEditorText(body, "联网后写下的新内容");
    await act(async () => { await vi.advanceTimersByTimeAsync(950); });
    expect(update).toHaveBeenCalledWith(7, expect.objectContaining({ body: "联网后写下的新内容", version: 1 }));
    expect(screen.getByRole("status")).toHaveTextContent("已保存于");
  });
});

describe("diary notebook navigation and logout", () => {
  const otherBook = { ...book, id: 3, name: "私密小事" };
  it("restores the requested notebook and keeps dropdown changes in the URL", async () => {
    vi.spyOn(diaryAPI, "adminBooks").mockResolvedValue({ items: [book, otherBook] });
    const list = vi.spyOn(diaryAPI, "entries").mockResolvedValue({ items: [], total: 0 });
    const router = createMemoryRouter([{ path: "/admin/diary", element: <DiaryAdminPage /> }], { initialEntries: ["/admin/diary?notebook=3"] });
    render(<RouterProvider router={router} />);
    const select = await screen.findByLabelText("选择日记本");
    expect(select).toHaveValue("3");
    expect(list).toHaveBeenCalledWith(3, expect.objectContaining({ offset: 0 }));
    expect(list).not.toHaveBeenCalledWith(2, expect.anything());
    fireEvent.change(select, { target: { value: "2" } });
    expect(router.state.location.search).toBe("?notebook=2");
    expect(select).toHaveValue("2");
  });

  it("returns Complete to the edited notebook, preserving the saved record", async () => {
    vi.spyOn(diaryAPI, "adminBooks").mockResolvedValue({ items: [book, otherBook] });
    vi.spyOn(diaryAPI, "entry").mockResolvedValue({ ...entry, notebook_id: 3 });
    vi.spyOn(diaryAPI, "entries").mockImplementation(async (id) => ({ items: id === 3 ? [{ ...entry, notebook_id: 3 }] : [], total: id === 3 ? 1 : 0 }));
    const view = mountEditor("/admin/diary/entries/7", true);
    await screen.findByLabelText("日记正文");
    expect(screen.getByRole("link", { name: "写日记" })).toHaveAttribute("href", "/admin/diary?notebook=3");
    fireEvent.click(screen.getByRole("button", { name: "完成" }));
    const select = await screen.findByLabelText("选择日记本");
    expect(view.router.state.location.search).toBe("?notebook=3");
    expect(select).toHaveValue("3");
    expect(await screen.findByText(entry.body)).toBeInTheDocument();
  });

  it("keeps the session alive until save completes before proceeding with logout", async () => {
    vi.spyOn(diaryAPI, "adminBooks").mockResolvedValue({ items: [book] });
    vi.spyOn(diaryAPI, "entry").mockResolvedValue(entry);
    const pendingSave = deferred<DiaryEntry>();
    vi.spyOn(diaryAPI, "saveEntry").mockImplementation(() => pendingSave.promise);
    const proceed = vi.fn().mockResolvedValue(undefined);
    mountEditor("/admin/diary/entries/7");
    const body = await screen.findByLabelText("日记正文");
    replaceEditorText(body, "退出前还没保存的内容");
    const event = new CustomEvent("portfolio:before-sign-out", { cancelable: true, detail: { proceed } });
    act(() => { expect(window.dispatchEvent(event)).toBe(false); });
    expect(event.defaultPrevented).toBe(true);
    expect(proceed).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "保存并退出登录" }));
    expect(proceed).not.toHaveBeenCalled();
    await act(async () => { pendingSave.resolve({ ...entry, body: "退出前还没保存的内容", version: 2 }); });
    expect(proceed).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("dialog", { name: "还有内容未保存" })).not.toBeInTheDocument();
  });

  it("can cancel a pending logout and only discards after the explicit choice", async () => {
    vi.spyOn(diaryAPI, "adminBooks").mockResolvedValue({ items: [book] });
    vi.spyOn(diaryAPI, "entry").mockResolvedValue(entry);
    const proceed = vi.fn().mockResolvedValue(undefined);
    mountEditor("/admin/diary/entries/7");
    replaceEditorText(await screen.findByLabelText("日记正文"), "暂时留在这里的修改");
    const requestSignOut = () => new CustomEvent("portfolio:before-sign-out", { cancelable: true, detail: { proceed } });
    act(() => { window.dispatchEvent(requestSignOut()); });
    fireEvent.click(screen.getByRole("button", { name: "继续记录" }));
    expect(proceed).not.toHaveBeenCalled();
    expect(editorText(screen.getByLabelText("日记正文"))).toBe("暂时留在这里的修改");
    act(() => { window.dispatchEvent(requestSignOut()); });
    fireEvent.click(screen.getByRole("button", { name: "放弃修改并退出登录" }));
    expect(proceed).toHaveBeenCalledTimes(1);
  });
});
