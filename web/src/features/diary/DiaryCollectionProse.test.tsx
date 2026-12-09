import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { cleanup } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";

import { renderWithApp } from "../../test/render";
import { DiaryCollection } from "./DiaryCollection";
import type { DiaryEntry } from "./types";
import styles from "./Diary.module.css";
const css = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "Diary.module.css"), "utf8");

afterEach(cleanup);

it("preserves explicitly indented timeline paragraphs while keeping three-line truncation and legacy compact excerpts", () => {
  const sheet = document.createElement("style");
  sheet.textContent = css.replace(/\.([a-zA-Z_][\w-]*)/g, (match, name: string) => styles[name] ? `.${styles[name]}` : match);
  document.head.append(sheet);
  try {
    const entry: DiaryEntry = { id: 1, notebook_id: 1, title: "Indented", body: "\u3000\u3000首段。\n\n\u3000\u3000次段。", entry_date: "2026-12-09", attachments: [], version: 1, created_at: "2026-12-09T12:00:00Z", updated_at: "2026-12-09T12:00:00Z" };
    const view = renderWithApp(<DiaryCollection entries={[entry, { ...entry, id: 2, title: "Legacy", body: "第一段。\n第二段。" }]} assetURL={() => "/private"} onOpen={() => {}} />);
    const paragraphs = Array.from(view.container.querySelectorAll(`.${styles.excerpt}`));
    const indented = paragraphs.find((paragraph) => paragraph.textContent === entry.body)!;
    const legacy = paragraphs.find((paragraph) => paragraph.textContent !== entry.body)!;
    expect(getComputedStyle(indented).whiteSpace).toBe("pre-wrap");
    expect(getComputedStyle(legacy).whiteSpace).toBe("normal");
    for (const paragraph of paragraphs) {
      expect(getComputedStyle(paragraph).getPropertyValue("-webkit-line-clamp")).toBe("3");
      expect(getComputedStyle(paragraph).overflow).toBe("hidden");
    }
  } finally {
    sheet.remove();
  }
});
