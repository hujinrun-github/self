import { useState } from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { FIRST_LINE_INDENT as indent } from "../lib/firstLineIndent";
import { ProseTextarea } from "./ProseTextarea";

afterEach(cleanup);
function Harness({ initial = "第一段\n第二段", maxLength }: { initial?: string; maxLength?: number }) {
  const [value, setValue] = useState(initial);
  return <><ProseTextarea aria-label="测试正文" value={value} onValueChange={setValue} maxLength={maxLength} /><button type="button">下一项</button></>;
}

describe("paragraph-formatting textarea", () => {
  it("undoes ordinary input and formatting in order without losing later text", async () => {
    render(<Harness initial="原文" />);
    const field = screen.getByRole("textbox") as HTMLTextAreaElement;
    field.focus(); field.setSelectionRange(2, 2);
    await userEvent.click(screen.getByRole("button", { name: "首行缩进" }));
    await userEvent.type(field, "新增");
    expect(field.value).toBe(indent + "原文新增");
    fireEvent.keyDown(field, { key: "z", metaKey: true });
    expect(field.value).toBe(indent + "原文");
    fireEvent.keyDown(field, { key: "z", ctrlKey: true });
    expect(field.value).toBe("原文");
    fireEvent.keyDown(field, { key: "z", metaKey: true, shiftKey: true });
    expect(field.value).toBe(indent + "原文");
    fireEvent.keyDown(field, { key: "y", ctrlKey: true });
    expect(field.value).toBe(indent + "原文新增");
  });

  it("restores a backward selection on undo and the formatted selection on redo", () => {
    render(<Harness initial={"甲乙丙\n丁戊己"} />);
    const field = screen.getByRole("textbox") as HTMLTextAreaElement;
    field.focus(); field.setSelectionRange(1, 6, "backward");
    fireEvent.click(screen.getByRole("button", { name: "首行缩进" }));
    expect(field.value).toBe(indent + "甲乙丙\n" + indent + "丁戊己");
    expect([field.selectionStart, field.selectionEnd, field.selectionDirection]).toEqual([3, 10, "backward"]);
    fireEvent.keyDown(field, { key: "z", ctrlKey: true });
    expect(field.value).toBe("甲乙丙\n丁戊己");
    expect([field.selectionStart, field.selectionEnd, field.selectionDirection]).toEqual([1, 6, "backward"]);
    fireEvent.keyDown(field, { key: "z", ctrlKey: true, shiftKey: true });
    expect([field.selectionStart, field.selectionEnd, field.selectionDirection]).toEqual([3, 10, "backward"]);
  });

  it("groups an entire Chinese composition into one undo and leaves IME confirmation alone", () => {
    render(<Harness initial="原文" />);
    const field = screen.getByRole("textbox") as HTMLTextAreaElement;
    field.focus(); field.setSelectionRange(2, 2);
    fireEvent.compositionStart(field);
    fireEvent.change(field, { target: { value: "原文n" } });
    fireEvent.change(field, { target: { value: "原文ni" } });
    expect(fireEvent.keyDown(field, { key: "z", ctrlKey: true, isComposing: true })).toBe(true);
    fireEvent.change(field, { target: { value: "原文你" } });
    fireEvent.compositionEnd(field);
    expect(fireEvent.keyDown(field, { key: "Enter", keyCode: 229 })).toBe(true);
    expect(field.value).toBe("原文你");
    fireEvent.keyDown(field, { key: "z", metaKey: true });
    expect(field.value).toBe("原文");
    fireEvent.keyDown(field, { key: "z", metaKey: true, shiftKey: true });
    expect(field.value).toBe("原文你");
  });

  it("starts a fresh history for an externally loaded document", () => {
    function Documents() {
      const [value, setValue] = useState("第一篇");
      return <><ProseTextarea aria-label="正文" value={value} onValueChange={setValue} /><button type="button" onClick={() => setValue("另一个文件")}>载入文件</button></>;
    }
    render(<Documents />);
    const field = screen.getByRole("textbox") as HTMLTextAreaElement;
    fireEvent.click(screen.getByRole("button", { name: "首行缩进" }));
    fireEvent.keyDown(field, { key: "z", ctrlKey: true });
    fireEvent.click(screen.getByRole("button", { name: "载入文件" }));
    fireEvent.keyDown(field, { key: "y", ctrlKey: true });
    expect(field.value).toBe("另一个文件");
    fireEvent.keyDown(field, { key: "z", ctrlKey: true });
    expect(field.value).toBe("另一个文件");
    fireEvent.click(screen.getByRole("button", { name: "首行缩进" }));
    fireEvent.keyDown(field, { key: "z", ctrlKey: true });
    expect(field.value).toBe("另一个文件");
  });

  it("handles mobile historyUndo/Redo beforeinput through the same complete history", async () => {
    render(<Harness initial="" />);
    const field = screen.getByRole("textbox") as HTMLTextAreaElement;
    await userEvent.type(field, "手机正文");
    await userEvent.click(screen.getByRole("button", { name: "首行缩进" }));
    expect(fireEvent(field, new InputEvent("beforeinput", { inputType: "historyUndo", bubbles: true, cancelable: true }))).toBe(false);
    expect(field.value).toBe("手机正文");
    fireEvent(field, new InputEvent("beforeinput", { inputType: "historyUndo", bubbles: true, cancelable: true }));
    expect(field.value).toBe("");
    fireEvent(field, new InputEvent("beforeinput", { inputType: "historyRedo", bubbles: true, cancelable: true }));
    expect(field.value).toBe("手机正文");
    fireEvent(field, new InputEvent("beforeinput", { inputType: "historyRedo", bubbles: true, cancelable: true }));
    expect(field.value).toBe(indent + "手机正文");
  });

  it("undoes an automatically indented Enter separately from following input", async () => {
    render(<Harness initial={indent + "已有正文"} />);
    const field = screen.getByRole("textbox") as HTMLTextAreaElement;
    field.focus(); field.setSelectionRange(field.value.length, field.value.length);
    fireEvent.keyDown(field, { key: "Enter" });
    await userEvent.type(field, "新段落");
    fireEvent.keyDown(field, { key: "z", ctrlKey: true });
    expect(field.value).toBe(indent + "已有正文\n" + indent);
    fireEvent.keyDown(field, { key: "z", ctrlKey: true });
    expect(field.value).toBe(indent + "已有正文");
  });

  it("bounds in-memory history and never falls through to stale native undo", () => {
    render(<Harness initial="起点" />);
    const field = screen.getByRole("textbox") as HTMLTextAreaElement;
    for (let index = 0; index < 105; index++) fireEvent.change(field, { target: { value: `版本${index}` } });
    for (let index = 0; index < 101; index++) expect(fireEvent.keyDown(field, { key: "z", ctrlKey: true })).toBe(false);
    expect(field.value).toBe("版本4");
  });
  it("keeps selection and focus for repeated format actions without submitting", async () => {
    const user = userEvent.setup();
    const submit = vi.fn((event: { preventDefault: () => void }) => event.preventDefault());
    render(<form onSubmit={submit}><Harness /></form>);
    const field = screen.getByRole("textbox") as HTMLTextAreaElement;
    field.focus();
    field.setSelectionRange(0, field.value.length);
    await user.click(screen.getByRole("button", { name: "首行缩进" }));
    expect(field.value).toBe(indent + "第一段\n" + indent + "第二段");
    expect(field).toHaveFocus();
    await user.click(screen.getByRole("button", { name: "首行缩进" }));
    expect(field.value).toBe(indent + "第一段\n" + indent + "第二段");
    await user.click(screen.getByRole("button", { name: "取消缩进" }));
    expect(field.value).toBe("第一段\n第二段");
    expect(submit).not.toHaveBeenCalled();
  });
  it("continues indentation on Enter, while leaving Shift+Enter and IME confirmation native", () => {
    render(<Harness initial={indent + "中文"} />);
    const field = screen.getByRole("textbox") as HTMLTextAreaElement;
    field.focus();
    field.setSelectionRange(field.value.length, field.value.length);
    expect(fireEvent.keyDown(field, { key: "Enter" })).toBe(false);
    expect(field.value).toBe(indent + "中文\n" + indent);
    expect(field.selectionStart).toBe(field.value.length);
    expect(fireEvent.keyDown(field, { key: "Enter", shiftKey: true })).toBe(true);
    fireEvent.compositionStart(field);
    expect(fireEvent.keyDown(field, { key: "Enter", isComposing: true })).toBe(true);
    fireEvent.compositionEnd(field);
    expect(field.value).toBe(indent + "中文\n" + indent);
  });
  it("indents the current paragraph or selection with Tab and reverses with Shift+Tab", async () => {
    const user = userEvent.setup();
    render(<Harness />);
    const field = screen.getByRole("textbox") as HTMLTextAreaElement;
    field.focus(); field.setSelectionRange(2, 2);
    await user.tab();
    expect(field).toHaveFocus();
    expect(field.value).toBe(indent + "第一段\n第二段");
    await user.tab();
    expect(field.value).toBe(indent + "第一段\n第二段");
    await user.tab({ shift: true });
    expect(field.value).toBe("第一段\n第二段");
    field.setSelectionRange(0, field.value.length, "backward");
    await user.tab();
    expect(field.value).toBe(indent + "第一段\n" + indent + "第二段");
    expect(field.selectionDirection).toBe("backward");
    await user.keyboard("{Control>}z{/Control}");
    expect(field.value).toBe("第一段\n第二段");
    await user.keyboard("{Control>}{Shift>}z{/Shift}{/Control}");
    expect(field.value).toBe(indent + "第一段\n" + indent + "第二段");
  });
  it("lets Escape followed by Tab move focus in either direction", async () => {
    const user = userEvent.setup();
    render(<Harness />);
    const field = screen.getByRole("textbox");
    field.focus();
    await user.keyboard("{Escape}");
    await user.tab();
    expect(screen.getByRole("button", { name: "下一项" })).toHaveFocus();
    field.focus();
    await user.keyboard("{Escape}");
    await user.tab({ shift: true });
    expect(screen.getByRole("button", { name: "取消缩进" })).toHaveFocus();
    expect(field).toHaveValue("第一段\n第二段");
  });
  it("leaves IME Tab and modified Tab untouched and respects the length limit", () => {
    render(<Harness initial="正文" maxLength={2} />);
    const field = screen.getByRole("textbox");
    fireEvent.compositionStart(field);
    expect(fireEvent.keyDown(field, { key: "Tab" })).toBe(true);
    fireEvent.compositionEnd(field);
    expect(fireEvent.keyDown(field, { key: "Tab", isComposing: true })).toBe(true);
    expect(fireEvent.keyDown(field, { key: "Tab", ctrlKey: true })).toBe(true);
    expect(fireEvent.keyDown(field, { key: "Tab", altKey: true })).toBe(true);
    expect(fireEvent.keyDown(field, { key: "Tab" })).toBe(false);
    expect(field).toHaveValue("正文");
    expect(screen.getByRole("status")).toHaveTextContent("字数上限");
  });
  it("never truncates content to make room for indentation", () => {
    render(<Harness initial="中文正文" maxLength={4} />);
    fireEvent.click(screen.getByRole("button", { name: "首行缩进" }));
    expect(screen.getByRole("textbox")).toHaveValue("中文正文");
    expect(screen.getByRole("status")).toHaveTextContent("字数上限");
  });
  it("allows structured editors to retain their own paragraph and Enter rules", () => {
    const change = vi.fn();
    const paragraphEdit = vi.fn((value: string, selection: { from: number; to: number }) => ({ from: selection.from, to: selection.to, insert: value.slice(selection.from, selection.to) }));
    render(<ProseTextarea aria-label="代码原文" value={indent + "代码"} onValueChange={change} paragraphEdit={paragraphEdit} continueIndentation={false} />);
    const field = screen.getByRole("textbox") as HTMLTextAreaElement;
    field.focus(); field.setSelectionRange(4, 4);
    fireEvent.click(screen.getByRole("button", { name: "首行缩进" }));
    expect(paragraphEdit).toHaveBeenCalledWith(indent + "代码", { from: 4, to: 4 }, "indent");
    expect(fireEvent.keyDown(field, { key: "Enter" })).toBe(true);
    expect(change).not.toHaveBeenCalled();
  });
  it("disables formatting for read-only fields", () => {
    render(<ProseTextarea aria-label="只读正文" value="原文" onValueChange={vi.fn()} readOnly />);
    expect(screen.getByRole("button", { name: "首行缩进" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "取消缩进" })).toBeDisabled();
    expect(fireEvent.keyDown(screen.getByRole("textbox"), { key: "Tab" })).toBe(true);
    expect(screen.getByRole("textbox")).toHaveValue("原文");
  });
});
