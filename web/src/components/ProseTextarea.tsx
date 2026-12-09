import { forwardRef, useCallback, useId, useLayoutEffect, useRef, useState, type TextareaHTMLAttributes } from "react";
import { FIRST_LINE_INDENT, firstLineIndentEdit, type FirstLineIndentEdit, type IndentDirection } from "../lib/firstLineIndent";
import styles from "./ProseTextarea.module.css";

type ParagraphEdit = Omit<FirstLineIndentEdit, "anchor" | "head"> & Partial<Pick<FirstLineIndentEdit, "anchor" | "head">>;
type SelectionSnapshot = { value: string; start: number; end: number; direction: "forward" | "backward" | "none" };
type TextHistory = { current: SelectionSnapshot; past: SelectionSnapshot[]; future: SelectionSnapshot[]; group: { kind: string; time: number } | null };
function snapshot(node: HTMLTextAreaElement | null, value: string): SelectionSnapshot {
  const clamp = (position: number) => Math.max(0, Math.min(value.length, position));
  return { value, start: clamp(node?.selectionStart ?? 0), end: clamp(node?.selectionEnd ?? 0), direction: node?.selectionDirection ?? "none" };
}
function boundHistory(history: TextHistory) {
  let size = [...history.past, ...history.future].reduce((sum, item) => sum + item.value.length, 0);
  while (history.past.length + history.future.length > 100 || size > 2_000_000) {
    const removed = history.past.length ? history.past.shift() : history.future.shift();
    if (!removed) break;
    size -= removed.value.length;
  }
}
type ProseTextareaProps = Omit<TextareaHTMLAttributes<HTMLTextAreaElement>, "value" | "defaultValue" | "onChange"> & {
  value: string;
  onValueChange: (value: string) => void;
  toolbarLabel?: string;
  containerClassName?: string;
  paragraphEdit?: (value: string, selection: { from: number; to: number }, direction: IndentDirection) => ParagraphEdit;
  continueIndentation?: boolean;
};

export const ProseTextarea = forwardRef<HTMLTextAreaElement, ProseTextareaProps>(function ProseTextarea({
  value, onValueChange, toolbarLabel, containerClassName, disabled, readOnly,
  paragraphEdit = firstLineIndentEdit, continueIndentation = true,
  maxLength, onKeyDown, onCompositionStart, onCompositionEnd, onSelect, onBlur, ...props
}, forwardedRef) {
  const input = useRef<HTMLTextAreaElement | null>(null);
  const shortcutID = useId();
  const releaseTab = useRef(false);
  const composing = useRef(false);
  const compositionStart = useRef<SelectionSnapshot | null>(null);
  const beforeInput = useRef<{ snapshot: SelectionSnapshot; kind: string } | null>(null);
  const history = useRef<TextHistory>({ current: { value, start: 0, end: 0, direction: "none" }, past: [], future: [], group: null });
  const beforeInputHandler = useRef<(event: InputEvent) => void>(() => {});
  const pending = useRef<{ start: number; end: number; direction: "forward" | "backward" | "none" } | null>(null);
  const [notice, setNotice] = useState("");
  const restoreSelection = useCallback(() => {
    const selection = pending.current;
    if (!selection || !input.current) return;
    input.current.focus({ preventScroll: true });
    input.current.setSelectionRange(selection.start, selection.end, selection.direction);
    pending.current = null;
  }, []);
  useLayoutEffect(() => {
    // A controlled echo equals the recorded value. A different external load
    // starts a new document and must never undo into the previous document.
    if (history.current.current.value !== value) {
      history.current = { current: snapshot(input.current, value), past: [], future: [], group: null };
      composing.current = false; compositionStart.current = null; beforeInput.current = null; pending.current = null;
      releaseTab.current = false;
    }
    restoreSelection();
  }, [value, restoreSelection]);
  function record(before: SelectionSnapshot, next: SelectionSnapshot, kind = "") {
    const state = history.current;
    if (before.value !== next.value) {
      const canGroup = ["insertText", "deleteContentBackward", "deleteContentForward"].includes(kind)
        && before.start === before.end && state.group?.kind === kind && Date.now() - state.group.time < 1000;
      if (!canGroup) state.past.push(before);
      state.future = [];
      state.group = kind ? { kind, time: Date.now() } : null;
    }
    state.current = next;
    boundHistory(state);
  }
  function restore(next: SelectionSnapshot) {
    pending.current = { start: next.start, end: next.end, direction: next.direction };
    setNotice("");
    beforeInput.current = null;
    onValueChange(next.value);
  }
  function moveHistory(direction: "undo" | "redo") {
    if (disabled || readOnly || composing.current) return;
    const state = history.current;
    const source = direction === "undo" ? state.past : state.future;
    const next = source.pop();
    if (!next) return;
    const previous = snapshot(input.current, state.current.value);
    (direction === "undo" ? state.future : state.past).push(previous);
    state.current = next; state.group = null; boundHistory(state);
    restore(next);
  }
  useLayoutEffect(() => {
    beforeInputHandler.current = (event) => {
      if (event.defaultPrevented || disabled || readOnly || composing.current || event.isComposing) return;
      if (event.inputType === "historyUndo" || event.inputType === "historyRedo") {
        event.preventDefault(); moveHistory(event.inputType === "historyUndo" ? "undo" : "redo");
      } else beforeInput.current = { snapshot: snapshot(input.current, input.current?.value ?? value), kind: event.inputType };
    };
  });
  useLayoutEffect(() => {
    const node = input.current;
    const handle = (event: Event) => beforeInputHandler.current(event as InputEvent);
    node?.addEventListener("beforeinput", handle);
    return () => node?.removeEventListener("beforeinput", handle);
  }, []);
  function commit(edit: ParagraphEdit) {
    const next = value.slice(0, edit.from) + edit.insert + value.slice(edit.to);
    if (maxLength !== undefined && maxLength >= 0 && next.length > maxLength) {
      setNotice("已达到字数上限，无法继续缩进。");
      return;
    }
    setNotice("");
    const anchor = edit.anchor ?? edit.from + edit.insert.length;
    const previous = snapshot(input.current, value);
    const nextSnapshot = { value: next, start: anchor, end: edit.head ?? anchor, direction: previous.direction };
    pending.current = { start: nextSnapshot.start, end: nextSnapshot.end, direction: nextSnapshot.direction };
    if (next === value) restoreSelection();
    else { record(previous, nextSnapshot); onValueChange(next); }
  }
  function format(direction: IndentDirection) {
    if (!input.current || disabled || readOnly || composing.current) return;
    commit(paragraphEdit(value, { from: input.current.selectionStart, to: input.current.selectionEnd }, direction));
  }
  return <span className={[styles.root, containerClassName].filter(Boolean).join(" ")}>
    <span className={styles.toolbar} role="toolbar" aria-label={toolbarLabel ?? (props["aria-label"] ?? "正文") + "段落格式"}>
      <button type="button" disabled={disabled || readOnly} title="当前段落或所选段落首行缩进两个字符 (Tab)" onMouseDown={(event) => event.preventDefault()} onClick={() => format("indent")}>首行缩进</button>
      <button type="button" disabled={disabled || readOnly} title="取消当前段落或所选段落的首行缩进 (Shift+Tab)" onMouseDown={(event) => event.preventDefault()} onClick={() => format("outdent")}>取消缩进</button>
    </span>
    {!disabled && !readOnly && <span className={styles.shortcut} id={shortcutID}>Tab 首行缩进 · Shift+Tab 取消 · Esc 后按 Tab 切换焦点</span>}
    <textarea {...props} aria-describedby={[props["aria-describedby"], !disabled && !readOnly ? shortcutID : undefined].filter(Boolean).join(" ") || undefined} disabled={disabled} readOnly={readOnly} maxLength={maxLength} value={value} ref={(node) => {
      input.current = node;
      if (typeof forwardedRef === "function") forwardedRef(node);
      else if (forwardedRef) forwardedRef.current = node;
    }} onChange={(event) => {
      pending.current = null;
      setNotice("");
      const next = snapshot(event.currentTarget, event.currentTarget.value);
      if (next.value === history.current.current.value) { history.current.current = next; return; }
      if (composing.current) history.current.current = next;
      else {
        const before = beforeInput.current;
        record(before?.snapshot ?? history.current.current, next, before?.kind ?? (event.nativeEvent as InputEvent).inputType ?? "");
      }
      beforeInput.current = null;
      onValueChange(next.value);
    }} onSelect={(event) => {
      const current = history.current.current;
      if (current.value === event.currentTarget.value) {
        const next = snapshot(event.currentTarget, current.value);
        if (next.start !== current.start || next.end !== current.end) history.current.group = null;
        history.current.current = next;
      }
      onSelect?.(event);
    }} onBlur={(event) => {
      releaseTab.current = false;
      onBlur?.(event);
    }} onCompositionStart={(event) => {
      composing.current = true;
      releaseTab.current = false;
      compositionStart.current = snapshot(event.currentTarget, event.currentTarget.value);
      beforeInput.current = null;
      onCompositionStart?.(event);
    }} onCompositionEnd={(event) => {
      composing.current = false;
      const next = snapshot(event.currentTarget, event.currentTarget.value);
      const previousValue = history.current.current.value;
      if (compositionStart.current) record(compositionStart.current, next);
      compositionStart.current = null;
      if (previousValue !== next.value) onValueChange(next.value);
      onCompositionEnd?.(event);
    }} onKeyDown={(event) => {
      onKeyDown?.(event);
      if (event.defaultPrevented || disabled || readOnly || composing.current || event.nativeEvent.isComposing || event.keyCode === 229) return;
      if (event.key === "Escape" && !event.ctrlKey && !event.metaKey && !event.altKey) {
        releaseTab.current = true;
        return;
      }
      if (["Shift", "Control", "Meta", "Alt"].includes(event.key)) return;
      const allowFocusNavigation = releaseTab.current;
      releaseTab.current = false;
      if (event.key === "Tab" && !event.ctrlKey && !event.metaKey && !event.altKey) {
        if (allowFocusNavigation) return;
        event.preventDefault();
        format(event.shiftKey ? "outdent" : "indent");
        return;
      }
      const key = event.key.toLowerCase();
      if ((event.ctrlKey || event.metaKey) && !event.altKey && (key === "z" || (key === "y" && event.ctrlKey))) {
        event.preventDefault(); moveHistory(key === "y" || event.shiftKey ? "redo" : "undo"); return;
      }
      if (!continueIndentation || event.key !== "Enter" || event.shiftKey || event.ctrlKey || event.metaKey || event.altKey) return;
      const { selectionStart: from, selectionEnd: to } = event.currentTarget;
      const lineFrom = value.slice(0, from).lastIndexOf("\n") + 1;
      if (!value.startsWith(FIRST_LINE_INDENT, lineFrom)) return;
      event.preventDefault();
      const insert = "\n" + FIRST_LINE_INDENT;
      commit({ from, to, insert, anchor: from + insert.length, head: from + insert.length });
    }} />
    {notice && <span className={styles.notice} role="status">{notice}</span>}
  </span>;
});
