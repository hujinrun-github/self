import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { cleanup, screen } from "@testing-library/react";
import { createMemoryRouter, RouterProvider } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { renderWithApp } from "../../test/render";
import { DetailPage } from "./detail";
import { PublicListPage } from "./PublicListPage";
import { WritingDetailPage } from "./WritingDetailPage";
import styles from "./Public.module.css";
const css = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "Public.module.css"), "utf8");

let stylesheet: HTMLStyleElement;
beforeEach(() => {
  // Vitest stubs CSS modules. Apply the actual stylesheet with its test class
  // mapping so computed whitespace also sees more-specific component rules.
  stylesheet = document.createElement("style");
  stylesheet.textContent = css.replace(/\.([a-zA-Z_][\w-]*)/g, (match, name: string) => styles[name] ? `.${styles[name]}` : match);
  document.head.append(stylesheet);
});
afterEach(() => {
  cleanup();
  stylesheet.remove();
  vi.unstubAllGlobals();
});

const prose = "\u3000\u3000第一段摘要。\n\n\u3000\u3000第二段摘要。";

function stubProseResponse(resource: string, detail: boolean) {
  vi.stubGlobal("fetch", vi.fn((input: RequestInfo | URL) => {
    const url = new URL(typeof input === "string" ? input : input.toString(), "http://localhost");
    const item = { id: 1, slug: "example", title: "Example", summary: prose, excerpt: prose, content_md: "Markdown body", media: {} };
    let payload: object = { items: [], requested_locale: "zh", resolved_locale: "zh" };
    if (url.pathname === `/api/site/${resource}${detail ? "/example" : ""}`) {
      payload = { ...(detail ? { item } : { items: [item] }), requested_locale: "zh", resolved_locale: "zh" };
    } else if (url.pathname.endsWith("/engagement")) {
      payload = { comments: [], like_count: 0, comment_count: 0, view_count: 0, visitor_count: 0, liked: false, has_more: false, page: 1, limit: 10 };
    }
    return Promise.resolve(new Response(JSON.stringify(payload), { headers: { "Content-Type": "application/json" }, status: 200 }));
  }));
}

it.each(["projects", "writing"] as const)("preserves %s card and preview paragraph spacing without styling helper text", async (resource) => {
  stubProseResponse(resource, false);
  const router = createMemoryRouter([{ path: "/:locale/:resource", element: <PublicListPage resource={resource} /> }], { initialEntries: [`/zh/${resource}`] });
  const view = renderWithApp(<RouterProvider router={router} />);
  const paragraphs = await screen.findAllByText(prose, { selector: "p", normalizer: (text) => text });
  expect(paragraphs).toHaveLength(2);
  for (const paragraph of paragraphs) {
    expect(paragraph.textContent).toBe(prose);
    expect(getComputedStyle(paragraph).whiteSpace).toBe("pre-wrap");
  }
  const help = view.container.querySelector(`.${styles.heroNote} p`);
  expect(help).not.toHaveClass(styles.proseText);
});

it.each(["projects", "talks", "writing"])("preserves %s detail summary line breaks", async (resource) => {
  stubProseResponse(resource, true);
  const router = createMemoryRouter([{ path: "/:locale/:resource/:slug", element: resource === "writing" ? <WritingDetailPage /> : <DetailPage endpoint={`/api/site/${resource}/example`} /> }], { initialEntries: [`/zh/${resource}/example`] });
  renderWithApp(<RouterProvider router={router} />);
  const paragraph = await screen.findByText(prose, { selector: "p", normalizer: (text) => text });
  expect(paragraph.textContent).toBe(prose);
  expect(getComputedStyle(paragraph).whiteSpace).toBe("pre-wrap");
});

it("keeps stock collection placeholders outside prose formatting", async () => {
  vi.stubGlobal("fetch", vi.fn(() => Promise.resolve(new Response(JSON.stringify({ items: [], requested_locale: "zh", resolved_locale: "zh" }), { headers: { "Content-Type": "application/json" } }))));
  const router = createMemoryRouter([{ path: "/:locale/projects", element: <PublicListPage resource="projects" /> }], { initialEntries: ["/zh/projects"] });
  const view = renderWithApp(<RouterProvider router={router} />);
  await screen.findAllByText("新的案例正在整理");
  expect(view.container.querySelector(`.${styles.proseText}`)).toBeNull();
});
