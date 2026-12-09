import { describe, expect, it } from "vitest";
import { FIRST_LINE_INDENT as indent, firstLineIndentEdit } from "./firstLineIndent";

function apply(value: string, from: number, to: number, direction: "indent" | "outdent" = "indent") {
  const edit = firstLineIndentEdit(value, { from, to }, direction);
  return { ...edit, value: value.slice(0, edit.from) + edit.insert + value.slice(edit.to) };
}

describe("plain-text first-line indentation", () => {
  it("changes only the current paragraph and preserves the caret", () => {
    const value = "第一段\n第二段的正文\n第三段";
    const result = apply(value, 7, 7);
    expect(result.value).toBe("第一段\n" + indent + "第二段的正文\n第三段");
    expect(result.anchor).toBe(9);
    expect(result.head).toBe(9);
  });
  it("formats a selection, preserves blank lines and excludes the following paragraph", () => {
    const result = apply("甲\n\n乙\n丙", 0, 5);
    expect(result.value).toBe(indent + "甲\n\n" + indent + "乙\n丙");
    expect(result.head).toBe(9);
    expect(apply(result.value, result.anchor, result.head, "outdent").value).toBe("甲\n\n乙\n丙");
  });
  it("is idempotent and normalizes a single full-width space without losing text", () => {
    const result = apply("\u3000中文\n" + indent + "原有缩进", 0, 11);
    expect(result.value).toBe(indent + "中文\n" + indent + "原有缩进");
    expect(apply(result.value, 0, result.value.length).value).toBe(result.value);
    expect(apply(result.value, 0, result.value.length, "outdent").value).toBe("中文\n原有缩进");
    expect(apply("\u3000\u3000\u3000正文", 3, 3).value).toBe(indent + "正文");
  });
  it("keeps CRLF, Unicode, trailing text and ASCII spaces intact", () => {
    const value = "😀 中文\r\n  第二段\r\n尾段";
    const result = apply(value, 0, value.indexOf("尾段"));
    expect(result.value).toBe(indent + "😀 中文\r\n" + indent + "  第二段\r\n尾段");
    expect(apply(result.value, 0, result.head, "outdent").value).toBe(value);
  });
  it("allows beginning an empty paragraph, including before the first newline", () => {
    expect(apply("", 0, 0).value).toBe(indent);
    expect(apply("\n正文", 0, 0).value).toBe(indent + "\n正文");
    expect(apply("正文\n", 3, 3).value).toBe("正文\n" + indent);
    expect(apply(indent, 2, 2, "outdent").value).toBe("");
  });
});
