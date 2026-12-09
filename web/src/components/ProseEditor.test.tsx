import { useState } from "react";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it } from "vitest";
import type { ProseSpan } from "../lib/prose";
import { editorText, proseView, selectEditorText } from "../test/prose";
import { ProseEditor } from "./ProseEditor";
import { ProseText } from "./ProseText";
import { proseDocument, serializeProse } from "./proseDocument";

afterEach(cleanup);
function Harness({ initial = "第一段\n第二段😀", initialStyles = [], maxLength }: { initial?: string; initialStyles?: ProseSpan[]; maxLength?: number }) {
  const [value, setValue] = useState(initial), [textStyles, setStyles] = useState<ProseSpan[]>(initialStyles);
  return <><button>上一项</button><ProseEditor aria-label="测试正文" value={value} textStyles={textStyles} maxLength={maxLength} onChange={(next, styles) => { setValue(next); setStyles(styles); }} /><button>下一项</button><output data-testid="value">{value}</output><output data-testid="styles">{JSON.stringify(textStyles)}</output><div data-testid="reader"><ProseText value={value} textStyles={textStyles} /></div></>;
}

function clipboard(initial: Record<string, string> = {}) {
  const data = new Map(Object.entries(initial));
  return {
    files: [],
    get types() { return [...data.keys()]; },
    getData: (type: string) => data.get(type) ?? "",
    setData: (type: string, value: string) => { data.set(type, value); },
    clearData: () => { data.clear(); },
  };
}
describe("visual prose editor", () => {
  it("persists mixed inline marks without changing the plain text and round trips", async () => {
    render(<Harness />);
    const field = screen.getByRole("textbox"), tools = screen.getByRole("toolbar");
    selectEditorText(field, 1, 3);
    await userEvent.click(within(tools).getByRole("button", { name: "加粗" }));
    await userEvent.click(within(tools).getByRole("button", { name: "下划线" }));
    await userEvent.selectOptions(within(tools).getByRole("combobox", { name: "文字颜色" }), "red");
    await userEvent.selectOptions(within(tools).getByRole("combobox", { name: "高亮颜色" }), "yellow");
    expect(editorText(field)).toBe("第一段\n第二段😀");
    const spans = JSON.parse(screen.getByTestId("styles").textContent!);
    expect(spans).toEqual([{ from: 1, to: 3, bold: true, underline: true, color: "red", highlight: "yellow" }]);
    expect(serializeProse(proseDocument(editorText(field), spans))).toEqual({ value: editorText(field), textStyles: spans });
    expect(screen.getByTestId("reader").querySelector("span")).toHaveStyle({ color: "#b94040", backgroundColor: "#fff0a6", fontWeight: 700, textDecoration: "underline" });
  });
  it("supports undo, redo, clear formatting and typing after a collapsed format", async () => {
    render(<Harness initial="原文" />);
    const field = screen.getByRole("textbox"), tools = screen.getByRole("toolbar");
    selectEditorText(field);
    await userEvent.click(within(tools).getByRole("button", { name: "加粗" }));
    await userEvent.click(within(tools).getByRole("button", { name: "清除格式" }));
    expect(screen.getByTestId("styles")).toHaveTextContent("[]");
    await userEvent.click(within(tools).getByRole("button", { name: "撤销" }));
    expect(screen.getByTestId("styles")).toHaveTextContent('"bold":true');
    await userEvent.click(within(tools).getByRole("button", { name: "重做" }));
    expect(screen.getByTestId("styles")).toHaveTextContent("[]");
    selectEditorText(field, 2, 2);
    await userEvent.click(within(tools).getByRole("button", { name: "斜体" }));
    await userEvent.keyboard("新");
    expect(editorText(field)).toBe("原文新");
    expect(screen.getByTestId("styles")).toHaveTextContent('"italic":true');
  });
  it("retains Tab and Enter indentation, independent undo and an accessible focus exit", async () => {
    render(<Harness initial="正文" />);
    const field = screen.getByRole("textbox");
    selectEditorText(field, 2, 2);
    await userEvent.tab();
    expect(editorText(field)).toBe("　　正文");
    await userEvent.keyboard("{Enter}");
    expect(editorText(field)).toBe("　　正文\n　　");
    await userEvent.keyboard("{Control>}z{/Control}");
    expect(editorText(field)).toBe("　　正文");
    await userEvent.keyboard("{Escape}"); await userEvent.tab();
    expect(screen.getByRole("button", { name: "下一项" })).toHaveFocus();
    selectEditorText(field, 2, 2);
    await userEvent.keyboard("{Escape}"); await userEvent.tab({ shift: true });
    expect(field).not.toHaveFocus();
  });
  it("keeps limits, IME confirmation and read-only protections", async () => {
    const { rerender } = render(<Harness initial="正文" maxLength={2} />);
    const field = screen.getByRole("textbox");
    selectEditorText(field, 2, 2);
    await userEvent.tab();
    expect(editorText(field)).toBe("正文");
    expect(screen.getByText("已达到字数上限。")).toBeInTheDocument();
    expect(fireEvent.keyDown(field, { key: "Tab", keyCode: 229, isComposing: true })).toBe(true);
    rerender(<ProseEditor aria-label="只读" value="原文" onChange={() => { throw new Error("Read only changed"); }} readOnly />);
    expect(screen.getByRole("button", { name: "加粗" })).toBeDisabled();
    fireEvent.keyDown(screen.getByRole("textbox"), { key: "b", ctrlKey: true });
    expect(screen.getByRole("textbox")).toHaveTextContent("原文");
  });
  it("keeps exact legacy newlines and rejects unsafe or broken marks", () => {
    const value = "　　第一段\r\n\r\n😀末段\n";
    const textStyles: ProseSpan[] = [{ from: 2, to: 5, bold: true }, { from: 9, to: 11, color: "blue" }];
    expect(serializeProse(proseDocument(value, textStyles))).toEqual({ value, textStyles });
    render(<ProseText value={'<script>alert(1)</script>😀'} textStyles={[{ from: 0, to: 8, color: "url(javascript:x)" as never }]} />);
    expect(document.querySelector("script")).toBeNull();
    expect(document.querySelector("span[style]")).toBeNull();
    expect(document.body).toHaveTextContent("<script>alert(1)</script>😀");
  });

  it("keeps the caret and undo history after joining a legacy CRLF paragraph", async () => {
    render(<Harness initial={"a\r\nb"} />);
    const field = screen.getByRole("textbox"), tools = screen.getByRole("toolbar"), view = proseView(field);
    selectEditorText(field, 2, 2);
    expect(view.state.selection.from).toBe(4);
    await userEvent.keyboard("{Backspace}");
    expect(screen.getByTestId("value").textContent).toBe("ab");
    expect(view.state.selection.from).toBe(2);
    expect(within(tools).getByRole("button", { name: "撤销" })).toBeEnabled();
    await userEvent.keyboard("{Control>}z{/Control}");
    expect(screen.getByTestId("value").textContent).toBe("a\r\nb");
    expect(view.state.selection.from).toBe(4);
    await userEvent.keyboard("{Control>}{Shift>}z{/Shift}{/Control}");
    expect(screen.getByTestId("value").textContent).toBe("ab");
    expect(view.state.selection.from).toBe(2);
  });

  it.each(["a\r\n\r\n\r\nb\r\n", "\n首行\n\n\n尾行\n", "空格 \r\n \r\n末尾"])("pastes plain text without collapsing blank lines or changing separators: %j", async (text) => {
    render(<Harness initial="" />);
    const field = screen.getByRole("textbox");
    selectEditorText(field, 0, 0);
    expect(fireEvent.paste(field, { clipboardData: clipboard({ "text/plain": text }) })).toBe(false);
    expect(screen.getByTestId("value").textContent).toBe(text);
    expect(serializeProse(proseView(field).state.doc).value).toBe(text);
    await userEvent.keyboard("{Control>}z{/Control}");
    expect(screen.getByTestId("value").textContent).toBe("");
  });

  it("pastes HTML paragraphs, blank paragraphs and breaks inside marked text without losing lines", () => {
    render(<Harness initial="" />);
    const field = screen.getByRole("textbox");
    selectEditorText(field, 0, 0);
    const html = "<p>one<br>two <strong>three<br>four</strong></p><p></p><p>end</p>";
    expect(fireEvent.paste(field, { clipboardData: clipboard({ "text/html": html }) })).toBe(false);
    expect(screen.getByTestId("value").textContent).toBe("one\ntwo three\nfour\n\nend");
    expect(JSON.parse(screen.getByTestId("styles").textContent!)).toEqual([
      { from: 8, to: 13, bold: true }, { from: 14, to: 18, bold: true },
    ]);
    expect(serializeProse(proseView(field).state.doc).value).toBe("one\ntwo three\nfour\n\nend");
  });

  it.each([
    { value: "zero\n\none\ntwo\n", from: 1, to: 3, expected: "er" },
    { value: "zero\n\none\ntwo\n", from: 2, to: 8, expected: "ro\n\non" },
    { value: "zero\n\none\ntwo\n", from: 4, to: 6, expected: "\n\n" },
    { value: "zero\n\none\ntwo\n", from: 6, to: 9, expected: "one" },
    { value: "zero\n\none\ntwo\n", from: 0, to: 14, expected: "zero\n\none\ntwo\n" },
    { value: "ab\r\n\r\ncd\nef\r\n", from: 1, to: 8, expected: "b\r\n\r\ncd\ne" },
  ])("copies partial selections as plain text with exact newlines: $from..$to of $value", ({ value, from, to, expected }) => {
    render(<Harness initial={value} />);
    const field = screen.getByRole("textbox"), copied = clipboard();
    selectEditorText(field, from, to);
    expect(fireEvent.copy(field, { clipboardData: copied })).toBe(false);
    expect(copied.getData("text/plain")).toBe(expected);
    expect(screen.getByTestId("value").textContent).toBe(value);
  });

  it.each([
    { html: "<strong>重点</strong>", value: "重点", from: 0, to: 2 },
    { html: "前 <strong>重点</strong> 后", value: "前 重点 后", from: 2, to: 4 },
  ])("keeps inline-only HTML text and its bold mark: $html", ({ html, value, from, to }) => {
    render(<Harness initial="" />);
    const field = screen.getByRole("textbox");
    selectEditorText(field, 0, 0);
    expect(fireEvent.paste(field, { clipboardData: clipboard({ "text/html": html }) })).toBe(false);
    expect(screen.getByTestId("value").textContent).toBe(value);
    expect(JSON.parse(screen.getByTestId("styles").textContent!)).toEqual([{ from, to, bold: true }]);
  });

  it("shows the selected text's color and highlight at an adjacent unformatted boundary", async () => {
    render(<Harness initial="左甲乙右" initialStyles={[{ from: 1, to: 3, color: "red", highlight: "yellow" }]} />);
    const field = screen.getByRole("textbox"), tools = screen.getByRole("toolbar");
    const color = within(tools).getByRole("combobox", { name: "文字颜色" }), highlight = within(tools).getByRole("combobox", { name: "高亮颜色" });
    selectEditorText(field, 1, 3);
    expect(color).toHaveValue("red");
    expect(highlight).toHaveValue("yellow");
    selectEditorText(field, 0, 3);
    expect(color).toHaveValue("");
    expect(highlight).toHaveValue("");
    selectEditorText(field, 1, 4);
    expect(color).toHaveValue("");
    expect(highlight).toHaveValue("");
    selectEditorText(field, 1, 2);
    await userEvent.selectOptions(color, "blue");
    selectEditorText(field, 1, 3);
    expect(color).toHaveValue("");
    expect(highlight).toHaveValue("yellow");
  });
});
