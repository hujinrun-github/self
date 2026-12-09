import type { FormatAction } from "./markdownTools";
import type { MarkdownProseKind } from "../../../lib/markdownProse";

export type RichEditorHandle = {
  getSelectedText: () => string;
  format: (action: FormatAction) => void;
  rememberSelection: () => void;
  formatProse: (kind: MarkdownProseKind, tone?: string) => void;
  insertMarkdown: (markdown: string, replaceSelection?: boolean, block?: boolean) => void;
  focus: () => void;
  goToHeading: (index: number) => void;
  undo: () => void;
  redo: () => void;
};

export type RichEditorProps = {
  id: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
  onImagePaste?: (files: File[]) => void;
  onLinkShortcut?: () => void;
  fontSize: number;
};
