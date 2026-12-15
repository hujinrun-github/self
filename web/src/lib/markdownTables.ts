import { parser } from "@lezer/markdown";

function restoreInlineSyntax(text: string) {
  return text
    .replace(/\\`([^\n`]+)\\`/g, "`$1`")
    .replace(/\\<(https?)\\:(\/\/[^\s<>]+)>/g, "<$1:$2>");
}

// Older visual-editor pastes serialized each line as its own escaped paragraph.
// Only rejoin complete, rectangular tables, never examples inside code blocks.
export function restoreEscapedTables(markdown: string): string {
  if (!/^\\\|[ \t]*:?-+/m.test(markdown)) return markdown;

  const root = parser.parse(markdown).topNode;
  const blocks = [];
  for (let node = root.firstChild; node; node = node.nextSibling) {
    const text = markdown.slice(node.from, node.to).trimEnd();
    const paragraph = node.name === "Paragraph" && !text.includes("\n");
    const cells = paragraph && text.startsWith("\\|") && text.endsWith("|")
      ? text.slice(2, -1).split(/(?<!\\)\|/)
      : null;
    blocks.push({ from: node.from, to: node.to, paragraph, text, cells });
  }

  let result = "";
  let offset = 0;
  for (let i = 0; i + 2 < blocks.length; i++) {
    const columns = blocks[i].cells?.length;
    const divider = blocks[i + 1].cells;
    if (!columns || divider?.length !== columns || !divider.every((cell) => /^:?-+:?$/.test(cell.trim()))) continue;
    let end = i + 2;
    while (end < blocks.length && blocks[end].cells?.length === columns) end++;
    if (end === i + 2) continue;

    let before = markdown.slice(offset, blocks[i].from);
    // A pasted document can also have a literal title and code spans in its introduction.
    if (offset === 0 && /^\\#{1,6} /.test(before) && blocks.slice(0, i).every((block) => block.paragraph)) {
      before = restoreInlineSyntax(before.slice(1));
    }
    result += before + blocks.slice(i, end).map((block) => restoreInlineSyntax(block.text.slice(1))).join("\n");
    offset = blocks[end - 1].to;
    i = end - 1;
  }
  return result + markdown.slice(offset);
}
