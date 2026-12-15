import { act, cleanup, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { EditorView } from "@codemirror/view";
import { Editor, editorViewCtx } from "@milkdown/core";
import { TextSelection } from "@milkdown/prose/state";
import { afterEach, describe, expect, it, vi } from "vitest";

import { renderWithApp } from "../../test/render";
import { MarkdownEditor } from "./MarkdownEditor";

afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

function Workspace({ initial = "" }: { initial?: string }) {
  const [value, setValue] = useState(initial);
  return <><MarkdownEditor id="workspace-body" label="Markdown 正文" value={value} onChange={setValue} /><output data-testid="document-value">{value}</output></>;
}

describe("Markdown writing workspace", () => {
  it("previews an escaped table and its outline without changing the stored source on open", async () => {
    const initial = "\\# 清单\n\n\\| 名称 | 状态 |\n\n\\|---|---|\n\n\\| A | B |\n\n## 说明";
    renderWithApp(<Workspace initial={initial} />);
    const preview = screen.getByRole("region", { name: "Markdown 预览" });
    expect(preview.querySelector("td")).toHaveTextContent("A");
    expect(preview.querySelector("h1")).toHaveAttribute("id", "workspace-body-line-1");
    expect(preview.querySelector("h2")).toHaveAttribute("id", "workspace-body-line-9");
    await userEvent.click(screen.getByRole("tab", { name: "所见即所得" }));
    const rich = await screen.findByRole("textbox", { name: "Markdown 正文（所见即所得）" });
    expect(rich.querySelector("td")).toHaveTextContent("A");
    expect(screen.getByTestId("document-value").textContent).toBe(initial);
  });

  it("keeps a rich selection when choosing a color and renders the same style in preview", async () => {
    const instances: Editor[] = [];
    const make = Editor.make;
    vi.spyOn(Editor, "make").mockImplementation(() => { const editor = make(); instances.push(editor); return editor; });
    renderWithApp(<Workspace initial="重点与正文" />);
    await userEvent.click(screen.getByRole("tab", { name: "所见即所得" }));
    const rich = await screen.findByRole("textbox", { name: "Markdown 正文（所见即所得）" });
    const view = instances.at(-1)!.action((ctx) => ctx.get(editorViewCtx));
    act(() => { view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, 1, 3))); view.focus(); });
    await userEvent.click(screen.getByRole("button", { name: "文字颜色" }));
    await userEvent.click(within(screen.getByRole("dialog", { name: "文字颜色" })).getByRole("button", { name: "红色" }));
    expect(rich.querySelector("span[data-text-color='red']")?.textContent).toBe("重点");
    expect(rich.textContent).toBe("重点与正文");
    expect(screen.getByTestId("document-value").textContent).toContain('<span data-text-color="red">重点</span>');
    await userEvent.click(screen.getByRole("tab", { name: "预览" }));
    const preview = screen.getByRole("region", { name: "Markdown 预览" });
    expect(preview.querySelector("[data-prose-text-color]")).toHaveStyle({ color: "#b94040" });
    expect(preview.textContent).not.toContain("data-text-color=");
  });

  it("offers source style insertion and removal in phone tools without changing selection", async () => {
    const matchMedia = window.matchMedia;
    vi.spyOn(window, "matchMedia").mockImplementation((query) => ({ ...matchMedia(query), matches: query.startsWith("(max-width: 720px)") }));
    renderWithApp(<Workspace initial="选中正文" />);
    const source = await screen.findByRole("textbox", { name: "Markdown 正文" });
    const view = EditorView.findFromDOM(source)!;
    act(() => view.dispatch({ selection: { anchor: 0, head: 2 } }));
    await userEvent.click(screen.getByRole("button", { name: "更多工具" }));
    expect(screen.getByRole("button", { name: "下划线" })).toBeVisible();
    expect(screen.getByRole("button", { name: "清除格式" })).toBeVisible();
    await userEvent.click(screen.getByRole("button", { name: "文字高亮" }));
    await userEvent.click(within(screen.getByRole("dialog", { name: "文字高亮" })).getByRole("button", { name: "黄色" }));
    expect(screen.getByTestId("document-value").textContent).toBe('<mark data-highlight="yellow">选中</mark>正文');
    await userEvent.click(screen.getByRole("button", { name: "更多工具" }));
    await userEvent.click(screen.getByRole("button", { name: "文字高亮" }));
    await userEvent.click(within(screen.getByRole("dialog", { name: "文字高亮" })).getByRole("button", { name: "取消文字高亮" }));
    expect(screen.getByTestId("document-value").textContent).toBe("选中正文");
  });
  it("documents paragraph Tab shortcuts and a focus-navigation escape", async () => {
    renderWithApp(<Workspace initial="普通正文" />);
    await userEvent.click(screen.getByRole("button", { name: "快捷键与语法" }));
    const guide = screen.getByRole("dialog", { name: "快捷键与语法" });
    expect(guide).toHaveTextContent("首行缩进Tab");
    expect(guide).toHaveTextContent("取消首行缩进Shift + Tab");
    expect(guide).toHaveTextContent("Esc，再按 Shift + Tab");
    expect(guide).not.toHaveTextContent("Tab 可移到下一个控件");
  });
  it("persists explicit paragraph indentation across source, rich, preview and reload", async () => {
    const original = "# 标题\n\n中文正文\n续行\n\n下一段";
    const mounted = renderWithApp(<Workspace initial={original} />);
    const source = await screen.findByRole("textbox", { name: "Markdown 正文" });
    const view = EditorView.findFromDOM(source)!;
    const caret = original.indexOf("续行");
    act(() => view.dispatch({ selection: { anchor: caret } }));
    await userEvent.click(screen.getByRole("button", { name: "首行缩进" }));
    const indented = original.replace("中文正文", "　　中文正文");
    expect(screen.getByTestId("document-value").textContent).toBe(indented);
    await userEvent.click(screen.getByRole("button", { name: "首行缩进" }));
    expect(screen.getByTestId("document-value").textContent).toBe(indented);
    await userEvent.click(screen.getByRole("button", { name: "撤销" }));
    expect(screen.getByTestId("document-value").textContent).toBe(original);
    await userEvent.click(screen.getByRole("button", { name: "重做" }));
    await userEvent.click(screen.getByRole("tab", { name: "所见即所得" }));
    const rich = await screen.findByRole("textbox", { name: "Markdown 正文（所见即所得）" }, { timeout: 5000 });
    expect(rich.querySelector("p")?.textContent?.startsWith("　　中文正文")).toBe(true);
    await userEvent.click(screen.getByRole("tab", { name: "预览" }));
    expect(screen.getByRole("region", { name: "Markdown 预览" }).querySelector("p")?.textContent?.startsWith("　　中文正文")).toBe(true);
    expect(screen.getByTestId("document-value").textContent).toBe(indented);
    mounted.unmount();
    renderWithApp(<Workspace initial={indented} />);
    await userEvent.click(screen.getByRole("tab", { name: "所见即所得" }));
    const reloaded = await screen.findByRole("textbox", { name: "Markdown 正文（所见即所得）" });
    expect(reloaded.querySelector("p")?.textContent?.startsWith("　　中文正文")).toBe(true);
    await userEvent.click(screen.getByRole("tab", { name: "源码" }));
    expect(screen.getByTestId("document-value").textContent).toBe(indented);
  });

  it("offers explicit indent and outdent actions in phone tools", async () => {
    const matchMedia = window.matchMedia;
    vi.spyOn(window, "matchMedia").mockImplementation((query) => ({ ...matchMedia(query), matches: query.startsWith("(max-width: 720px)") }));
    renderWithApp(<Workspace initial="手机正文" />);
    await screen.findByRole("textbox", { name: "Markdown 正文" });
    await userEvent.click(screen.getByRole("button", { name: "更多工具" }));
    expect(screen.getByRole("button", { name: "首行缩进" })).toBeVisible();
    expect(screen.getByRole("button", { name: "取消缩进" })).toBeVisible();
    await userEvent.click(screen.getByRole("button", { name: "首行缩进" }));
    expect(screen.getByTestId("document-value").textContent).toBe("　　手机正文");
    await userEvent.click(screen.getByRole("button", { name: "更多工具" }));
    await userEvent.click(screen.getByRole("button", { name: "取消缩进" }));
    expect(screen.getByTestId("document-value").textContent).toBe("手机正文");
  });
  it("uses compact tools in a wide but short touch viewport and restores split mode after resizing", async () => {
    const matchMedia = window.matchMedia;
    const media = Object.assign(new EventTarget(), {
      matches: false,
      media: "(max-width: 720px), (max-height: 500px) and (pointer: coarse)",
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
    });
    vi.spyOn(window, "matchMedia").mockImplementation((query) => query === media.media ? media : matchMedia(query));
    const original = "# 横屏写作\n\n保留正文和编辑模式";
    renderWithApp(<Workspace initial={original} />);
    const editor = await screen.findByRole("textbox", { name: "Markdown 正文" });
    expect(screen.getByRole("tab", { name: "分屏" })).toHaveAttribute("aria-selected", "true");
    act(() => { media.matches = true; media.dispatchEvent(new Event("change")); });
    expect(screen.queryByRole("tab", { name: "分屏" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "更多工具" })).toHaveAttribute("aria-expanded", "false");
    expect(screen.getByRole("textbox", { name: "Markdown 正文" })).toBe(editor);
    act(() => { media.matches = false; media.dispatchEvent(new Event("change")); });
    expect(screen.getByRole("tab", { name: "分屏" })).toHaveAttribute("aria-selected", "true");
    expect(screen.getByRole("region", { name: "Markdown 预览" })).toBeVisible();
    expect(screen.getByRole("textbox", { name: "Markdown 正文" })).toBe(editor);
    expect(screen.getByTestId("document-value").textContent).toBe(original);
  });

  it("offers three usable phone modes and keeps less common tools in an expandable panel", async () => {
    const matchMedia = window.matchMedia;
    vi.spyOn(window, "matchMedia").mockImplementation((query) => ({ ...matchMedia(query), matches: query.startsWith("(max-width: 720px)") }));
    renderWithApp(<Workspace initial={"# 手机上写作\n\n保留正文"} />);
    await screen.findByRole("textbox", { name: "Markdown 正文" });
    expect(screen.queryByRole("tab", { name: "分屏" })).not.toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "源码" })).toHaveAttribute("aria-selected", "true");
    expect(screen.getByRole("button", { name: "更多工具" })).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByRole("button", { name: "插入表格" })).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "更多工具" }));
    expect(screen.getByRole("button", { name: "收起工具" })).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByRole("button", { name: "插入表格" })).toBeVisible();
    await userEvent.click(screen.getByRole("tab", { name: "预览" }));
    expect(screen.getByRole("region", { name: "Markdown 预览" })).toBeVisible();
    expect(screen.getByRole("button", { name: "更多工具" })).toHaveAttribute("aria-expanded", "false");
    expect(screen.getByTestId("document-value").textContent).toBe("# 手机上写作\n\n保留正文");
  });

  it("inserts from phone tools and preserves undo history when those tools are collapsed", async () => {
    const matchMedia = window.matchMedia;
    vi.spyOn(window, "matchMedia").mockImplementation((query) => ({ ...matchMedia(query), matches: query.startsWith("(max-width: 720px)") }));
    renderWithApp(<Workspace initial="保留正文" />);
    await screen.findByRole("textbox", { name: "Markdown 正文" });
    await userEvent.click(screen.getByRole("button", { name: "更多工具" }));
    await userEvent.click(screen.getByRole("button", { name: "插入表格" }));
    await userEvent.click(within(screen.getByRole("dialog", { name: "插入表格" })).getByRole("button", { name: "插入表格" }));
    expect(screen.getByTestId("document-value")).toHaveTextContent("列 1");
    expect(screen.getByTestId("document-value")).toHaveTextContent("保留正文");
    expect(screen.queryByRole("button", { name: "插入表格" })).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "撤销" }));
    expect(screen.getByTestId("document-value").textContent).toBe("保留正文");
  });

  it("keeps insertion dialogs inside the visible viewport as a phone keyboard opens", async () => {
    const viewport = Object.assign(new EventTarget(), { height: 720, offsetTop: 0, scale: 1 });
    const removeListener = vi.spyOn(viewport, "removeEventListener");
    vi.stubGlobal("visualViewport", viewport);
    renderWithApp(<Workspace initial="保留正文" />);
    await userEvent.click(screen.getByRole("button", { name: "插入链接" }));
    const dialog = screen.getByRole("dialog", { name: "插入链接" });
    expect(dialog.parentElement).toHaveStyle({ height: "720px", top: "0px" });
    viewport.height = 280;
    viewport.offsetTop = 120;
    viewport.dispatchEvent(new Event("resize"));
    expect(dialog.parentElement).toHaveStyle({ height: "280px", top: "120px" });
    await userEvent.click(within(dialog).getByRole("button", { name: "关闭插入链接" }));
    expect(screen.queryByRole("dialog", { name: "插入链接" })).not.toBeInTheDocument();
    expect(removeListener).toHaveBeenCalledWith("resize", expect.any(Function));
    expect(removeListener).toHaveBeenCalledWith("scroll", expect.any(Function));
    expect(document.body.style.overflow).toBe("");
  });

  it("offers an editable rich mode without rewriting untouched Markdown on mode switches", async () => {
    const original = "# 标题\n\n**重点** 和普通正文。";
    renderWithApp(<Workspace initial={original} />);
    await userEvent.click(screen.getByRole("tab", { name: "所见即所得" }));
    const rich = await screen.findByRole("textbox", { name: "Markdown 正文（所见即所得）" }, { timeout: 5000 });
    expect(within(rich).getByRole("heading", { name: "标题" })).toBeInTheDocument();
    expect(rich.querySelector("strong")).toHaveTextContent("重点");
    expect(rich).toHaveAttribute("contenteditable", "true");
    await userEvent.click(screen.getByRole("tab", { name: "源码" }));
    expect(screen.getByTestId("document-value").textContent).toBe(original);
  });

  it("keeps the rich editor instance and history alive through fullscreen", async () => {
    renderWithApp(<Workspace initial="保留正文" />);
    await userEvent.click(screen.getByRole("tab", { name: "所见即所得" }));
    const rich = await screen.findByRole("textbox", { name: "Markdown 正文（所见即所得）" }, { timeout: 5000 });
    await userEvent.click(screen.getByRole("button", { name: "分隔线" }));
    await userEvent.click(screen.getByRole("button", { name: "全屏写作" }));
    expect(screen.getByRole("textbox", { name: "Markdown 正文（所见即所得）" })).toBe(rich);
    await userEvent.click(screen.getByRole("button", { name: "撤销" }));
    expect(screen.getByTestId("document-value").textContent).not.toContain("---");
    expect(rich).toHaveTextContent("保留正文");
    await userEvent.click(screen.getByRole("button", { name: "退出全屏" }));
    expect(screen.getByRole("textbox", { name: "Markdown 正文（所见即所得）" })).toBe(rich);
  });

  it("never submits the parent article form when an insertion dialog is submitted", async () => {
    const saveArticle = vi.fn((event: React.FormEvent) => event.preventDefault());
    renderWithApp(<form onSubmit={saveArticle}><Workspace /></form>);
    await screen.findByRole("textbox", { name: "Markdown 正文" });
    await userEvent.click(screen.getByRole("button", { name: "插入表格" }));
    await userEvent.click(within(screen.getByRole("dialog", { name: "插入表格" })).getByRole("button", { name: "插入表格" }));
    expect(saveArticle).not.toHaveBeenCalled();
    expect(screen.getByTestId("document-value")).toHaveTextContent("列 1");
  });

  it("switches writing modes without changing the document", async () => {
    renderWithApp(<Workspace initial="# 标题\n\n正文" />);
    await userEvent.click(screen.getByRole("tab", { name: "预览" }));
    expect(screen.getByRole("region", { name: "Markdown 预览" })).toBeVisible();
    await userEvent.click(screen.getByRole("tab", { name: "源码" }));
    expect(await screen.findByRole("textbox", { name: "Markdown 正文" })).toBeVisible();
    expect(screen.getByTestId("document-value")).toHaveTextContent("# 标题");
  });

  it("keeps preview heading anchors aligned with source lines after split image references", () => {
    renderWithApp(<Workspace initial={'![图片]\n(https://example.com/image.png)\n\n# 图片之后'} />);
    expect(screen.getByRole("heading", { name: "图片之后" })).toHaveAttribute("id", "workspace-body-line-4");
  });

  it("inserts a table with the requested dimensions through the toolbar", async () => {
    renderWithApp(<Workspace />);
    await screen.findByRole("textbox", { name: "Markdown 正文" });
    await userEvent.click(screen.getByRole("button", { name: "插入表格" }));
    const dialog = screen.getByRole("dialog", { name: "插入表格" });
    const rows = within(dialog).getByLabelText("正文行数");
    await userEvent.clear(rows);
    await userEvent.type(rows, "2");
    await userEvent.click(within(dialog).getByRole("button", { name: "插入表格" }));
    expect(screen.getByTestId("document-value").textContent).toContain("|");
    expect(screen.getByTestId("document-value").textContent?.trim().split("\n")).toHaveLength(4);
  });

  it("rejects unsafe link URLs without changing the document", async () => {
    renderWithApp(<Workspace initial="保留正文" />);
    await userEvent.click(screen.getByRole("button", { name: "插入链接" }));
    const dialog = screen.getByRole("dialog", { name: "插入链接" });
    await userEvent.type(within(dialog).getByLabelText("链接地址"), "javascript:alert(1)");
    await userEvent.click(within(dialog).getByRole("button", { name: "插入链接" }));
    expect(screen.getByRole("alert")).toHaveTextContent("有效");
    expect(screen.getByTestId("document-value")).toHaveTextContent("保留正文");
  });

  it("renders a safe preview and keeps code-fence headings out of the outline", async () => {
    renderWithApp(<Workspace initial={'# 真正标题\n\n```md\n# 示例标题\n```\n\n[危险](javascript:alert(1))\n\n<iframe src="https://example.com"></iframe>'} />);
    const preview = await screen.findByRole("region", { name: "Markdown 预览" });
    expect(preview.querySelector("iframe, script, a[href^='javascript:']")).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "文档目录" }));
    const outline = screen.getByRole("navigation", { name: "文档目录" });
    expect(within(outline).getByRole("button", { name: "真正标题" })).toBeInTheDocument();
    expect(within(outline).queryByRole("button", { name: "示例标题" })).not.toBeInTheDocument();
  });
});
