export const FIRST_LINE_INDENT = "\u3000\u3000";
export type IndentDirection = "indent" | "outdent";
export type FirstLineIndentEdit = {
  from: number;
  to: number;
  insert: string;
  anchor: number;
  head: number;
};

// Store two full-width spaces in the document, so the formatting survives
// plain-text storage and display without changing unformatted older notes.
export function firstLineIndentEdit(
  value: string,
  selection: { from: number; to: number },
  direction: IndentDirection,
): FirstLineIndentEdit {
  const clamp = (position: number) => Number.isFinite(position)
    ? Math.max(0, Math.min(value.length, Math.trunc(position))) : 0;
  const from = Math.min(clamp(selection.from), clamp(selection.to));
  const to = Math.max(clamp(selection.from), clamp(selection.to));
  const lineFrom = value.slice(0, from).lastIndexOf("\n") + 1;
  const end = to > from && value[to - 1] === "\n" ? to - 1 : to;
  const newline = value.indexOf("\n", end);
  const lineTo = newline < 0 ? value.length : newline;
  const parts = value.slice(lineFrom, lineTo).split(/(\r?\n)/);
  const changes: { position: number; removed: number; added: number }[] = [];
  let position = lineFrom;
  const insert = parts.map((part, index) => {
    if (index % 2) { position += part.length; return part; }
    const start = position;
    position += part.length;
    const leading = part.match(/^\u3000*/)?.[0].length ?? 0;
    const empty = !part.trim();
    if (direction === "outdent") {
      if (!leading) return part;
      changes.push({ position: start, removed: leading, added: 0 });
      return part.slice(leading);
    }
    if (leading === 2 || (empty && (from !== to || parts.length > 1))) return part;
    changes.push({ position: start, removed: leading, added: 2 });
    return FIRST_LINE_INDENT + part.slice(leading);
  }).join("");
  const mapped = (original: number) => {
    let delta = 0;
    for (const change of changes) {
      if (original < change.position) break;
      if (original < change.position + change.removed) {
        return change.position + delta + change.added;
      }
      delta += change.added - change.removed;
    }
    return original + delta;
  };
  return { from: lineFrom, to: lineTo, insert, anchor: mapped(from), head: mapped(to) };
}
