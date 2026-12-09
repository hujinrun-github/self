import { Schema, type Mark, type Node as ProseNode } from "@milkdown/prose/model";
import { cleanProseSpans, PROSE_FLAGS, proseColor, proseHighlight, type ProseFormat, type ProseSpan } from "../lib/prose";

export const proseSchema = new Schema({
  nodes: {
    doc: { content: "paragraph+" },
    paragraph: { content: "inline*", group: "block", attrs: { separator: { default: "\n" } }, parseDOM: [{ tag: "p" }, { tag: "div" }], toDOM: () => ["p", 0] },
    hard_break: { inline: true, group: "inline", selectable: false, marks: "", parseDOM: [{ tag: "br" }], toDOM: () => ["br"] },
    text: { group: "inline" },
  },
  marks: {
    bold: { parseDOM: [{ tag: "strong" }, { tag: "b" }, { style: "font-weight", getAttrs: (value) => /^(bold|[6-9]00)$/.test(String(value)) ? null : false }], toDOM: () => ["strong", 0] },
    italic: { parseDOM: [{ tag: "em" }, { tag: "i" }], toDOM: () => ["em", 0] },
    underline: { parseDOM: [{ tag: "u" }], toDOM: () => ["u", 0] },
    strike: { parseDOM: [{ tag: "s" }, { tag: "del" }], toDOM: () => ["s", 0] },
    code: { parseDOM: [{ tag: "code" }], toDOM: () => ["code", 0] },
    color: {
      attrs: { value: { default: "" } },
      parseDOM: [{ tag: "span[data-text-color]", getAttrs: (node) => proseColor(node.getAttribute("data-text-color")) ? { value: node.getAttribute("data-text-color") } : false }],
      toDOM: (mark) => ["span", { "data-text-color": mark.attrs.value, style: `color:${proseColor(mark.attrs.value) ?? "inherit"}` }, 0],
    },
    highlight: {
      attrs: { value: { default: "yellow" } },
      parseDOM: [{ tag: "mark", getAttrs: (node) => proseHighlight(node.getAttribute("data-highlight") ?? "yellow") ? { value: node.getAttribute("data-highlight") ?? "yellow" } : false }],
      toDOM: (mark) => ["mark", { "data-highlight": mark.attrs.value, style: `background-color:${proseHighlight(mark.attrs.value) ?? "transparent"}` }, 0],
    },
  },
});

function marksFromStyle(style: ProseFormat): Mark[] {
  const marks = PROSE_FLAGS.filter((flag) => style[flag]).map((flag) => proseSchema.marks[flag].create());
  if (proseColor(style.color)) marks.push(proseSchema.marks.color.create({ value: style.color }));
  if (proseHighlight(style.highlight)) marks.push(proseSchema.marks.highlight.create({ value: style.highlight }));
  return marks;
}
export function proseDocument(value: string, textStyles?: readonly ProseSpan[]) {
  const spans = cleanProseSpans(value, textStyles);
  const pieces = value.split(/(\r\n|\n|\r)/);
  let offset = 0;
  const paragraphs: ProseNode[] = [];
  for (let index = 0; index < pieces.length; index += 2) {
    const text = pieces[index], end = offset + text.length;
    let cursor = offset;
    const nodes: ProseNode[] = [];
    for (const span of spans) {
      const start = Math.max(offset, span.from), stop = Math.min(end, span.to);
      if (start >= stop) continue;
      if (start > cursor) nodes.push(proseSchema.text(value.slice(cursor, start)));
      nodes.push(proseSchema.text(value.slice(start, stop), marksFromStyle(span)));
      cursor = stop;
    }
    if (cursor < end) nodes.push(proseSchema.text(value.slice(cursor, end)));
    const separator = pieces[index + 1] ?? "\n";
    paragraphs.push(proseSchema.nodes.paragraph.create({ separator }, nodes));
    offset = end + (pieces[index + 1]?.length ?? 0);
  }
  return proseSchema.nodes.doc.create(null, paragraphs);
}
export function serializeProse(doc: ProseNode): { value: string; textStyles: ProseSpan[] } {
  let value = "";
  const textStyles: ProseSpan[] = [];
  doc.forEach((paragraph, _offset, index) => {
    paragraph.forEach((node) => {
      if (node.type.name === "hard_break") { value += "\n"; return; }
      const text = node.text ?? "", from = value.length;
      value += text;
      const span: ProseSpan = { from, to: value.length };
      for (const mark of node.marks) {
        const flag = PROSE_FLAGS.find((key) => key === mark.type.name);
        if (flag) span[flag] = true;
        if (mark.type.name === "color" && proseColor(mark.attrs.value)) span.color = mark.attrs.value;
        if (mark.type.name === "highlight" && proseHighlight(mark.attrs.value)) span.highlight = mark.attrs.value;
      }
      if (Object.keys(span).length > 2 && span.to > span.from) textStyles.push(span);
    });
    if (index < doc.childCount - 1) value += paragraph.attrs.separator;
  });
  return { value, textStyles };
}
