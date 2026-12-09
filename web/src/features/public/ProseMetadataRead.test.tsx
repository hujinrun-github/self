import { cleanup, screen } from "@testing-library/react";
import { createMemoryRouter, RouterProvider } from "react-router-dom";
import { afterEach, expect, it, vi } from "vitest";
import { renderWithApp } from "../../test/render";
import type { ProseStyles } from "../../lib/prose";
import { HomePage } from "./HomePage";
import { BioPage, ContactPage } from "./ProfilePages";
import { PublicListPage } from "./PublicListPage";
import { DetailPage } from "./detail";
import { WritingDetailPage } from "./WritingDetailPage";
import { ContentListPage } from "../admin/ContentListPage";

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
const formatted = (key: string, value: string): ProseStyles => ({ [key]: [{ from: 0, to: value.length, bold: true, color: "blue", highlight: "yellow" }] });
const response = (payload: object) => new Response(JSON.stringify(payload), { headers: { "Content-Type": "application/json" } });
const locale = { requested_locale: "ja", resolved_locale: "ja" };
async function expectStyled(value: string, count = 1) {
  const spans = await screen.findAllByText(value, { selector: "span", normalizer: (text) => text });
  expect(spans).toHaveLength(count);
  for (const span of spans) expect(span).toHaveStyle({ fontWeight: "700", color: "#306ca6", backgroundColor: "#fff0a6" });
}

it("renders profile, experience, writing and project metadata through the home aggregation", async () => {
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => String(input).includes("/api/site/profile")
    ? response({ ...locale, name: "Ada", headline: "工程师", summary: "个人摘要", text_styles: formatted("summary", "个人摘要"), bio: "", email: "", social_links: [] })
    : response({ ...locale, experiences: [{ id: 1, title: "经历", organization: "", period: "2026", description: "经历说明", text_styles: formatted("description", "经历说明") }], writing: [{ id: 1, title: "文章", slug: "writing", summary: "文章摘要", text_styles: formatted("excerpt", "文章摘要") }], projects: [{ id: 1, title: "项目", slug: "project", summary: "项目摘要", text_styles: formatted("summary", "项目摘要") }] })));
  const router = createMemoryRouter([{ path: "/:locale", element: <HomePage /> }], { initialEntries: ["/ja"] });
  renderWithApp(<RouterProvider router={router} />);
  for (const value of ["个人摘要", "经历说明", "文章摘要", "项目摘要"]) await expectStyled(value);
});

it.each(["bio", "contact"])("renders translated profile summary metadata on %s", async (page) => {
  vi.stubGlobal("fetch", vi.fn(async () => response({ ...locale, name: "Ada", headline: "", summary: "个人摘要", text_styles: formatted("summary", "个人摘要"), bio: "介绍", email: "", social_links: [] })));
  const router = createMemoryRouter([{ path: "/:locale/:page", element: page === "bio" ? <BioPage /> : <ContactPage /> }], { initialEntries: [`/ja/${page}`] });
  renderWithApp(<RouterProvider router={router} />);
  await expectStyled("个人摘要");
});

it.each(["projects", "writing"] as const)("renders %s collection card and preview styles", async (resource) => {
  const key = resource === "writing" ? "excerpt" : "summary";
  vi.stubGlobal("fetch", vi.fn(async () => response({ ...locale, items: [{ id: 1, title: "内容", slug: "example", [key]: "公开摘要", text_styles: formatted(key, "公开摘要") }] })));
  const router = createMemoryRouter([{ path: "/:locale/:resource", element: <PublicListPage resource={resource} /> }], { initialEntries: [`/ja/${resource}`] });
  renderWithApp(<RouterProvider router={router} />);
  await expectStyled("公开摘要", 2);
});

it.each(["projects", "talks", "writing"])("renders %s detail summary styles", async (resource) => {
  const key = resource === "writing" ? "excerpt" : "summary";
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
    const path = new URL(String(input), "http://localhost").pathname;
    if (path.endsWith("/engagement")) return response({ like_count: 0, liked: false, comments: [], view_count: 0, visitor_count: 0, comment_count: 0 });
    return response({ ...locale, item: { id: 1, title: "内容", slug: "example", [key]: "公开摘要", text_styles: formatted(key, "公开摘要"), content_md: "正文" }, items: [] });
  }));
  const router = createMemoryRouter([{ path: "/:locale/:resource/:slug", element: resource === "writing" ? <WritingDetailPage /> : <DetailPage endpoint={`/api/site/${resource}/example?locale=ja`} /> }], { initialEntries: [`/ja/${resource}/example`] });
  renderWithApp(<RouterProvider router={router} />);
  await expectStyled("公开摘要");
});

it.each(["projects", "talks", "writing", "experience"])("renders %s admin list metadata", async (resource) => {
  const key = resource === "writing" ? "excerpt" : resource === "experience" ? "description" : "summary";
  vi.stubGlobal("fetch", vi.fn(async () => response([{ id: 1, title: "内容", status: "draft", [key]: "后台摘要", text_styles: formatted(key, "后台摘要") }])));
  const router = createMemoryRouter([{ path: "/admin/:resource", element: <ContentListPage resource={resource} /> }], { initialEntries: [`/admin/${resource}`] });
  renderWithApp(<RouterProvider router={router} />);
  await expectStyled("后台摘要");
});
