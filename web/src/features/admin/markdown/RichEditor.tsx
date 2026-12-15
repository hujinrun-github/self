import { commandsCtx, defaultValueCtx, Editor, editorViewCtx, editorViewOptionsCtx, parserCtx, rootCtx, serializerCtx } from "@milkdown/core";
import { history } from "@milkdown/plugin-history";
import {
  codeBlockSchema, commonmark, imageSchema, insertHrCommand, liftListItemCommand, toggleEmphasisCommand,
  toggleInlineCodeCommand, toggleStrongCommand, wrapInBlockquoteCommand, wrapInBulletListCommand,
  wrapInHeadingCommand, wrapInOrderedListCommand,
} from "@milkdown/preset-commonmark";
import { gfm, toggleStrikethroughCommand } from "@milkdown/preset-gfm";
import { lift, toggleMark } from "@milkdown/prose/commands";
import { $markSchema, $remark } from "@milkdown/utils";
import { closeHistory, redo, undo } from "@milkdown/prose/history";
import { Slice } from "@milkdown/prose/model";
import { EditorState, TextSelection } from "@milkdown/prose/state";
import type { SelectionBookmark, Transaction } from "@milkdown/prose/state";
import type { EditorView, NodeView, NodeViewConstructor } from "@milkdown/prose/view";
import { forwardRef, useEffect, useImperativeHandle, useLayoutEffect, useRef, useState } from "react";
import type { CSSProperties } from "react";

import { isSafeLink, resolveRemoteImageURL } from "../../../lib/media";
import { FIRST_LINE_INDENT } from "../../../lib/firstLineIndent";
import { markdownProseNodeType, proseTags, remarkMarkdownProse, type MarkdownProseKind } from "../../../lib/markdownProse";
import { proseColor, proseHighlight } from "../../../lib/prose";
import { normalizeLooseImageReferences } from "./markdownTools";
import type { RichEditorHandle, RichEditorProps } from "./richEditorTypes";
import styles from "./RichEditor.module.css";

function imageDisplayURL(source: string): string {
  const media = source.match(/^media:\/\/asset\/(\d+)\/([a-z_][a-z0-9_-]*)$/);
  if (media) return `/media/${media[1]}/${media[2]}`;
  if (!isSafeLink(source) || source.trim().toLowerCase().startsWith("mailto:")) return "";
  return resolveRemoteImageURL(source) ?? "";
}

const safeImageSchema = imageSchema.extendSchema((previous) => (ctx) => {
  const base = previous(ctx);
  return {
    ...base,
    parseDOM: [{
      tag: "img[src]",
      getAttrs: (dom) => ({
        src: dom.getAttribute("data-markdown-src") ?? dom.getAttribute("src") ?? "",
        alt: dom.getAttribute("alt") ?? "", title: dom.getAttribute("title") ?? "",
      }),
    }],
    toDOM: (node) => ["img", {
      src: imageDisplayURL(String(node.attrs.src)), "data-markdown-src": node.attrs.src,
      alt: node.attrs.alt ?? "", title: node.attrs.title ?? "", loading: "lazy",
    }],
    parseMarkdown: {
      match: base.parseMarkdown.match,
      runner: (state, node, type) => {
        state.addNode(type, { src: node.url ?? "", alt: node.alt ?? "", title: node.title ?? "" });
      },
    },
  };
});

const metadataCodeSchema = codeBlockSchema.extendSchema((previous) => (ctx) => {
  const base = previous(ctx);
  return {
    ...base,
    attrs: { ...base.attrs, meta: { default: "", validate: "string" } },
    parseDOM: [{ tag: "pre", preserveWhitespace: "full", getAttrs: (dom) => ({
      language: dom.getAttribute("data-language") ?? "", meta: dom.getAttribute("data-meta") ?? "",
    }) }],
    toDOM: (node) => ["pre", { "data-language": node.attrs.language, "data-meta": node.attrs.meta }, ["code", 0]],
    parseMarkdown: {
      match: base.parseMarkdown.match,
      runner: (state, node, type) => {
        state.openNode(type, { language: node.lang ?? "", meta: node.meta ?? "" });
        if (node.value) state.addText(String(node.value));
        state.closeNode();
      },
    },
    toMarkdown: {
      match: base.toMarkdown.match,
      runner: (state, node) => {
        state.addNode("code", undefined, node.textContent, { lang: node.attrs.language, meta: node.attrs.meta || undefined });
      },
    },
  };
});

const richCommonmark = commonmark.filter((plugin) => !imageSchema.some((item) => item === plugin) && !codeBlockSchema.some((item) => item === plugin));
const backgroundParagraphMeta = "rich-editor-background-paragraph";

const proseRemark = $remark("safeMarkdownProse", () => remarkMarkdownProse);
const proseMarks = (["underline", "textColor", "highlight"] as const).map((kind) => {
  const name = markdownProseNodeType(kind);
  return $markSchema(name, () => ({
    attrs: { tone: { default: "", validate: "string" } },
    parseDOM: [{
      tag: kind === "underline" ? "u" : kind === "textColor" ? "span[data-text-color]" : "mark[data-highlight]",
      getAttrs: (dom: HTMLElement) => {
        const tone = dom.getAttribute(kind === "textColor" ? "data-text-color" : "data-highlight") ?? "";
        return proseTags(kind, tone) ? { tone } : false;
      },
    }],
    toDOM: (mark) => kind === "underline" ? ["u", 0] : kind === "textColor"
      ? ["span", { "data-text-color": mark.attrs.tone, style: `color:${proseColor(mark.attrs.tone) ?? "inherit"}` }, 0]
      : ["mark", { "data-highlight": mark.attrs.tone, style: `background-color:${proseHighlight(mark.attrs.tone) ?? "transparent"};color:inherit` }, 0],
    parseMarkdown: {
      match: (node) => node.type === name,
      runner: (state, node, type) => { state.openMark(type, { tone: node.tone ?? "" }); if (node.children) state.next(node.children); state.closeMark(type); },
    },
    toMarkdown: { match: (mark) => mark.type.name === name, runner: (state, mark) => { state.withMark(mark, name, undefined, { tone: mark.attrs.tone }); } },
  }));
});

function formatRichProse(view: EditorView, kind: MarkdownProseKind, tone?: string) {
  const type = view.state.schema.marks[markdownProseNodeType(kind)];
  if (!type) return;
  if (kind === "underline") { toggleMark(type)(view.state, (transaction) => view.dispatch(closeHistory(transaction))); return; }
  if (tone !== undefined && !proseTags(kind, tone)) return;
  const { from, to, empty } = view.state.selection;
  const transaction = closeHistory(view.state.tr);
  if (empty) { if (tone) transaction.addStoredMark(type.create({ tone })); else transaction.removeStoredMark(type); }
  else { transaction.removeMark(from, to, type); if (tone) transaction.addMark(from, to, type.create({ tone })); }
  view.dispatch(transaction);
}

function clearRichFormatting(view: EditorView) {
  const { from, to, empty } = view.state.selection;
  const transaction = closeHistory(view.state.tr);
  for (const name of ["strong", "emphasis", "strike_through", ...["underline", "textColor", "highlight"].map((kind) => markdownProseNodeType(kind as MarkdownProseKind))]) {
    const type = view.state.schema.marks[name];
    if (!type) continue;
    if (empty) transaction.removeStoredMark(type); else transaction.removeMark(from, to, type);
  }
  view.dispatch(transaction);
}

function indentRichParagraphs(view: EditorView, direction: "indent" | "outdent") {
  const { state } = view;
  const paragraphs: Array<{ pos: number; prefix: string }> = [];
  const { from, to, empty } = state.selection;
  state.doc.descendants((node, pos, parent) => {
    if (node.type.name !== "paragraph" || parent !== state.doc) return;
    const start = pos + 1, end = start + node.content.size;
    if (!(empty ? from >= start && from <= end : start < to && end > from)) return;
    let prefix = "", collecting = true;
    node.forEach((child) => {
      if (!collecting) return;
      if (!child.isText) { collecting = false; return; }
      const text = child.text ?? "", leading = text.match(/^\u3000*/)?.[0] ?? "";
      prefix += leading;
      if (leading.length < text.length) collecting = false;
    });
    paragraphs.push({ pos: start, prefix });
  });
  if (!paragraphs.length) return false;
  const transaction = closeHistory(state.tr);
  for (const { pos, prefix } of paragraphs.reverse()) {
    const next = direction === "indent" ? FIRST_LINE_INDENT : "";
    if (prefix === next) continue;
    if (next) transaction.replaceWith(pos, pos + prefix.length, state.schema.text(next));
    else transaction.delete(pos, pos + prefix.length);
  }
  if (transaction.docChanged) view.dispatch(transaction.scrollIntoView());
  return true;
}

const taskItemView: NodeViewConstructor = (initialNode, view, getPos) => {
  let node = initialNode;
  const task = node.attrs.checked != null;
  const dom = document.createElement("li");
  const contentDOM = task ? document.createElement("div") : dom;
  const checkbox = task ? document.createElement("input") : null;
  const refresh = () => {
    dom.dataset.itemType = task ? "task" : "list";
    dom.dataset.label = String(node.attrs.label);
    dom.dataset.listType = String(node.attrs.listType);
    dom.dataset.spread = String(node.attrs.spread);
    if (checkbox) { checkbox.checked = Boolean(node.attrs.checked); dom.dataset.checked = String(node.attrs.checked); }
  };
  if (checkbox) {
    checkbox.type = "checkbox";
    checkbox.contentEditable = "false";
    checkbox.setAttribute("aria-label", "完成任务");
    checkbox.addEventListener("mousedown", (event) => event.preventDefault());
    checkbox.addEventListener("change", () => {
      const pos = getPos();
      if (pos == null) return;
      view.dispatch(closeHistory(view.state.tr).setNodeMarkup(pos, undefined, { ...node.attrs, checked: checkbox.checked }));
    });
    contentDOM.setAttribute("data-task-content", "");
    dom.append(checkbox, contentDOM);
  }
  refresh();
  const nodeView: NodeView = {
    dom, contentDOM,
    update(next) {
      if (next.type !== node.type || (next.attrs.checked != null) !== task) return false;
      node = next; refresh(); return true;
    },
    stopEvent: (event) => event.target === checkbox,
    ignoreMutation: (mutation) => mutation.type !== "selection" && mutation.target === checkbox,
  };
  return nodeView;
};

export const RichEditor = forwardRef<RichEditorHandle, RichEditorProps>(function RichEditor(props, ref) {
  const mountRef = useRef<HTMLDivElement>(null);
  const editorRef = useRef<Editor | null>(null);
  const propsRef = useRef(props);
  const appliedValueRef = useRef(props.value);
  const serializedValueRef = useRef("");
  const pendingValueRef = useRef<string | null>(null);
  const releaseNextTab = useRef(false);
  const rememberedSelection = useRef<SelectionBookmark | null>(null);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState("");

  useLayoutEffect(() => { propsRef.current = props; });

  function syncValue(editor: Editor, value: string) {
    if (value === appliedValueRef.current) return;
    editor.action((ctx) => {
      const view = ctx.get(editorViewCtx);
      if (view.composing) { pendingValueRef.current = value; return; }
      const doc = ctx.get(parserCtx)(normalizeLooseImageReferences(value));
      if (!doc) return;
      appliedValueRef.current = value;
      serializedValueRef.current = ctx.get(serializerCtx)(doc);
      pendingValueRef.current = null;
      rememberedSelection.current = null;
      // An external source replacement starts a fresh history, so undo cannot resurrect stale source.
      const state = EditorState.create({ doc, schema: view.state.schema, plugins: view.state.plugins });
      view.updateState(state);
    });
  }

  useImperativeHandle(ref, () => ({
    rememberSelection() { editorRef.current?.action((ctx) => { rememberedSelection.current = ctx.get(editorViewCtx).state.selection.getBookmark(); }); },
    formatProse(kind, tone) {
      editorRef.current?.action((ctx) => {
        const view = ctx.get(editorViewCtx);
        if (rememberedSelection.current) { view.dispatch(view.state.tr.setSelection(rememberedSelection.current.resolve(view.state.doc))); rememberedSelection.current = null; }
        formatRichProse(view, kind, tone); view.focus();
      });
    },
    getSelectedText() {
      return editorRef.current?.action((ctx) => {
        const { doc, selection } = ctx.get(editorViewCtx).state;
        return doc.textBetween(selection.from, selection.to, "\n");
      }) ?? "";
    },
    format(action) {
      editorRef.current?.action((ctx) => {
        const view = ctx.get(editorViewCtx);
        const commands = ctx.get(commandsCtx);
        const ancestor = (type: string) => {
          for (let depth = view.state.selection.$from.depth; depth > 0; depth -= 1) {
            if (view.state.selection.$from.node(depth).type.name === type) return true;
          }
          return false;
        };
        if (action === "underline") formatRichProse(view, "underline");
        else if (action === "clearFormat") clearRichFormatting(view);
        else if (action === "indent" || action === "outdent") {
          indentRichParagraphs(view, action);
        } else if (action === "bold") commands.call(toggleStrongCommand.key);
        else if (action === "italic") commands.call(toggleEmphasisCommand.key);
        else if (action === "strike") commands.call(toggleStrikethroughCommand.key);
        else if (action === "inlineCode") commands.call(toggleInlineCodeCommand.key);
        else if (action === "divider") commands.call(insertHrCommand.key);
        else if (action.startsWith("heading")) commands.call(wrapInHeadingCommand.key, Number(action.slice(-1)));
        else if (action === "quote") {
          if (ancestor("blockquote")) lift(view.state, view.dispatch, view);
          else commands.call(wrapInBlockquoteCommand.key);
        } else if (action === "bulletList" || action === "orderedList") {
          const type = action === "bulletList" ? "bullet_list" : "ordered_list";
          const { $from } = view.state.selection;
          let listDepth = $from.depth;
          while (listDepth > 0 && !["bullet_list", "ordered_list"].includes($from.node(listDepth).type.name)) listDepth -= 1;
          if (listDepth > 0) {
            const list = $from.node(listDepth);
            if (list.type.name === type) commands.call(liftListItemCommand.key);
            else view.dispatch(closeHistory(view.state.tr).setNodeMarkup($from.before(listDepth), view.state.schema.nodes[type], { ...list.attrs, order: 1 }).scrollIntoView());
          } else commands.call(action === "bulletList" ? wrapInBulletListCommand.key : wrapInOrderedListCommand.key);
        } else if (action === "taskList") {
          if (!ancestor("list_item")) commands.call(wrapInBulletListCommand.key);
          const { state } = view;
          const transaction = state.tr;
          const items: Array<{ pos: number; checked: boolean | null }> = [];
          state.doc.nodesBetween(state.selection.from, Math.min(state.doc.content.size, state.selection.to + 1), (node, pos) => {
            if (node.type.name === "list_item") items.push({ pos, checked: node.attrs.checked });
          });
          const removeTasks = items.length > 0 && items.every((item) => item.checked != null);
          for (const { pos, checked } of items) {
            const node = state.doc.nodeAt(pos)!;
            transaction.setNodeMarkup(pos, undefined, { ...node.attrs, checked: removeTasks ? null : checked ?? false });
          }
          if (transaction.docChanged) view.dispatch(transaction);
        }
        view.focus();
      });
    },
    insertMarkdown(markdown, replaceSelection = true, block = false) {
      editorRef.current?.action((ctx) => {
        const view = ctx.get(editorViewCtx);
        const doc = ctx.get(parserCtx)(normalizeLooseImageReferences(markdown));
        if (!doc) return;
        const transaction = closeHistory(view.state.tr);
        if (!replaceSelection) transaction.setSelection(TextSelection.near(transaction.doc.resolve(transaction.selection.to)));
        const slice = block ? new Slice(doc.content, 0, 0) : Slice.maxOpen(doc.content);
        view.dispatch(transaction.replaceSelection(slice).scrollIntoView());
        view.focus();
      });
    },
    focus() { editorRef.current?.action((ctx) => ctx.get(editorViewCtx).focus()); },
    goToHeading(index) {
      editorRef.current?.action((ctx) => {
        const view = ctx.get(editorViewCtx);
        let count = 0;
        let position: number | null = null;
        view.state.doc.descendants((node, pos) => {
          if (node.type.name === "heading" && count++ === index) position = pos + 1;
        });
        if (position != null) view.dispatch(view.state.tr.setSelection(TextSelection.near(view.state.doc.resolve(position))).scrollIntoView());
        view.focus();
      });
    },
    undo() { editorRef.current?.action((ctx) => { const view = ctx.get(editorViewCtx); undo(view.state, view.dispatch); view.focus(); }); },
    redo() { editorRef.current?.action((ctx) => { const view = ctx.get(editorViewCtx); redo(view.state, view.dispatch); view.focus(); }); },
  }), []);

  useEffect(() => {
    if (!mountRef.current) return;
    let cancelled = false;
    let created = false;
    let disposed = false;
    const mount = document.createElement("div");
    mountRef.current.append(mount);
    const initial = propsRef.current;
    appliedValueRef.current = initial.value;
    const instance = Editor.make().config((ctx) => {
      ctx.set(rootCtx, mount);
      ctx.set(defaultValueCtx, normalizeLooseImageReferences(initial.value));
      ctx.update(editorViewOptionsCtx, (previous) => ({
        ...previous,
        attributes: { id: initial.id, role: "textbox", "aria-label": initial.label, "aria-multiline": "true", spellcheck: "false" },
        nodeViews: { ...previous.nodeViews, list_item: taskItemView },
        handlePaste(view, event) {
          const { $from } = view.state.selection;
          const text = event.clipboardData?.getData("text/markdown") || event.clipboardData?.getData("text/plain");
          if (!text?.includes("|") || !text.includes("\n")) return false;
          if ($from.parent.type.spec.code || $from.marks().some((mark) => mark.type.spec.code)) return false;
          let doc;
          try {
            doc = ctx.get(parserCtx)(normalizeLooseImageReferences(text));
          } catch {
            // Let ProseMirror handle unsupported clipboard content normally.
            return false;
          }
          if (!doc?.children.some((node) => node.type.name === "table")) return false;
          const transaction = closeHistory(view.state.tr).replaceSelection(new Slice(doc.content, 0, 0));
          view.dispatch(transaction.setMeta("paste", true).setMeta("uiEvent", "paste").scrollIntoView());
          return true;
        },
        dispatchTransaction(this: EditorView, transaction: Transaction) {
          const previousDoc = this.state.doc;
          const backgroundParagraph = transaction.getMeta(backgroundParagraphMeta) === true;
          const next = this.state.applyTransaction(transaction);
          this.updateState(next.state);
          if (rememberedSelection.current && transaction.docChanged) rememberedSelection.current = rememberedSelection.current.map(transaction.mapping);
          if (!created || cancelled || backgroundParagraph || previousDoc.eq(next.state.doc)) return;
          const markdown = ctx.get(serializerCtx)(next.state.doc);
          if (markdown === serializedValueRef.current) return;
          serializedValueRef.current = markdown;
          appliedValueRef.current = markdown;
          propsRef.current.onChange(markdown);
        },
        handleDOMEvents: {
          paste: (_view, event) => {
            const images = Array.from(event.clipboardData?.files ?? []).filter((file) => file.type.startsWith("image/"));
            if (!images.length || !propsRef.current.onImagePaste) return false;
            event.preventDefault(); propsRef.current.onImagePaste(images); return true;
          },
          drop: (_view, event) => {
            const images = Array.from(event.dataTransfer?.files ?? []).filter((file) => file.type.startsWith("image/"));
            if (!images.length || !propsRef.current.onImagePaste) return false;
            event.preventDefault(); propsRef.current.onImagePaste(images); return true;
          },
          dragover: (_view, event) => {
            if (!propsRef.current.onImagePaste || !Array.from(event.dataTransfer?.items ?? []).some((item) => item.kind === "file" && item.type.startsWith("image/"))) return false;
            event.preventDefault(); return true;
          },
          click: (view, event) => {
            if (!(event.target instanceof Element)) return false;
            if (event.target.closest("a")) { event.preventDefault(); return true; }
            const lastElement = view.dom.lastElementChild;
            if (!(lastElement instanceof HTMLElement) || view.state.doc.lastChild?.type.name !== "blockquote") return false;
            // A final quote can occupy the remaining editor height in WebKit. In that case the
            // blank area belongs to the blockquote rather than the ProseMirror root, so checking
            // only `event.target === view.dom` leaves the caret trapped inside the quote.
            if (event.target !== view.dom && event.target !== lastElement) return false;
            const quoteContentBottom = lastElement.lastElementChild?.getBoundingClientRect().bottom
              ?? lastElement.getBoundingClientRect().bottom;
            if (event.clientY <= quoteContentBottom) return false;
            const paragraph = view.state.schema.nodes.paragraph;
            if (!paragraph) return false;
            event.preventDefault();
            const position = view.state.doc.content.size;
            const transaction = view.state.tr.insert(position, paragraph.create());
            transaction.setSelection(TextSelection.create(transaction.doc, position + 1));
            transaction.setMeta("addToHistory", false);
            transaction.setMeta(backgroundParagraphMeta, true);
            view.dispatch(transaction);
            view.focus();
            return true;
          },
          blur: () => { releaseNextTab.current = false; return false; },
          keydown: (view, event) => {
            if (event.isComposing || event.keyCode === 229 || view.composing) return false;
            if (event.key === "Escape" && !event.ctrlKey && !event.metaKey && !event.altKey) { releaseNextTab.current = true; return false; }
            if (!["Shift", "Control", "Meta", "Alt"].includes(event.key)) {
              if (event.key === "Tab" && !event.ctrlKey && !event.metaKey && !event.altKey) {
                // Returning true bypasses ProseMirror keymaps without preventing
                // the browser's focus navigation after Escape.
                if (releaseNextTab.current) { releaseNextTab.current = false; return true; }
                if (indentRichParagraphs(view, event.shiftKey ? "outdent" : "indent")) { event.preventDefault(); return true; }
              } else releaseNextTab.current = false;
            }
            if (event.key.toLowerCase() !== "k" || (!event.metaKey && !event.ctrlKey) || !propsRef.current.onLinkShortcut) return false;
            event.preventDefault(); propsRef.current.onLinkShortcut(); return true;
          },
          compositionend: () => {
            queueMicrotask(() => {
              if (!cancelled && pendingValueRef.current != null) syncValue(instance, pendingValueRef.current);
            });
            return false;
          },
        },
      }));
    }).use(proseMarks.flat()).use(richCommonmark).use(gfm).use(proseRemark).use(safeImageSchema).use(metadataCodeSchema).use(history);

    const dispose = async () => {
      if (disposed) return;
      disposed = true;
      try { await instance.destroy(); } finally { mount.remove(); }
    };
    void instance.create().then(async () => {
      if (cancelled) { await dispose(); return; }
      created = true;
      editorRef.current = instance;
      serializedValueRef.current = instance.action((ctx) => ctx.get(serializerCtx)(ctx.get(editorViewCtx).state.doc));
      syncValue(instance, propsRef.current.value);
      setReady(true);
    }).catch(() => {
      mount.remove();
      if (!cancelled) setError("可视化编辑器暂时无法加载，请切换到源码模式继续编辑。");
    });
    return () => {
      cancelled = true;
      if (editorRef.current === instance) editorRef.current = null;
      if (created) void dispose().catch(() => {});
    };
  }, []);

  useLayoutEffect(() => {
    const editor = editorRef.current;
    if (!editor) return;
    try { syncValue(editor, props.value); }
    catch { setError("当前内容暂时无法切换为可视化格式，请在源码模式中继续编辑。"); }
  }, [props.value]);

  return <div className={styles.host} style={{ "--rich-font-size": `${props.fontSize}px` } as CSSProperties}>
    <div ref={mountRef} data-rich-mount="" />
    {!ready && !error ? <p className={styles.loading} role="status">正在准备可视化编辑器…</p> : null}
    {error ? <p className={styles.error} role="alert">{error}</p> : null}
  </div>;
});
