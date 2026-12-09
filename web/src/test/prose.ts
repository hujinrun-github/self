import { EditorView as SourceView } from "@codemirror/view";
import { TextSelection } from "@milkdown/prose/state";
import { EditorView } from "@milkdown/prose/view";
import { act, fireEvent } from "@testing-library/react";

const views = new WeakMap<HTMLElement, EditorView>();

export function proseView(element: HTMLElement): EditorView {
  let view = views.get(element);
  if (!view) {
    const original = EditorView.prototype.someProp;
    EditorView.prototype.someProp = function (this: EditorView, ...args: unknown[]) {
      if (this.dom === element) views.set(element, this);
      return Reflect.apply(original, this, args);
    } as typeof original;
    try { fireEvent.keyDown(element, { key: "F24" }); }
    finally { EditorView.prototype.someProp = original; }
    view = views.get(element);
  }
  if (!view) throw new Error("Expected a mounted ProseMirror editor");
  return view;
}

export function editorText(element: HTMLElement): string {
  const source = SourceView.findFromDOM(element);
  if (source) return source.state.doc.toString();
  const view = proseView(element);
  return view.state.doc.textBetween(0, view.state.doc.content.size, "\n", "\n");
}

export function replaceEditorText(element: HTMLElement, text: string) {
  act(() => {
    const source = SourceView.findFromDOM(element);
    if (source) { source.dispatch({ changes: { from: 0, to: source.state.doc.length, insert: text } }); return; }
    const view = proseView(element), { schema } = view.state;
    const nodes = text.split("\n").map((line) => schema.nodes.paragraph.create(null, line ? schema.text(line) : null));
    view.dispatch(view.state.tr.replaceWith(0, view.state.doc.content.size, nodes));
  });
}

export function selectEditorText(element: HTMLElement, from = 0, to = editorText(element).length) {
  act(() => {
    const source = SourceView.findFromDOM(element);
    if (source) { source.dispatch({ selection: { anchor: from, head: to } }); source.focus(); return; }
    const view = proseView(element);
    const position = (offset: number) => {
      let result = view.state.doc.content.size - 1, cursor = 0, found = false;
      view.state.doc.descendants((node, pos) => {
        if (found || !node.isTextblock) return !found;
        if (offset <= cursor + node.textContent.length) { result = pos + 1 + Math.max(0, offset - cursor); found = true; }
        cursor += node.textContent.length + 1;
        return false;
      });
      return result;
    };
    view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, position(from), position(to))));
    view.focus();
  });
}
