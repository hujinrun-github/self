import { baseKeymap, toggleMark } from "@milkdown/prose/commands";
import { closeHistory, history, redo, redoDepth, undo, undoDepth } from "@milkdown/prose/history";
import { keymap } from "@milkdown/prose/keymap";
import { Slice, type Node as ProseNode } from "@milkdown/prose/model";
import { EditorState } from "@milkdown/prose/state";
import { EditorView } from "@milkdown/prose/view";
import { useId, useLayoutEffect, useRef, useState } from "react";
import { Bold, Code2, Eraser, IndentDecrease, IndentIncrease, Italic, Redo2, Strikethrough, Underline, Undo2 } from "lucide-react";
import { FIRST_LINE_INDENT } from "../lib/firstLineIndent";
import { cleanProseSpans, PROSE_COLORS, PROSE_HIGHLIGHTS, type ProseFormat, type ProseSpan } from "../lib/prose";
import { proseDocument, proseSchema, serializeProse } from "./proseDocument";
import styles from "./ProseEditor.module.css";

export type ProseEditorProps = {
  value: string;
  textStyles?: readonly ProseSpan[];
  onChange: (value: string, textStyles: ProseSpan[]) => void;
  id?: string;
  "aria-label"?: string;
  "aria-describedby"?: string;
  className?: string;
  containerClassName?: string;
  toolbarLabel?: string;
  placeholder?: string;
  disabled?: boolean;
  readOnly?: boolean;
  required?: boolean;
  maxLength?: number;
  baseColor?: string;
  typingStyle?: ProseFormat;
  rows?: number;
  onBlur?: () => void;
};

function indentParagraphs(view: EditorView, outdent = false) {
  const { state } = view, { from, to, empty } = state.selection;
  const changes: Array<{ from: number; prefix: number }> = [];
  state.doc.forEach((paragraph, offset) => {
    const start = offset + 1, end = start + paragraph.content.size;
    if (empty ? from >= start && from <= end : start < to && end > from) changes.push({ from: start, prefix: paragraph.textContent.match(/^\u3000*/)?.[0].length ?? 0 });
  });
  const transaction = closeHistory(state.tr);
  for (const change of changes.reverse()) {
    const prefix = outdent ? "" : FIRST_LINE_INDENT;
    if (change.prefix === prefix.length) continue;
    transaction.replaceWith(change.from, change.from + change.prefix, prefix ? proseSchema.text(prefix) : []);
  }
  if (transaction.docChanged) view.dispatch(transaction.scrollIntoView());
  return changes.length > 0;
}

function clipboardProse(slice: Slice) {
  const paragraphs: ProseNode[] = [];
  let inline: ProseNode[] = [];
  const flush = () => { if (inline.length) { paragraphs.push(proseSchema.nodes.paragraph.create(null, inline)); inline = []; } };
  slice.content.forEach((node) => {
    if (node.isInline) inline.push(node);
    else { flush(); paragraphs.push(node); }
  });
  flush();
  return serializeProse(proseSchema.nodes.doc.create(null, paragraphs.length ? paragraphs : [proseSchema.nodes.paragraph.create()]));
}

export function ProseEditor(props: ProseEditorProps) {
  const host = useRef<HTMLDivElement>(null);
  const viewRef = useRef<EditorView | null>(null);
  const latest = useRef(props);
  const releaseTab = useRef(false);
  const shortcutID = useId();
  const [active, setActive] = useState<ProseFormat>({});
  const [historyState, setHistoryState] = useState({ undo: false, redo: false });
  const [notice, setNotice] = useState("");
  const locked = props.disabled || props.readOnly;
  useLayoutEffect(() => { latest.current = props; });

  useLayoutEffect(() => {
    if (!host.current) return;
    const initial = latest.current;
    const updateTools = (state: EditorState) => {
      const selected: ProseFormat = {};
      let marks = state.storedMarks ?? state.selection.$from.marks();
      if (!state.selection.empty) {
        let first = true;
        state.doc.nodesBetween(state.selection.from, state.selection.to, (node) => {
          if (!node.isText) return;
          marks = first ? node.marks : marks.filter((mark) => node.marks.some((other) => mark.eq(other)));
          first = false;
        });
      }
      for (const mark of marks) {
        if (["bold", "italic", "underline", "strike", "code"].includes(mark.type.name)) Object.assign(selected, { [mark.type.name]: true });
        else if (mark.type.name === "color" || mark.type.name === "highlight") Object.assign(selected, { [mark.type.name]: mark.attrs.value });
      }
      if (!state.selection.empty) for (const name of ["bold", "italic", "underline", "strike", "code"] as const) {
        if (state.doc.rangeHasMark(state.selection.from, state.selection.to, proseSchema.marks[name])) selected[name] = true;
        else delete selected[name];
      }
      setActive(selected);
      setHistoryState({ undo: undoDepth(state) > 0, redo: redoDepth(state) > 0 });
    };
    const view = new EditorView(host.current, {
      state: EditorState.create({
        doc: proseDocument(initial.value, initial.textStyles),
        storedMarks: initial.value ? null : Object.entries(initial.typingStyle ?? {}).filter(([name, value]) => value === true && ["bold", "italic", "underline", "strike", "code"].includes(name)).map(([name]) => proseSchema.marks[name].create()),
        plugins: [history(), keymap({
          "Mod-z": undo, "Mod-Shift-z": redo, "Mod-y": redo,
          "Mod-b": toggleMark(proseSchema.marks.bold), "Mod-i": toggleMark(proseSchema.marks.italic), "Mod-u": toggleMark(proseSchema.marks.underline),
          Enter: (state, dispatch, editor) => {
            const prefix = state.selection.$from.parent.textContent.startsWith(FIRST_LINE_INDENT);
            return baseKeymap.Enter(state, (transaction) => {
              if (prefix) transaction.insertText(FIRST_LINE_INDENT);
              dispatch?.(closeHistory(transaction));
            }, editor);
          },
          "Shift-Enter": (state, dispatch, editor) => baseKeymap.Enter(state, (transaction) => dispatch?.(closeHistory(transaction)), editor),
        }), keymap(baseKeymap)],
      }),
      editable: () => !latest.current.disabled && !latest.current.readOnly,
      attributes: (state) => ({
        id: latest.current.id ?? "", role: "textbox", "aria-label": latest.current["aria-label"] ?? "正文",
        "aria-multiline": "true", "aria-required": String(Boolean(latest.current.required)), "aria-disabled": String(Boolean(latest.current.disabled)),
        "aria-describedby": [latest.current["aria-describedby"], !latest.current.disabled && !latest.current.readOnly ? shortcutID : undefined].filter(Boolean).join(" "),
        "data-empty": String(state.doc.childCount === 1 && state.doc.textContent.length === 0), "data-placeholder": latest.current.placeholder ?? "",
        class: [styles.editor, latest.current.className].filter(Boolean).join(" "), spellcheck: "true",
        style: /^#[a-fA-F0-9]{6}([a-fA-F0-9]{2})?$/.test(latest.current.baseColor ?? "") ? `color:${latest.current.baseColor}` : "",
      }),
      clipboardTextParser: (text) => Slice.maxOpen(proseDocument(text).content),
      clipboardTextSerializer: (slice) => clipboardProse(slice).value,
      transformPasted: (slice) => {
        const content = clipboardProse(slice);
        return Slice.maxOpen(proseDocument(content.value, content.textStyles).content);
      },
      handlePaste: (editor, _event, slice) => {
        if (latest.current.disabled || latest.current.readOnly) return true;
        const { selection } = editor.state;
        const first = selection.$from.depth ? selection.$from.before(1) : 0;
        const lastSeparator = selection.$to.depth ? selection.$to.parent.attrs.separator : "\n";
        const transaction = closeHistory(editor.state.tr.replaceSelection(slice));
        if (slice.content.childCount > 1) {
          const start = transaction.mapping.map(first, -1), paragraph = transaction.doc.nodeAt(start);
          if (paragraph?.type === proseSchema.nodes.paragraph) transaction.setNodeMarkup(start, undefined, { ...paragraph.attrs, separator: slice.content.firstChild?.attrs.separator ?? "\n" });
        }
        if (transaction.selection.$to.depth) {
          const end = transaction.selection.$to.before(1), paragraph = transaction.doc.nodeAt(end);
          if (paragraph?.type === proseSchema.nodes.paragraph) transaction.setNodeMarkup(end, undefined, { ...paragraph.attrs, separator: lastSeparator });
        }
        editor.dispatch(transaction.setMeta("paste", true).setMeta("uiEvent", "paste").scrollIntoView());
        return true;
      },
      dispatchTransaction(transaction) {
        if (transaction.getMeta("proseExternal")) setNotice("");
        const next = view.state.apply(transaction);
        if (transaction.docChanged) {
          const content = serializeProse(next.doc);
          const max = latest.current.maxLength;
          if ((max !== undefined && max >= 0 && content.value.length > max && content.value.length > serializeProse(view.state.doc).value.length) || content.textStyles.length > 2000) {
            setNotice(content.textStyles.length > 2000 ? "格式片段过多，请先清除部分格式。" : "已达到字数上限。");
            return;
          }
          setNotice("");
          view.updateState(next);
          latest.current.onChange(content.value, content.textStyles);
        } else view.updateState(next);
        updateTools(view.state);
      },
      handleDOMEvents: {
        blur: () => { releaseTab.current = false; latest.current.onBlur?.(); return false; },
        compositionstart: () => { releaseTab.current = false; return false; },
        keydown: (editor, event) => {
          if (latest.current.disabled || latest.current.readOnly) return true;
          if (event.isComposing || event.keyCode === 229 || editor.composing) return false;
          if (event.key === "Escape" && !event.ctrlKey && !event.metaKey && !event.altKey) { releaseTab.current = true; return false; }
          if (["Shift", "Control", "Meta", "Alt"].includes(event.key)) return false;
          const escape = releaseTab.current; releaseTab.current = false;
          if (event.key !== "Tab" || event.ctrlKey || event.metaKey || event.altKey) return false;
          if (escape) return true;
          event.preventDefault(); indentParagraphs(editor, event.shiftKey); return true;
        },
      },
    });
    viewRef.current = view;
    updateTools(view.state);
    return () => { viewRef.current = null; view.destroy(); };
  }, [shortcutID]);

  useLayoutEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    const current = serializeProse(view.state.doc);
    if (current.value !== props.value || JSON.stringify(current.textStyles) !== JSON.stringify(cleanProseSpans(props.value, props.textStyles))) {
      const expected = proseDocument(props.value, props.textStyles), normalized = serializeProse(expected);
      // The final paragraph's separator is invisible. A join can keep an old
      // CRLF attribute there; controlled echoes must retain cursor and history.
      if (current.value !== normalized.value || JSON.stringify(current.textStyles) !== JSON.stringify(normalized.textStyles)) {
        view.updateState(EditorState.create({ doc: expected, plugins: view.state.plugins }));
        releaseTab.current = false;
        view.dispatch(view.state.tr.setMeta("proseExternal", true));
      }
    }
    view.setProps({ editable: () => !latest.current.disabled && !latest.current.readOnly });
  }, [props.value, props.textStyles, props.disabled, props.readOnly, props.id, props.className, props.baseColor]);

  function format(name: "bold" | "italic" | "underline" | "strike" | "code") {
    const view = viewRef.current;
    if (!view || locked) return;
    toggleMark(proseSchema.marks[name])(view.state, (transaction) => view.dispatch(closeHistory(transaction)), view);
    view.focus();
  }
  function color(name: "color" | "highlight", value: string) {
    const view = viewRef.current;
    if (!view || locked) return;
    const { from, to, empty } = view.state.selection, mark = proseSchema.marks[name];
    const transaction = closeHistory(view.state.tr);
    if (empty) {
      transaction.removeStoredMark(mark);
      if (value) transaction.addStoredMark(mark.create({ value }));
    } else {
      transaction.removeMark(from, to, mark);
      if (value) transaction.addMark(from, to, mark.create({ value }));
    }
    view.dispatch(transaction); view.focus();
  }
  function action(kind: "undo" | "redo" | "indent" | "outdent" | "clear") {
    const view = viewRef.current;
    if (!view || locked) return;
    if (kind === "undo" || kind === "redo") (kind === "undo" ? undo : redo)(view.state, view.dispatch, view);
    else if (kind === "indent" || kind === "outdent") indentParagraphs(view, kind === "outdent");
    else {
      const { from, to, empty } = view.state.selection;
      view.dispatch(closeHistory(empty ? view.state.tr.setStoredMarks([]) : view.state.tr.removeMark(from, to)));
    }
    view.focus();
  }
  return <div className={[styles.root, props.containerClassName].filter(Boolean).join(" ")}>
    <div className={styles.toolbar} role="toolbar" aria-label={props.toolbarLabel ?? `${props["aria-label"] ?? "正文"}段落格式`}>
      {([["bold", "加粗", Bold], ["italic", "斜体", Italic], ["underline", "下划线", Underline], ["strike", "删除线", Strikethrough], ["code", "行内代码", Code2]] as const).map(([name, label, Icon]) => <button key={name} type="button" aria-label={label} title={label} aria-pressed={Boolean(active[name])} disabled={locked} onMouseDown={(event) => event.preventDefault()} onClick={() => format(name)}><Icon size={17} /></button>)}
      <label className={styles.select}><span>文字颜色</span><select aria-label="文字颜色" disabled={locked} value={active.color ?? ""} onChange={(event) => color("color", event.target.value)}><option value="">默认</option>{PROSE_COLORS.map((item) => <option value={item.value} key={item.value}>{item.label}</option>)}</select></label>
      <label className={styles.select}><span>高亮</span><select aria-label="高亮颜色" disabled={locked} value={active.highlight ?? ""} onChange={(event) => color("highlight", event.target.value)}><option value="">无</option>{PROSE_HIGHLIGHTS.map((item) => <option value={item.value} key={item.value}>{item.label}</option>)}</select></label>
      {([["indent", "首行缩进", IndentIncrease], ["outdent", "取消缩进", IndentDecrease], ["clear", "清除格式", Eraser], ["undo", "撤销", Undo2], ["redo", "重做", Redo2]] as const).map(([kind, label, Icon]) => <button key={kind} type="button" aria-label={label} title={kind === "indent" ? `${label} (Tab)` : kind === "outdent" ? `${label} (Shift+Tab)` : label} disabled={locked || (kind === "undo" && !historyState.undo) || (kind === "redo" && !historyState.redo)} onMouseDown={(event) => event.preventDefault()} onClick={() => action(kind)}><Icon size={17} /></button>)}
    </div>
    {!locked && <p className={styles.hint} id={shortcutID}>选中文字设置格式 · Tab 首行缩进 · Shift+Tab 取消 · Esc 后按 Tab 切换焦点</p>}
    <div ref={host} />
    {notice && <p className={styles.notice} role="status">{notice}</p>}
  </div>;
}
