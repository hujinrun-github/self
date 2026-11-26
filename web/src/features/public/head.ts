import { useEffect } from "react";

type AlternateLink = {
  href: string;
  hreflang: string;
};

type PublicPageMeta = {
  alternates?: AlternateLink[];
  canonicalPath: string;
  description?: string;
  robots?: string;
  title: string;
  image?: string;
  siteName?: string;
  language?: string;
  structuredData?: Record<string, unknown>;
};

export function usePublicPageMeta(meta: PublicPageMeta) {
  const alternates = meta.alternates;
  useEffect(() => {
    document.title = meta.title;
    syncLink("canonical", absoluteURL(meta.canonicalPath));
    syncMeta("description", meta.description ?? "");
    syncMeta("robots", meta.robots ?? "");
    const canonical = absoluteURL(meta.canonicalPath);
    const image = absoluteURL(meta.image ?? "");
    const language = meta.language || meta.canonicalPath.split("/")[1];
    document.documentElement.lang = ["zh", "en", "ja"].includes(language) ? language : "zh";
    syncMeta("og:title", meta.title, "property");
    syncMeta("og:description", meta.description ?? "", "property");
    syncMeta("og:url", canonical, "property");
    syncMeta("og:type", "website", "property");
    syncMeta("og:site_name", meta.siteName ?? "", "property");
    syncMeta("og:locale", ({ zh: "zh_CN", en: "en_US", ja: "ja_JP" } as Record<string, string>)[language] ?? "", "property");
    syncMeta("og:image", image, "property");
    syncMeta("twitter:card", image ? "summary_large_image" : "summary");
    syncMeta("twitter:title", meta.title);
    syncMeta("twitter:description", meta.description ?? "");
    syncMeta("twitter:image", image);
    syncAlternates(alternates ?? []);
    const existing = document.getElementById("public-structured-data");
    if (meta.structuredData) {
      const script = existing ?? document.createElement("script");
      script.id = "public-structured-data";
      script.setAttribute("type", "application/ld+json");
      script.textContent = JSON.stringify(meta.structuredData);
      if (!existing) document.head.appendChild(script);
    } else existing?.remove();
  }, [alternates, meta.canonicalPath, meta.description, meta.robots, meta.title, meta.image, meta.siteName, meta.language, meta.structuredData]);
}

function syncMeta(name: string, content: string, attribute = "name") {
  const selector = `meta[${attribute}="${name}"]`;
  const existing = document.head.querySelector(selector);
  if (!content) {
    existing?.remove();
    return;
  }
  const element = existing ?? document.createElement("meta");
  element.setAttribute(attribute, name);
  element.setAttribute("content", content);
  if (!existing) {
    document.head.appendChild(element);
  }
}

function syncLink(rel: string, href: string) {
  const selector = `link[rel="${rel}"]`;
  const existing = document.head.querySelector(selector);
  if (!href) {
    existing?.remove();
    return;
  }
  const element = existing ?? document.createElement("link");
  element.setAttribute("rel", rel);
  element.setAttribute("href", href);
  if (!existing) {
    document.head.appendChild(element);
  }
}

function syncAlternates(alternates: AlternateLink[]) {
  document.head.querySelectorAll('link[rel="alternate"][hreflang]').forEach((node) => node.remove());
  for (const alternate of alternates) {
    if (!alternate.hreflang || !alternate.href) {
      continue;
    }
    const element = document.createElement("link");
    element.setAttribute("rel", "alternate");
    element.setAttribute("hreflang", alternate.hreflang);
    element.setAttribute("href", absoluteURL(alternate.href));
    element.setAttribute("data-public-alternate", "true");
    document.head.appendChild(element);
  }
}

function absoluteURL(pathOrURL: string) {
  if (!pathOrURL) {
    return "";
  }
  return new URL(pathOrURL, window.location.origin).toString();
}
