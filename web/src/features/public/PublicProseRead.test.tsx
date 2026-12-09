import { cleanup, screen } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { createMemoryRouter, RouterProvider } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { renderWithApp } from "../../test/render";
import { HomePage } from "./HomePage";
import { BioPage, ContactPage } from "./ProfilePages";
import styles from "./Public.module.css";

const testModuleURL = import.meta.url;
const publicCSS = readFileSync(new URL("./Public.module.css", testModuleURL), "utf8");

beforeEach(() => {
  // Vitest mocks CSS imports, including ?inline/?raw. Read the production
  // stylesheet and map its module classes so computed styles retain its cascade.
  const stylesheet = document.createElement("style");
  stylesheet.dataset.publicProse = "true";
  stylesheet.textContent = publicCSS.replace(/\.([a-zA-Z_][\w-]*)/g,
    (selector, name: string) => styles[name] ? `.${styles[name]}` : selector);
  document.head.append(stylesheet);
});

afterEach(() => {
  cleanup();
  document.querySelectorAll("style[data-public-prose]").forEach((stylesheet) => stylesheet.remove());
  vi.unstubAllGlobals();
});

it.each(["/zh", "/zh/bio", "/zh/contact"])(
  "preserves a saved summary's full-width indentation after reloading %s",
  async (path) => {
    const summary = "\u3000\u3000保留这一段的首行缩进。\n\u3000\u3000第二段也保留原始文本。";
    const experience = "\u3000\u3000经历第一行。\n\u3000\u3000经历第二行。";
    const writing = "\u3000\u3000文章摘要第一行。\n\u3000\u3000文章摘要第二行。";
    const project = "\u3000\u3000项目摘要第一行。\n\u3000\u3000项目摘要第二行。";
    let profileReads = 0;
    vi.stubGlobal("fetch", vi.fn((input: RequestInfo | URL) => {
      const rawURL = typeof input === "string" ? input : input.toString();
      const url = new URL(rawURL, "http://localhost");
      const locale = url.searchParams.get("locale") ?? "zh";
      let payload: object = { items: [] };
      if (url.pathname === "/api/site/profile") {
        profileReads++;
        payload = {
          name: "Ada",
          headline: "工程师",
          summary,
          bio: "详细介绍",
          email: "",
          social_links: [],
          requested_locale: locale,
          resolved_locale: locale,
        };
      } else if (url.pathname === "/api/site/home") {
        payload = {
          experiences: [{ id: 1, period: "2026", title: "真实经历", organization: "团队", description: experience }],
          projects: [{ id: 1, title: "真实项目", slug: "real-project", summary: project }],
          talks: [],
          writing: [{ id: 1, title: "真实文章", slug: "real-writing", summary: writing }],
          requested_locale: locale, resolved_locale: locale,
        };
      }
      return Promise.resolve(new Response(JSON.stringify(payload), {
        headers: { "Content-Type": "application/json" }, status: 200,
      }));
    }));

    const loadPage = () => {
      const router = createMemoryRouter([
        { path: "/:locale", element: <HomePage /> },
        { path: "/:locale/bio", element: <BioPage /> },
        { path: "/:locale/contact", element: <ContactPage /> },
      ], { initialEntries: [path] });
      return renderWithApp(<RouterProvider router={router} />);
    };
    const assertProse = async (text: string) => {
      const paragraph = await screen.findByText(text, {
        selector: "p",
        // Testing Library's default normalizer trims U+3000 and hides this bug.
        normalizer: (text) => text,
      });
      expect(paragraph.textContent).toBe(text);
      expect(paragraph).toHaveClass(styles.proseText);
      expect(getComputedStyle(paragraph).whiteSpace).toBe("pre-wrap");
      expect(getComputedStyle(paragraph).overflowWrap).toBe("anywhere");
      return paragraph;
    };
    const assertSummary = async () => {
      const paragraph = await assertProse(summary);
      if (path === "/zh") {
        expect(paragraph).toHaveClass(styles.heroSummary);
        expect(getComputedStyle(paragraph).getPropertyValue("-webkit-line-clamp")).toBe("4");
        for (const text of [experience, writing, project]) await assertProse(text);
      }
    };

    const firstPage = loadPage();
    await assertSummary();
    const initialReads = profileReads;
    firstPage.unmount();
    loadPage();
    await assertSummary();
    expect(profileReads).toBeGreaterThan(initialReads);
  },
);
