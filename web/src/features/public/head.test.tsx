import { cleanup, renderHook } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";

import { usePublicPageMeta } from "./head";

afterEach(() => {
  cleanup();
  document.head.querySelectorAll("meta, link[rel=canonical], link[rel=alternate], #public-structured-data").forEach(node => node.remove());
});

it("replaces server metadata on navigation and removes homepage-only structured data", () => {
  document.head.innerHTML += '<link rel="alternate" hreflang="zh" href="http://localhost/zh"><script type="application/ld+json" id="public-structured-data">{}</script>';
  const { rerender } = renderHook(({ home }) => usePublicPageMeta(home ? {
    title: "Ada | Backend engineering", description: "Go systems",
    canonicalPath: "/zh", alternates: [{ href: "/zh", hreflang: "zh" }],
    image: "/media/7/card", siteName: "Ada Portfolio", language: "zh",
    structuredData: { "@context": "https://schema.org", "@type": "Person", name: "Ada" },
  } : {
    title: "Projects", description: "Selected work", canonicalPath: "/en/projects",
  }), { initialProps: { home: true } });

  expect(document.head.querySelectorAll('link[rel=alternate][hreflang=zh]')).toHaveLength(1);
  expect(document.querySelector('meta[property="og:title"]')).toHaveAttribute("content", "Ada | Backend engineering");
  expect(document.querySelector('meta[property="og:image"]')).toHaveAttribute("content", "http://localhost:3000/media/7/card");
  expect(document.documentElement.lang).toBe("zh");
  expect(JSON.parse(document.getElementById("public-structured-data")!.textContent!)).toHaveProperty("name", "Ada");

  rerender({ home: false });
  expect(document.title).toBe("Projects");
  expect(document.querySelector('meta[property="og:title"]')).toHaveAttribute("content", "Projects");
  expect(document.querySelector('meta[property="og:image"]')).toBeNull();
  expect(document.getElementById("public-structured-data")).toBeNull();
  expect(document.documentElement.lang).toBe("en");
});
