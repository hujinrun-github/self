import type { Root } from "mdast";
import type { Handle } from "mdast-util-to-markdown";
import type { Processor } from "unified";
import { defaultSchema } from "rehype-sanitize";
import { PROSE_COLORS, PROSE_HIGHLIGHTS, proseColor, proseHighlight } from "./prose";

export type MarkdownProseKind = "underline" | "textColor" | "highlight";
type MarkdownNode = { type: string; value?: string; children?: MarkdownNode[]; tone?: string; data?: Record<string, unknown> };
type Opening = { kind: MarkdownProseKind; tag: "u" | "span" | "mark"; tone?: string };
const nodeTypes = { underline: "proseUnderline", textColor: "proseTextColor", highlight: "proseHighlight" } as const;
export const markdownProseNodeType = (kind: MarkdownProseKind) => nodeTypes[kind];

export function proseOpening(value: string): Opening | null {
  if (/^<u\s*>$/i.test(value)) return { kind: "underline", tag: "u" };
  const color = value.match(/^<span\s+data-text-color=(['"])([a-z]+)\1\s*>$/i);
  if (color && proseColor(color[2])) return { kind: "textColor", tag: "span", tone: color[2] };
  const highlight = value.match(/^<mark\s+data-highlight=(['"])([a-z]+)\1\s*>$/i);
  if (highlight && proseHighlight(highlight[2])) return { kind: "highlight", tag: "mark", tone: highlight[2] };
  return null;
}
export function proseTags(kind: MarkdownProseKind, tone?: string): [string, string] | null {
  if (kind === "underline") return ["<u>", "</u>"];
  if (kind === "textColor" && tone && proseColor(tone)) return [`<span data-text-color="${tone}">`, "</span>"];
  if (kind === "highlight" && tone && proseHighlight(tone)) return [`<mark data-highlight="${tone}">`, "</mark>"];
  return null;
}

/** Recognize only our exact inline tags. Raw HTML is never parsed or executed. */
function transform(parent: MarkdownNode) {
  if (!parent.children || parent.type === "code" || parent.type === "inlineCode") return;
  parent.children.forEach(transform);
  const output: MarkdownNode[] = [];
  const stack: Array<{ opening: Opening; original: MarkdownNode; children: MarkdownNode[] }> = [];
  const append = (node: MarkdownNode) => (stack.at(-1)?.children ?? output).push(node);
  for (const child of parent.children) {
    const opening = child.type === "html" && child.value ? proseOpening(child.value) : null;
    if (opening) { stack.push({ opening, original: child, children: [] }); continue; }
    const closing = child.type === "html" ? child.value?.match(/^<\/(u|span|mark)\s*>$/i)?.[1].toLowerCase() : null;
    const frame = stack.at(-1);
    if (closing && frame?.opening.tag === closing) {
      stack.pop();
      const { kind, tone, tag } = frame.opening;
      const properties = kind === "textColor" ? { dataTextColor: tone } : kind === "highlight" ? { dataHighlight: tone } : {};
      append({ type: nodeTypes[kind], tone, children: frame.children, data: { hName: tag, hProperties: properties } });
    } else append(child);
  }
  // Unmatched markup retains its literal source in the editor and stays skipped
  // by readers; never silently throw away text or style the rest of a document.
  while (stack.length) {
    const frame = stack.pop()!;
    for (const node of [frame.original, ...frame.children]) append(node);
  }
  parent.children = output;
}

export function remarkMarkdownProse(this: Processor) {
  const data = this.data() as { toMarkdownExtensions?: Array<{ handlers: Record<string, Handle> }> };
  const handlers: Record<string, Handle> = {};
  for (const kind of Object.keys(nodeTypes) as MarkdownProseKind[]) {
    handlers[nodeTypes[kind]] = (node, _parent, state, info) => {
      const styled = node as unknown as MarkdownNode;
      const tags = proseTags(kind, styled.tone);
      const content = state.containerPhrasing(node as Parameters<typeof state.containerPhrasing>[0], info);
      return tags ? tags[0] + content + tags[1] : content;
    };
  }
  (data.toMarkdownExtensions ??= []).push({ handlers });
  return (tree: Root) => transform(tree as unknown as MarkdownNode);
}

export const markdownProseSanitizeSchema = {
  ...defaultSchema,
  tagNames: [...new Set([...(defaultSchema.tagNames ?? []), "u", "span", "mark"])],
  attributes: {
    ...defaultSchema.attributes,
    span: [...(defaultSchema.attributes?.span ?? []), ["dataTextColor", ...PROSE_COLORS.map((item) => item.value)]],
    mark: [...(defaultSchema.attributes?.mark ?? []), ["dataHighlight", ...PROSE_HIGHLIGHTS.map((item) => item.value)]],
  },
};

export function markdownProseColor(properties: Record<string, unknown> | undefined) {
  const value = properties?.dataTextColor ?? properties?.["data-text-color"];
  return typeof value === "string" ? proseColor(value) : undefined;
}
export function markdownProseHighlight(properties: Record<string, unknown> | undefined) {
  const value = properties?.dataHighlight ?? properties?.["data-highlight"];
  return typeof value === "string" ? proseHighlight(value) : undefined;
}

/** Strip only recognized formatting tokens, leaving all other HTML inert. */
export function removeProseTags(value: string, protectedRanges: Array<[number, number]> = []) {
  const stack: Array<{ tag: string; from: number; to: number; recognized: boolean }> = [];
  const removed: Array<[number, number]> = [];
  for (const match of value.matchAll(/<[^>\r\n]*>/g)) {
    if (protectedRanges.some(([from, to]) => match.index < to && match.index + match[0].length > from)) continue;
    const opening = match[0].match(/^<(u|span|mark)(?:\s|>)/i);
    if (opening) { stack.push({ tag: opening[1].toLowerCase(), from: match.index, to: match.index + match[0].length, recognized: !!proseOpening(match[0]) }); continue; }
    const closing = match[0].match(/^<\/(u|span|mark)\s*>$/i);
    if (closing && stack.at(-1)?.tag === closing[1].toLowerCase()) {
      const frame = stack.pop()!;
      if (frame.recognized) removed.push([frame.from, frame.to], [match.index, match.index + match[0].length]);
    }
  }
  let result = value;
  for (const [from, to] of removed.sort((a, b) => b[0] - a[0])) result = result.slice(0, from) + result.slice(to);
  return result;
}
