import type { Components } from "react-markdown";
import { markdownProseColor, markdownProseHighlight } from "../../lib/markdownProse";

export const markdownProseComponents: Components = {
  span({ node, children }) { const color = markdownProseColor(node?.properties); return <span data-prose-text-color={color ? "" : undefined} style={{ color }}>{children}</span>; },
  u({ children }) { return <u>{children}</u>; },
  mark({ node, children }) { return <mark style={{ backgroundColor: markdownProseHighlight(node?.properties), color: "inherit" }}>{children}</mark>; },
};
