import type { JournalNotebook, JournalNotebookInput, JournalPublicNotebook } from "../journal/types";
import type { ProseStyles } from "../../lib/prose";

export type DiaryNotebook = JournalNotebook;
export type DiaryNotebookInput = JournalNotebookInput;
export type DiaryPublicNotebook = JournalPublicNotebook;
export type DiaryAttachment = { asset_id: number; kind: "image" | "audio" | "video"; file_name: string };
export type DiaryEntry = {
  id: number;
  notebook_id: number;
  title: string;
  entry_date: string;
  body: string;
  text_styles?: ProseStyles;
  attachments: DiaryAttachment[];
  version: number;
  created_at: string;
  updated_at: string;
};
export type DiaryInput = Pick<DiaryEntry, "title" | "entry_date" | "body" | "text_styles" | "attachments"> & { version?: number };
export type DiaryFilters = { q?: string; from?: string; to?: string; limit?: number; offset?: number };
export type DiaryList = { items: DiaryEntry[]; total: number };
export type DiaryAsset = { id: number; notebook_id: number; mime_type: string; file_name: string; size_bytes: number; width: number; height: number };
export type DiarySession = { unlocked: boolean; expires_at?: string };
