import { ArrowDownRight, ArrowUpRight, Braces, Cpu, FolderCode, Inbox, PanelsTopLeft } from "lucide-react";
import { useEffect, useState } from "react";
import { Link, useLocation, useParams } from "react-router-dom";

import { apiFetch } from "../../lib/api";
import { ProseText } from "../../components/ProseText";
import type { ProseStyles } from "../../lib/prose";
import { JournalHomeSection } from "../journal/JournalHomeSection";
import { DiaryHomeSection } from "../diary/DiaryHomeSection";
import { usePublicPageMeta } from "./head";
import { homeSEO, readHomeBootstrap } from "./homeSEO";
import { type Locale, coerceLocale, publicLocaleCopy, withLocale, withLocaleQuery } from "./locale";
import { ProfileAvatar } from "./ProfileAvatar";
import { PublicLayout } from "./PublicLayout";
import { SocialLinkCard, type PublicSocialLink } from "./SocialLinkCard";
import styles from "./Public.module.css";

type Summary = {
  text_styles?: ProseStyles;
  id: number;
  title: string;
  slug?: string;
  summary?: string;
};

type Term = {
  name: string;
  slug?: string;
};

type Experience = {
  text_styles?: ProseStyles;
  id: number;
  period: string;
  title: string;
  organization: string;
  description: string;
  techs?: Term[];
};

type HomePayload = {
  requested_locale?: string;
  resolved_locale?: string;
  fallback_from?: string;
  experiences: Experience[];
  writing: Summary[];
  projects: Summary[];
};

type ProfilePreviewPayload = {
  text_styles?: ProseStyles;
  avatar_media_id?: number | null;
  og_image_media_id?: number | null;
  seo_title?: string;
  seo_description?: string;
  available_locales?: string[];
  requested_locale?: string;
  resolved_locale?: string;
  fallback_from?: string;
  name: string;
  headline: string;
  summary: string;
  bio: string;
  email: string;
  social_links: PublicSocialLink[];
};

const emptyHomePayload: HomePayload = {
  experiences: [],
  projects: [],
  writing: [],
};

const emptyProfilePayload: ProfilePreviewPayload = {
  avatar_media_id: null,
  bio: "",
  email: "",
  headline: "",
  name: "",
  social_links: [],
  summary: "",
};

export function HomePage() {
  const { locale: localeParam } = useParams();
  const location = useLocation();
  const locale = coerceLocale(localeParam);
  const [home, setHome] = useState<HomePayload>(() => readHomeBootstrap<{ home: HomePayload }>(locale)?.home ?? emptyHomePayload);
  const [profile, setProfile] = useState<ProfilePreviewPayload>(() => readHomeBootstrap<{ profile: ProfilePreviewPayload }>(locale)?.profile ?? emptyProfilePayload);
  const seo = homeSEO(profile, locale);
  const copy = publicLocaleCopy(locale);
  const design = designCopy(locale);
  const displayName = textOrFallback(profile.name, copy.portfolio);
  const displayHeadline = textOrFallback(profile.headline, copy.placeholderHeadline);
  const displaySummary = textOrFallback(profile.summary, profile.name ? seo.summary : copy.placeholderSummary);

  useEffect(() => {
    let active = true;

    Promise.allSettled([
      apiFetch<HomePayload>(withLocaleQuery("/api/site/home", locale)),
      apiFetch<ProfilePreviewPayload>(withLocaleQuery("/api/site/profile", locale)),
    ]).then(([homeResult, profileResult]) => {
      if (!active) {
        return;
      }
      if (homeResult.status === "fulfilled") setHome(homeResult.value);
      if (profileResult.status === "fulfilled") setProfile(profileResult.value);
    });

    return () => {
      active = false;
    };
  }, [locale]);

  usePublicPageMeta({
    ...seo,
    canonicalPath: profile.resolved_locale ? seo.canonicalPath : location.pathname,
    description: profile.name ? seo.description : displaySummary,
    robots: home.fallback_from || profile.fallback_from ? "noindex, follow" : "",
  });

  const experiences = experienceEntries(home.experiences, locale);

  return (
    <PublicLayout>
      <section className={`${styles.hero} ${styles.homeHero}`} data-testid="public-hero">
        <div className={`${styles.heroCopy} ${styles.homeHeroCopy}`}>
          <p className={styles.sectionLabel}>{design.discipline}</p>
          <h1>{displayName}</h1>
          <p className={styles.heroHeadline}>{displayHeadline}</p>
          <div className={styles.heroIntro}>
            <p className={`${styles.lede} ${styles.heroSummary}${profile.summary?.trim() ? ` ${styles.proseText}` : ""}`} data-testid="home-profile-summary">
              <ProseText value={displaySummary} textStyles={profile.summary?.trim() ? profile.text_styles?.summary : undefined} />
            </p>
            <Link className={styles.heroIntroLink} to={withLocale(locale, "/bio")}>
              {copy.aboutMore}
              <ArrowUpRight aria-hidden="true" size={15} />
            </Link>
          </div>
          <div className={styles.actions}>
            <Link className={styles.button} to={withLocale(locale, "/projects")}>
              {design.viewProjects}
              <ArrowUpRight aria-hidden="true" size={17} />
            </Link>
            <Link className={styles.secondaryButton} to={withLocale(locale, "/contact")}>
              {design.startContact}
            </Link>
          </div>
          {profile.social_links.length ? (
            <div aria-label={design.socialLinks} className={styles.socialStrip}>
              {profile.social_links.map((link) => (
                <SocialLinkCard key={link.id} link={link} />
              ))}
            </div>
          ) : null}
        </div>

        <SystemAtlas
          locale={locale}
          mediaID={profile.avatar_media_id}
          name={displayName}
        />

        <a aria-label={copy.experience} className={styles.heroScroll} href="#experience">
          <span>{copy.experience}</span>
          <ArrowDownRight aria-hidden="true" size={17} />
        </a>
      </section>

      <section className={styles.section} id="experience">
        <SectionHeader index={design.experienceIndex} intro={design.experienceIntro} title={design.experienceTitle} />
        <ol className={styles.timeline}>
          {experiences.map((item, index) => (
            <li className={styles.timelineItem} key={`${item.period}-${item.title}-${index}`}>
              <span className={styles.editorialIndex}>{String(index + 1).padStart(2, "0")}</span>
              <time className={styles.timelineMeta}>{item.period}</time>
              <div className={styles.timelineBody}>
                <h3>{item.title}</h3>
                <p className={styles.muted}>{item.organization}</p>
                {item.techs?.length ? (
                  <div aria-label="技术栈" className={`${styles.chipRow} ${styles.timelineTags}`}>
                    {item.techs.map((tech) => (
                      <span className={styles.chip} key={tech.slug ?? tech.name}>
                        {tech.name}
                      </span>
                    ))}
                  </div>
                ) : null}
              </div>
              <p className={`${styles.bodyText}${item.id > 0 ? ` ${styles.proseText}` : ""}`}><ProseText value={item.description} textStyles={item.text_styles?.description} /></p>
            </li>
          ))}
        </ol>
      </section>

      <section className={`${styles.section} ${styles.sectionMuted}`} data-testid="public-section-writing">
        <SectionHeader index={design.writingIndex} intro={design.writingIntro} title={design.writingTitle} />
        {home.writing.length ? (
          <div className={styles.editorialList}>
            {home.writing.slice(0, 3).map((item, index) => (
              <Link
                className={styles.editorialItem}
                key={item.id}
                to={`${withLocale(locale, "/writing")}/${item.slug ?? item.id}`}
              >
                <span className={styles.editorialIndex}>{String(index + 1).padStart(2, "0")}</span>
                <div className={styles.editorialCopy}>
                  <p className={styles.previewKicker}>{copy.writing}</p>
                  <h3>{item.title}</h3>
                  {item.summary ? <p className={`${styles.muted} ${styles.proseText}`}><ProseText value={item.summary} textStyles={item.text_styles?.excerpt} /></p> : null}
                </div>
                <ArrowUpRight aria-hidden="true" size={19} />
              </Link>
            ))}
          </div>
        ) : (
          <EmptyCollection description={copy.emptyCollectionDescription} title={copy.emptyCollectionTitle} />
        )}
        <div className={styles.sectionAction}>
          <Link className={styles.textButton} to={withLocale(locale, "/writing")}>
            {copy.viewAllWriting}
            <ArrowUpRight aria-hidden="true" size={16} />
          </Link>
        </div>
      </section>

      <section className={styles.section} data-testid="public-section-projects">
        <SectionHeader index={design.projectsIndex} intro={design.projectsIntro} title={design.projectsTitle} />
        {home.projects.length ? (
          <div className={styles.projectGrid}>
            {home.projects.slice(0, 3).map((item, index) => (
              <Link
                className={`${styles.projectCard} ${index === 0 ? styles.projectCardFeatured : ""}`}
                key={item.id}
                to={`${withLocale(locale, "/projects")}/${item.slug ?? item.id}`}
              >
                <div aria-hidden="true" className={styles.projectVisual}>
                  <span><FolderCode size={28} /></span>
                  <i />
                  <i />
                  <i />
                </div>
                <div className={styles.projectCardCopy}>
                  <p className={styles.previewKicker}>{index === 0 ? design.featured : copy.projects}</p>
                  <h3>{item.title}</h3>
                  {item.summary ? <p className={`${styles.muted} ${styles.proseText}`}><ProseText value={item.summary} textStyles={item.text_styles?.summary} /></p> : null}
                  <span className={styles.textButton}>{design.readMore}<ArrowUpRight aria-hidden="true" size={16} /></span>
                </div>
              </Link>
            ))}
          </div>
        ) : (
          <EmptyCollection description={copy.emptyCollectionDescription} title={copy.emptyCollectionTitle} />
        )}
        <div className={styles.sectionAction}>
          <Link className={styles.textButton} to={withLocale(locale, "/projects")}>
            {copy.viewAllProjects}
            <ArrowUpRight aria-hidden="true" size={16} />
          </Link>
        </div>
      </section>

      <JournalHomeSection locale={locale} />
      <DiaryHomeSection locale={locale} />

      <section className={styles.contactBand}>
        <p className={styles.sectionIndex}>{copy.contact}</p>
        <h2>{design.contactTitle}</h2>
        <div>
          <p>{design.contactIntro}</p>
          <Link className={styles.lightButton} to={withLocale(locale, "/contact")}>
            {design.startContact}
            <ArrowUpRight aria-hidden="true" size={17} />
          </Link>
        </div>
      </section>
    </PublicLayout>
  );
}

function SystemAtlas({ locale, mediaID, name }: { locale: Locale; mediaID?: number | null; name: string }) {
  const copy = publicLocaleCopy(locale);
  const design = designCopy(locale);
  return (
    <aside aria-labelledby="focus-heading" className={styles.heroPanel}>
      <div className={styles.atlasMap}>
        <div className={styles.atlasPortrait}>
          <ProfileAvatar mediaID={mediaID} name={name} />
          <span>{name}</span>
        </div>
        <div aria-hidden="true" className={styles.atlasSchematic}>
          <span className={styles.atlasNode}><Cpu size={21} /></span>
          <span className={styles.atlasNode}><PanelsTopLeft size={21} /></span>
          <span className={styles.atlasNode}><Braces size={21} /></span>
          <i />
          <i />
        </div>
      </div>
      <div className={styles.atlasContent}>
        <header className={styles.atlasHeader}>
          <h2 id="focus-heading">{design.focusTitle}</h2>
          <span className={styles.liveStatus}><i aria-hidden="true" />{design.iterating}</span>
        </header>
        <ol className={styles.focusList}>
          {design.focusItems.map((item, index) => (
            <li key={item[0]}>
              <span>{String(index + 1).padStart(2, "0")}</span>
              <strong>{item[0]}</strong>
              <small>{item[1]}</small>
            </li>
          ))}
        </ol>
        <p className={styles.srOnly}>{copy.nowDescription}</p>
      </div>
    </aside>
  );
}

function SectionHeader({ index, intro, title }: { index: string; intro: string; title: string }) {
  return (
    <header className={styles.sectionHeader}>
      <div>
        <p className={styles.sectionIndex}>{index}</p>
        <h2>{title}</h2>
      </div>
      <p>{intro}</p>
    </header>
  );
}

function EmptyCollection({ description, title }: { description: string; title: string }) {
  return (
    <div className={styles.emptyState} role="status">
      <span aria-hidden="true"><Inbox size={24} /></span>
      <div><h3>{title}</h3><p>{description}</p></div>
    </div>
  );
}

function experienceEntries(items: Experience[], locale: Locale): Experience[] {
  if (items.length > 0) {
    return items;
  }
  if (locale === "en") {
    return [
      { id: -1, period: "Current", title: "AI products and tools", organization: "Ongoing practice", description: "Structuring real workflows so product decisions and system behavior remain clear." },
      { id: -2, period: "Recent", title: "Design systems and frontend", organization: "Product delivery", description: "Connecting visual language, component behavior, and engineering constraints." },
      { id: -3, period: "Archive", title: "Long-running projects", organization: "Continuously updated", description: "Published experience will appear here in a concise, scannable sequence." },
    ];
  }
  if (locale === "ja") {
    return [
      { id: -1, period: "現在", title: "AI プロダクトとツール", organization: "継続的な実践", description: "実際のワークフローを整理し、判断とシステムの挙動を明快にします。" },
      { id: -2, period: "最近", title: "デザインシステムとフロントエンド", organization: "プロダクト開発", description: "視覚言語、コンポーネント、実装制約をひとつの仕組みにまとめます。" },
      { id: -3, period: "アーカイブ", title: "長期プロジェクト", organization: "継続的に更新", description: "公開された経歴は、読みやすい時系列としてここに表示されます。" },
    ];
  }
  return [
    { id: -1, period: "当前", title: "AI 产品与工具", organization: "持续实践", description: "围绕真实工作流整理需求，让产品判断和系统行为保持清楚。" },
    { id: -2, period: "近期", title: "设计系统与前端工程", organization: "产品交付", description: "把视觉语言、组件行为和工程约束连成可复用的系统。" },
    { id: -3, period: "归档", title: "长期项目与实验", organization: "持续更新", description: "已发布的经历会在这里形成简洁、连续、可扫描的时间线。" },
  ];
}

function designCopy(locale: Locale) {
  if (locale === "en") {
    return {
      contactIntro: "Share the context and the outcome you need. We can start from the problem itself.",
      contactTitle: "Want to talk about products, systems, or tools?",
      discipline: "Engineering · Product design · Design systems",
      experienceIndex: "Experience",
      experienceIntro: "A concise timeline of focus, responsibilities, and accumulated practice.",
      experienceTitle: "Work trajectory",
      featured: "Featured work",
      focusItems: [["AI products", "Real workflows"], ["Design systems", "Consistency at scale"], ["Developer tools", "Speed and reliability"]] as const,
      focusTitle: "Current focus",
      iterating: "In progress",
      projectsIndex: "Projects",
      projectsIntro: "A selection of products, tools, and the thinking behind them.",
      projectsTitle: "Selected work",
      readMore: "Read more",
      socialLinks: "Social links",
      startContact: "Get in touch",
      viewProjects: "View projects",
      writingIndex: "Writing",
      writingIntro: "Notes on products, systems, and reusable engineering decisions.",
      writingTitle: "Thinking index",
    };
  }
  if (locale === "ja") {
    return {
      contactIntro: "背景と目的を共有してください。問題そのものから一緒に考えます。",
      contactTitle: "プロダクト、システム、ツールについて話しませんか？",
      discipline: "開発 · プロダクトデザイン · デザインシステム",
      experienceIndex: "経歴",
      experienceIntro: "関心、役割、積み重ねを時系列で簡潔に整理します。",
      experienceTitle: "仕事の軌跡",
      featured: "注目プロジェクト",
      focusItems: [["AI プロダクト", "実際のワークフロー"], ["デザインシステム", "一貫性と拡張性"], ["開発者ツール", "効率と信頼性"]] as const,
      focusTitle: "現在の関心",
      iterating: "継続中",
      projectsIndex: "プロジェクト",
      projectsIntro: "プロダクトやツールと、その設計で考えたことを紹介します。",
      projectsTitle: "選んだ仕事",
      readMore: "続きを読む",
      socialLinks: "ソーシャルリンク",
      startContact: "連絡する",
      viewProjects: "プロジェクトを見る",
      writingIndex: "文章",
      writingIntro: "プロダクト、システム、実装判断を再利用できる形で記録します。",
      writingTitle: "思考の索引",
    };
  }
  return {
    contactIntro: "留下你的背景与目标，我们会从问题本身开始讨论。",
    contactTitle: "想聊聊产品、系统或工具？",
    discipline: "研发 · 产品设计 · 设计系统",
    experienceIndex: "经历",
    experienceIntro: "按时间顺序梳理关注方向、职责和持续积累。",
    experienceTitle: "工作轨迹",
    featured: "重点项目",
    focusItems: [["AI 产品", "真实工作流"], ["设计系统", "一致与可扩展"], ["开发者工具", "效率与可靠性"]] as const,
    focusTitle: "当前关注",
    iterating: "持续迭代",
    projectsIndex: "项目",
    projectsIntro: "一些持续打磨的产品与工具，以及它们背后的设计思考。",
    projectsTitle: "精选工作",
    readMore: "继续阅读",
    socialLinks: "社交链接",
    startContact: "发起联系",
    viewProjects: "查看项目",
    writingIndex: "写作",
    writingIntro: "围绕产品、系统和工程实践记录可复用的判断。",
    writingTitle: "思考索引",
  };
}

function textOrFallback(value: string | undefined, fallback: string) {
  return value?.trim() ? value : fallback;
}
