export const PROSE_COLORS = [
  { value: "red", label: "红色", color: "#b94040" },
  { value: "orange", label: "橙色", color: "#a85b18" },
  { value: "green", label: "绿色", color: "#2f7054" },
  { value: "blue", label: "蓝色", color: "#306ca6" },
  { value: "purple", label: "紫色", color: "#8052a2" },
  { value: "gray", label: "灰色", color: "#687078" },
] as const;
export const PROSE_HIGHLIGHTS = [
  { value: "yellow", label: "黄色", color: "#fff0a6" },
  { value: "green", label: "绿色", color: "#d5edcd" },
  { value: "blue", label: "蓝色", color: "#d5eaff" },
  { value: "pink", label: "粉色", color: "#f9dce7" },
] as const;
export type ProseColor = typeof PROSE_COLORS[number]["value"];
export type ProseHighlight = typeof PROSE_HIGHLIGHTS[number]["value"];
export type ProseSpan = {
  from: number; to: number;
  bold?: true; italic?: true; underline?: true; strike?: true; code?: true;
  color?: ProseColor; highlight?: ProseHighlight;
};
export type ProseStyles = Record<string, ProseSpan[]>;
export const proseColor = (value: unknown) => PROSE_COLORS.find((item) => item.value === value)?.color;
export const proseHighlight = (value: unknown) => PROSE_HIGHLIGHTS.find((item) => item.value === value)?.color;
export const PROSE_FLAGS = ["bold", "italic", "underline", "strike", "code"] as const;
export type ProseFormat = Omit<ProseSpan, "from" | "to">;

function boundary(text: string, position: number) {
  return !(position > 0 && position < text.length && /[\uD800-\uDBFF]/.test(text[position - 1]) && /[\uDC00-\uDFFF]/.test(text[position]));
}
export function cleanProseSpans(text: string, spans: readonly ProseSpan[] | undefined): ProseSpan[] {
  if (!Array.isArray(spans)) return [];
  let end = 0;
  return spans.slice(0, 2000).flatMap((span) => {
    if (!span || !Number.isInteger(span.from) || !Number.isInteger(span.to) || span.from < end || span.to <= span.from
      || span.to > text.length || !boundary(text, span.from) || !boundary(text, span.to)) return [];
    const result: ProseSpan = { from: span.from, to: span.to };
    for (const flag of PROSE_FLAGS) if (span[flag] === true) result[flag] = true;
    if (proseColor(span.color)) result.color = span.color;
    if (proseHighlight(span.highlight)) result.highlight = span.highlight;
    if (Object.keys(result).length === 2) return [];
    end = span.to;
    return [result];
  });
}
export function proseSegments(text: string, spans?: readonly ProseSpan[]): Array<ProseFormat & { text: string }> {
  const segments: Array<ProseFormat & { text: string }> = [];
  let from = 0;
  for (const span of cleanProseSpans(text, spans)) {
    if (span.from > from) segments.push({ text: text.slice(from, span.from) });
    const { from: start, to, ...format } = span;
    segments.push({ text: text.slice(start, to), ...format });
    from = to;
  }
  if (from < text.length) segments.push({ text: text.slice(from) });
  return segments;
}
