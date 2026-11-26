import type { Locale } from "./locale";

type HomeProfile = {
  name: string;
  headline: string;
  summary: string;
  seo_title?: string;
  seo_description?: string;
  og_image_media_id?: number | null;
  avatar_media_id?: number | null;
  resolved_locale?: string;
  available_locales?: string[];
  fallback_from?: string;
  social_links: { url: string }[];
};

const copy = {
  zh: { portfolio: "作品集", summary: "查看项目案例、技术文章与工作经历。" },
  en: { portfolio: "Portfolio", summary: "Explore projects, technical writing, and work experience." },
  ja: { portfolio: "ポートフォリオ", summary: "プロジェクト、技術記事、これまでの仕事をご紹介します。" },
};

export function homeSEO(profile: HomeProfile, locale: Locale) {
  const resolved = (profile.resolved_locale || locale) as Locale;
  const text = copy[resolved] ?? copy.zh;
  const name = profile.name.trim() || text.portfolio;
  const headline = profile.headline.trim();
  const siteName = `${name} | ${text.portfolio}`;
  const title = profile.seo_title?.trim() || (headline ? `${name} | ${headline} · ${text.portfolio}` : siteName);
  const generatedSummary = resolved === "en"
    ? `${name}. ${headline ? `${headline}. ` : ""}${text.summary}`
    : `${name}${headline ? `，${headline}` : ""}。${text.summary}`;
  const summary = profile.summary.trim() || generatedSummary;
  const description = profile.seo_description?.trim() || summary;
  const canonicalPath = `/${resolved}`;
  const base = window.location.origin;
  const personID = `${base}/#person`;
  const graph: Record<string, unknown>[] = [
    { "@type": "WebSite", "@id": `${base}/#website`, url: `${base}/`, name: siteName },
    {
      "@type": profile.name.trim() ? "ProfilePage" : "WebPage",
      "@id": `${base}${canonicalPath}#webpage`,
      url: `${base}${canonicalPath}`,
      name: title,
      description,
      inLanguage: resolved,
      isPartOf: { "@id": `${base}/#website` },
      ...(profile.name.trim() ? { mainEntity: { "@id": personID } } : {}),
    },
  ];
  if (profile.name.trim()) {
    const sameAs = profile.social_links.map(link => link.url).filter(value => /^https?:\/\//i.test(value));
    graph.push({
      "@type": "Person", "@id": personID, name: profile.name,
      url: `${base}/${resolved}/bio`, description: profile.headline,
      ...(profile.avatar_media_id ? { image: `${base}/media/${profile.avatar_media_id}/avatar` } : {}),
      ...(sameAs.length ? { sameAs } : {}),
    });
  }
  const imageID = profile.og_image_media_id ?? profile.avatar_media_id;
  return {
    summary, title, description, canonicalPath, siteName, language: resolved,
    image: imageID ? `/media/${imageID}/card` : "",
    alternates: [
      ...(profile.available_locales ?? ["zh", "en", "ja"]).map(language => ({ href: `/${language}`, hreflang: language })),
      { href: "/zh", hreflang: "x-default" },
    ],
    structuredData: { "@context": "https://schema.org", "@graph": graph },
  };
}

export function readHomeBootstrap<T>(locale: Locale): T | null {
  try {
    const data = JSON.parse(document.getElementById("public-home-data")?.textContent || "null");
    return data?.locale === locale && data.home && data.profile ? data as T : null;
  } catch {
    return null;
  }
}
