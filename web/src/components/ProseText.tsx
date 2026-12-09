import { Fragment } from "react";
import type { CSSProperties } from "react";
import { proseColor, proseHighlight, proseSegments, type ProseFormat, type ProseSpan } from "../lib/prose";

function proseInlineStyle(format: ProseFormat): CSSProperties {
  return {
    fontWeight: format.bold ? 700 : undefined,
    fontStyle: format.italic ? "italic" : undefined,
    textDecoration: [format.underline ? "underline" : "", format.strike ? "line-through" : ""].filter(Boolean).join(" ") || undefined,
    fontFamily: format.code ? "ui-monospace, SFMono-Regular, Consolas, monospace" : undefined,
    color: proseColor(format.color),
    backgroundColor: proseHighlight(format.highlight),
  };
}
export function ProseText({ value, textStyles }: { value: string; textStyles?: readonly ProseSpan[] }) {
  return <>{proseSegments(value, textStyles).map(({ text, ...format }, index) => Object.keys(format).length
    ? <span key={index} style={proseInlineStyle(format)}>{text}</span>
    : <Fragment key={index}>{text}</Fragment>)}</>;
}
