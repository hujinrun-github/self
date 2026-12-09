import { StrictMode } from "react";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { createMemoryRouter, RouterProvider } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { diaryAPI, loadDiaryEntries } from "./api";
import { DiaryCollection } from "./DiaryCollection";
import { DiaryMedia } from "./DiaryMedia";
import { DiaryPublicPage } from "./DiaryPublicPage";
import type { DiaryEntry } from "./types";

vi.mock("../public/PublicLayout", () => ({ PublicLayout: ({ children }: { children: React.ReactNode }) => <div>{children}</div> }));
vi.mock("../public/head", () => ({ usePublicPageMeta: () => {} }));
const entry: DiaryEntry = { id: 7, notebook_id: 2, title: "冬日的声音", body: "只有解锁后才能看到的正文", entry_date: "2026-12-08", attachments: [{ asset_id: 12, kind: "audio", file_name: "private.m4a" }, { asset_id: 13, kind: "image", file_name: "private.jpg" }], version: 1, created_at: "2026-12-08T12:36:00Z", updated_at: "2026-12-08T12:36:00Z" };
const book = { id: 2, public_title: "日常", cover_color: "#789888" };

beforeEach(() => {
  vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(() => {});
  vi.spyOn(HTMLMediaElement.prototype, "load").mockImplementation(() => {});
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.useRealTimers(); });

describe("private diary behavior", () => {
  it("renders persisted body styles in the protected timeline and full reader", async () => {
    const styled = { ...entry, text_styles: { body: [{ from: 0, to: entry.body.length, bold: true as const, color: "blue" as const }] } };
    vi.spyOn(diaryAPI, "publicBooks").mockResolvedValue({ items: [book] });
    vi.spyOn(diaryAPI, "publicSession").mockResolvedValue({ unlocked: true, expires_at: new Date(Date.now() + 60_000).toISOString() });
    vi.spyOn(diaryAPI, "publicEntries").mockResolvedValue({ items: [styled], total: 1 });
    vi.spyOn(diaryAPI, "publicEntry").mockResolvedValue(styled);
    const router = createMemoryRouter([{ path: "/:locale/diary/:notebookId", element: <DiaryPublicPage /> }], { initialEntries: ["/zh/diary/2"] });
    render(<RouterProvider router={router} />);
    expect(await screen.findByText(entry.body, { selector: "span" })).toHaveStyle({ fontWeight: "700", color: "#306ca6" });
    fireEvent.click(screen.getByRole("button", { name: entry.title }));
    await screen.findByRole("heading", { name: entry.title });
    expect(screen.getByText(entry.body, { selector: "span" })).toHaveStyle({ fontWeight: "700", color: "#306ca6" });
  });

  it("searches visible diary text independently of formatting metadata", () => {
    render(<DiaryCollection entries={[{ ...entry, text_styles: { body: [{ from: 0, to: entry.body.length, color: "blue" }] } }]} assetURL={() => "/private"} onOpen={() => {}} />);
    fireEvent.change(screen.getByLabelText("搜索日记"), { target: { value: "blue" } });
    expect(screen.getByText("没有找到这段记忆")).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("搜索日记"), { target: { value: "正文" } });
    expect(screen.getByText(entry.body)).toHaveStyle({ color: "#306ca6" });
  });

  it("loads later pages instead of truncating historical months", async () => {
    const fetch = vi.fn().mockResolvedValueOnce({ items: [entry], total: 2 }).mockResolvedValueOnce({ items: [{ ...entry, id: 8, entry_date: "2025-01-01" }], total: 2 });
    const result = await loadDiaryEntries(fetch);
    expect(fetch.mock.calls).toEqual([[0], [1]]);
    expect(result.map((item) => item.id)).toEqual([7, 8]);
  });
  it("keeps audio source usable in StrictMode and tears it down after removal", () => {
    const view = render(<StrictMode><DiaryMedia attachments={[]} assetURL={(id) => `/private/${id}`} /></StrictMode>);
    view.rerender(<StrictMode><DiaryMedia attachments={entry.attachments} assetURL={(id) => `/private/${id}`} /></StrictMode>);
    const audio = screen.getByLabelText("private.m4a");
    expect(audio).toHaveAttribute("src", "/private/12");
    view.rerender(<StrictMode><DiaryMedia attachments={[]} assetURL={(id) => `/private/${id}`} /></StrictMode>);
    expect(audio).not.toHaveAttribute("src");
    expect(HTMLMediaElement.prototype.pause).toHaveBeenCalled();
  });
  it("switches to a correct month grid and shows only the chosen day", () => {
    vi.setSystemTime(new Date("2026-12-08T12:00:00Z"));
    render(<DiaryCollection entries={[entry, { ...entry, id: 8, title: "去年的记录", entry_date: "2025-12-08" }]} assetURL={(id) => `/private/${id}`} onOpen={() => {}} />);
    expect(screen.getByText("去年的记录")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "月历" }));
    expect(screen.getByRole("button", { name: "2026-12-08 有记录" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.queryByText("去年的记录")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "2026-12-09" }));
    expect(screen.getByText("这一天，还没有记录")).toBeInTheDocument();
  });
  it("does not request private entries before unlock and removes media on lock", async () => {
    vi.spyOn(diaryAPI, "publicBooks").mockResolvedValue({ items: [book] });
    vi.spyOn(diaryAPI, "publicSession").mockResolvedValue({ unlocked: false });
    const entries = vi.spyOn(diaryAPI, "publicEntries").mockResolvedValue({ items: [entry], total: 1 });
    vi.spyOn(diaryAPI, "unlock").mockResolvedValue({ unlocked: true, expires_at: new Date(Date.now() + 60_000).toISOString() });
    vi.spyOn(diaryAPI, "lock").mockResolvedValue(undefined);
    const router = createMemoryRouter([{ path: "/:locale/diary/:notebookId", element: <DiaryPublicPage /> }], { initialEntries: ["/zh/diary/2"] });
    render(<RouterProvider router={router} />);
    await screen.findByRole("button", { name: "解锁阅读" });
    expect(entries).not.toHaveBeenCalled();
    expect(screen.queryByText(entry.body)).not.toBeInTheDocument();
    expect(document.querySelector("audio,video,img")).toBeNull();
    fireEvent.change(screen.getByLabelText("查看密码"), { target: { value: "correct-password" } });
    fireEvent.click(screen.getByRole("button", { name: "解锁阅读" }));
    await screen.findByText(entry.body);
    const media = screen.getByLabelText("private.m4a");
    expect(media).toHaveAttribute("src", "/api/site/diary/notebooks/2/assets/12");
    fireEvent.click(screen.getByRole("button", { name: "锁定" }));
    await screen.findByRole("button", { name: "解锁阅读" });
    expect(screen.queryByText(entry.body)).not.toBeInTheDocument();
    expect(media).not.toHaveAttribute("src");
  });
  it("keeps unlock disabled after failed lock until server lock is retried", async () => {
    vi.spyOn(diaryAPI, "publicBooks").mockResolvedValue({ items: [book] });
    vi.spyOn(diaryAPI, "publicSession").mockResolvedValue({ unlocked: true, expires_at: new Date(Date.now() + 60_000).toISOString() });
    vi.spyOn(diaryAPI, "publicEntries").mockResolvedValue({ items: [entry], total: 1 });
    const lock = vi.spyOn(diaryAPI, "lock").mockRejectedValueOnce(new Error("offline")).mockResolvedValue(undefined);
    const router = createMemoryRouter([{ path: "/:locale/diary/:notebookId", element: <DiaryPublicPage /> }], { initialEntries: ["/zh/diary/2"] });
    render(<RouterProvider router={router} />);
    await screen.findByText(entry.body);
    fireEvent.click(screen.getByRole("button", { name: "锁定" }));
    await screen.findByRole("button", { name: "重试锁定" });
    expect(screen.getByRole("button", { name: "解锁阅读" })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "重试锁定" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "解锁阅读" })).toBeEnabled());
    expect(lock).toHaveBeenCalledTimes(2);
  });
  it("clears protected content when the reader expires", async () => {
    vi.spyOn(diaryAPI, "publicBooks").mockResolvedValue({ items: [book] });
    vi.spyOn(diaryAPI, "publicSession").mockResolvedValue({ unlocked: true, expires_at: new Date(Date.now() + 50).toISOString() });
    vi.spyOn(diaryAPI, "publicEntries").mockResolvedValue({ items: [entry], total: 1 });
    const router = createMemoryRouter([{ path: "/:locale/diary/:notebookId", element: <DiaryPublicPage /> }], { initialEntries: ["/zh/diary/2"] });
    render(<RouterProvider router={router} />);
    await screen.findByText(entry.body);
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 80)); });
    expect(screen.queryByText(entry.body)).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "解锁阅读" })).toBeInTheDocument();
  });
});
