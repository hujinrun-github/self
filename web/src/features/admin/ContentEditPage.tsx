import { ArrowLeft, CalendarDays, CheckCircle2, Save, Sparkles, X } from "lucide-react";
import { type ClipboardEvent, type FormEvent, type KeyboardEvent, useEffect, useMemo, useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";

import { ProseEditor } from "../../components/ProseEditor";
import type { ProseSpan, ProseStyles } from "../../lib/prose";
import { APIRequestError, apiFetch } from "../../lib/api";
import styles from "./Admin.module.css";
import {
  adminLocaleRoleLabel,
  adminLocaleTabLabel,
  adminTranslationLanguageName,
  translationStatusLabel,
  type TranslationLocale,
} from "./adminI18n";
import { MarkdownEditor } from "./MarkdownEditor";
import { EditorMediaPanel } from "./markdown/EditorMediaPanel";
import { translationActionError } from "./translationErrors";
import { TranslationWorkflow } from "./TranslationWorkflow";
import { WritingImportDialog } from "./WritingImportDialog";

type Resource = "experience" | "projects" | "talks" | "writing";
type Locale = "zh" | TranslationLocale;
type TranslationStatus = "empty" | "ai_draft" | "reviewed";

type CreatedContent = {
  id: number;
  slug?: string;
  status: "draft" | "published" | "archived";
};

type ContentForm = {
  text_styles: ProseStyles;
  body: string;
  cover: ProjectCover | null;
  demoURL: string;
  durationMinutes: string;
  eventName: string;
  featured: boolean;
  organization: string;
  period: string;
  publishNow: boolean;
  repoURL: string;
  slug: string;
  summary: string;
  terms: string;
  title: string;
  videoURL: string;
};

type ProjectCover = { id: number; thumbnail: string };

type TranslationState = {
  text_styles: ProseStyles;
  content_md: string;
  description: string;
  etag: string | null;
  event_name: string;
  exists: boolean;
  excerpt: string;
  organization: string;
  period: string;
  seo_description: string;
  seo_title: string;
  slug: string;
  stale: boolean;
  summary: string;
  title: string;
  translation_status: TranslationStatus;
};

const translationLocales = ["en", "ja"] as const satisfies readonly TranslationLocale[];

const emptyForm: ContentForm = {
  text_styles: {},
  body: "",
  cover: null,
  demoURL: "",
  durationMinutes: "",
  eventName: "",
  featured: false,
  organization: "",
  period: "",
  publishNow: false,
  repoURL: "",
  slug: "",
  summary: "",
  terms: "",
  title: "",
  videoURL: "",
};

const emptyTranslationState = (): TranslationState => ({
  text_styles: {},
  content_md: "",
  description: "",
  etag: null,
  event_name: "",
  exists: false,
  excerpt: "",
  organization: "",
  period: "",
  seo_description: "",
  seo_title: "",
  slug: "",
  stale: false,
  summary: "",
  title: "",
  translation_status: "empty",
});

const emptyTranslationMap = (): Record<TranslationLocale, TranslationState> => ({
  en: emptyTranslationState(),
  ja: emptyTranslationState(),
});

export function ContentEditPage({ resource }: { resource: string }) {
  const { id } = useParams();
  return <ContentEditForm id={id} key={`${resource}:${id ?? "new"}`} resource={resource} />;
}

function ContentEditForm({ id, resource }: { id?: string; resource: string }) {
  const typedResource = resource as Resource;
  const isEditing = Boolean(id);
  const config = useMemo(() => configFor(typedResource), [typedResource]);
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const [activeLocale, setActiveLocale] = useState<Locale>(() => localeFromSearchParam(searchParams.get("locale")));
  const [detailStatus, setDetailStatus] = useState<CreatedContent["status"] | null>(null);
  const [form, setForm] = useState<ContentForm>(emptyForm);
  const [message, setMessage] = useState("");
  const [generatingSummary, setGeneratingSummary] = useState(false);
  const [saving, setSaving] = useState(false);
  const [showImport, setShowImport] = useState(false);
  const [translations, setTranslations] = useState<Record<TranslationLocale, TranslationState>>(emptyTranslationMap);
  const translationLocale = activeLocale === "zh" ? null : activeLocale;
  const canOverwriteImport =
    typedResource === "writing" && isEditing && activeLocale === "zh" && detailStatus === "draft";

  useEffect(() => {
    if (!id) {
      return;
    }

    let cancelled = false;
    loadDetail(typedResource, id)
      .then((detail) => {
        if (cancelled) {
          return;
        }
        setDetailStatus(statusValue(detail.status));
        setForm(formFromResponse(typedResource, detail));
        setTranslations(translationsFromResponse(typedResource, detail));
      })
      .catch((error) => {
        if (!cancelled) {
          setMessage(error instanceof APIRequestError ? error.message : "加载内容失败。");
        }
      });

    return () => {
      cancelled = true;
    };
  }, [id, typedResource]);

  const currentTranslation = translationLocale ? translations[translationLocale] : null;
  const translationStage = currentTranslation
    ? isEditing
      ? translationStatusLabel(currentTranslation.translation_status, currentTranslation.stale)
      : "等待中文草稿"
    : "中文主内容";

  async function reloadDetail(successMessage?: string) {
    if (!isEditing || !id) {
      return;
    }
    const detail = await loadDetail(typedResource, id);
    setDetailStatus(statusValue(detail.status));
    setForm(formFromResponse(typedResource, detail));
    setTranslations(translationsFromResponse(typedResource, detail));
    if (successMessage) {
      setMessage(successMessage);
    }
  }

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    setMessage("");
    setSaving(true);
    try {
      const endpoint = isEditing ? `/api/admin/${typedResource}/${id}` : `/api/admin/${typedResource}`;
      const method = isEditing ? "PUT" : "POST";
      const saved = await apiFetch<CreatedContent>(endpoint, {
        body: JSON.stringify(payloadFor(typedResource, form)),
        method,
      });
      if (form.publishNow) {
        await apiFetch(`/api/admin/${typedResource}/${saved.id}/status`, {
          body: JSON.stringify({
            published_at: new Date().toISOString(),
            status: "published",
          }),
          method: "PATCH",
        });
      }
      if (!isEditing) {
        navigate(`/admin/${typedResource}/${saved.id}`, { replace: true });
        return;
      }
      setMessage(form.publishNow ? "已保存并发布。" : "修改已保存。");
      window.setTimeout(() => navigate(`/admin/${typedResource}`), 500);
    } catch (error) {
      setMessage(error instanceof APIRequestError ? error.message : "保存内容失败。");
    } finally {
      setSaving(false);
    }
  }

  async function saveTranslation(locale: TranslationLocale, successMessage = "辅助语言草稿已保存。") {
    if (!id) {
      return;
    }
    setMessage("");
    setSaving(true);
    try {
      const draft = translations[locale];
      const headers: Record<string, string> = {};
      if (draft.exists && draft.etag) {
        headers["If-Match"] = draft.etag;
      } else {
        headers["If-None-Match"] = "*";
      }
      await apiFetch(`/api/admin/${typedResource}/${id}/translations/${locale}`, {
        body: JSON.stringify(translationPayloadFor(typedResource, draft)),
        headers,
        method: "PUT",
      });
      await reloadDetail(successMessage);
    } catch (error) {
      setMessage(error instanceof APIRequestError ? error.message : "保存辅助语言失败。");
    } finally {
      setSaving(false);
    }
  }

  async function generateTranslation(locale: TranslationLocale) {
    if (!id) {
      return;
    }
    setMessage("");
    setSaving(true);
    try {
      await apiFetch(`/api/admin/${typedResource}/${id}/translations/${locale}/generate`, {
        method: "POST",
      });
      await reloadDetail("辅助语言已生成。");
    } catch (error) {
      setMessage(translationActionError(error, "生成辅助语言失败。"));
    } finally {
      setSaving(false);
    }
  }

  async function generateWritingSummary() {
    if (typedResource !== "writing") {
      return;
    }
    if (!form.title.trim() && !form.body.trim()) {
      setMessage("请先填写标题或正文，再生成摘要。");
      return;
    }

    setMessage("");
    setGeneratingSummary(true);
    try {
      const generated = await apiFetch<{ excerpt: string }>("/api/admin/writing/excerpt/generate", {
        body: JSON.stringify({
          content_md: form.body,
          tags: termsFrom(form.terms),
          title: form.title,
        }),
        method: "POST",
      });
      setForm((current) => generated.excerpt === undefined ? current : ({ ...current, summary: generated.excerpt, text_styles: { ...current.text_styles, excerpt: [] } }));
      setMessage("AI 摘要已生成，请人工确认后保存。");
    } catch (error) {
      setMessage(translationActionError(error, "AI 摘要生成失败。"));
    } finally {
      setGeneratingSummary(false);
    }
  }

  async function createPrimaryForTranslation(locale: TranslationLocale) {
    if (!form.title.trim()) {
      setMessage("请先返回中文页填写标题，再继续添加辅助语言。");
      return;
    }
    setMessage("");
    setSaving(true);
    try {
      const saved = await apiFetch<CreatedContent>(`/api/admin/${typedResource}`, {
        body: JSON.stringify(payloadFor(typedResource, form)),
        method: "POST",
      });
      navigate(`/admin/${typedResource}/${saved.id}?locale=${locale}`, { replace: true });
    } catch (error) {
      setMessage(error instanceof APIRequestError ? error.message : "保存中文主内容失败。");
    } finally {
      setSaving(false);
    }
  }

  async function markReviewed(locale: TranslationLocale) {
    if (!id) {
      return;
    }
    const draft = translations[locale];
    if (!draft.etag) {
      setMessage("请先保存辅助语言，再标记为已审核。");
      return;
    }
    setMessage("");
    setSaving(true);
    try {
      await apiFetch(`/api/admin/${typedResource}/${id}/translations/${locale}/review`, {
        headers: { "If-Match": draft.etag },
        method: "POST",
      });
      await reloadDetail("辅助语言已审核并发布。");
    } catch (error) {
      setMessage(error instanceof APIRequestError ? error.message : "审核辅助语言失败。");
    } finally {
      setSaving(false);
    }
  }

  function update<Key extends keyof ContentForm>(key: Key, value: ContentForm[Key]) {
    setForm((current) => ({ ...current, [key]: value }));
  }

  function updateProse(value: string, textStyles: ProseSpan[]) {
    const key = typedResource === "experience" ? "description" : typedResource === "writing" ? "excerpt" : "summary";
    setForm((current) => ({ ...current, summary: value, text_styles: { ...current.text_styles, [key]: textStyles } }));
  }

  function updateTitle(value: string) {
    setForm((current) => {
      const generatedSlug = slugify(current.title);
      return {
        ...current,
        slug: !current.slug || current.slug === generatedSlug ? slugify(value) : current.slug,
        title: value,
      };
    });
  }

  function updateTranslationField<Key extends keyof TranslationState>(
    locale: TranslationLocale,
    key: Key,
    value: TranslationState[Key],
  ) {
    const current = translations[locale];
    if (key === "slug" && hasLocalizedSlug(typedResource) && current.translation_status === "reviewed" && value !== current.slug) {
      setMessage("请先取消发布辅助语言，再修改 slug 和公开地址。");
      return;
    }
    setTranslations((existing) => ({
      ...existing,
      [locale]: {
        ...existing[locale],
        [key]: value,
      },
    }));
  }

  function changeLocale(locale: Locale) {
    setActiveLocale(locale);
    setMessage("");
    const nextSearchParams = new URLSearchParams(searchParams);
    if (locale === "zh") {
      nextSearchParams.delete("locale");
    } else {
      nextSearchParams.set("locale", locale);
    }
    setSearchParams(nextSearchParams, { replace: true });
  }

  return (
    <form className={`${styles.panel} ${styles.stack} ${styles.contentForm}`} onSubmit={onSubmit}>
      <div className={styles.pageHeader}>
        <div>
          <Link className={styles.backLink} to={`/admin/${typedResource}`}>
            <ArrowLeft aria-hidden="true" size={16} />
            返回列表
          </Link>
          <h1>{isEditing ? config.editTitle : config.newTitle}</h1>
          <p>{config.description}</p>
        </div>
        {!currentTranslation ? (
          <div className={styles.headerActions}>
            {canOverwriteImport ? (
              <button className={styles.button} disabled={saving} onClick={() => setShowImport(true)} type="button">
                导入本地 Markdown
              </button>
            ) : null}
            <label className={styles.switch}>
              <input
                checked={form.publishNow}
                onChange={(event) => update("publishNow", event.target.checked)}
                type="checkbox"
              />
              <span>立即发布</span>
            </label>
            <button className={`${styles.button} ${styles.primary}`} disabled={saving} type="submit">
              {form.publishNow ? (
                <CheckCircle2 aria-hidden="true" size={18} />
              ) : (
                <Save aria-hidden="true" size={18} />
              )}
              {saving ? "保存中..." : form.publishNow ? "保存并发布" : "保存草稿"}
            </button>
          </div>
        ) : null}
      </div>

      <div className={styles.overviewGrid}>
        <article className={styles.overviewCard}>
          <span className={styles.overviewLabel}>编辑模式</span>
          <strong className={styles.overviewValue}>
            {translationLocale ? adminLocaleRoleLabel(translationLocale) : "中文主内容"}
          </strong>
          <p className={styles.overviewNote}>
            {translationLocale
              ? isEditing
                ? "辅助语言内容会独立保存，只有审核通过后才会进入公开路由。"
                : "先保存中文主内容，随后即可生成、校对并发布当前辅助语言。"
              : "这里编辑的是中文主内容，它会驱动路由、回退和辅助语言生成。"}
          </p>
        </article>
        <article className={styles.metric}>
          <span>内容类型</span>
          <strong>{config.resourceLabel}</strong>
        </article>
        <article className={styles.metric}>
          <span>当前状态</span>
          <strong>{translationStage}</strong>
        </article>
      </div>

      <LocaleTabs activeLocale={activeLocale} onChange={changeLocale} />

      {message ? <p className={styles.message}>{message}</p> : null}

      {currentTranslation ? (
        isEditing ? (
          <>
            <TranslationWorkflow
              busy={saving}
              locale={translationLocale!}
              onGenerate={() => translationLocale && void generateTranslation(translationLocale)}
              onReview={() => translationLocale && void markReviewed(translationLocale)}
              onSave={() => translationLocale && void saveTranslation(translationLocale)}
              onUnpublish={() =>
                translationLocale &&
                void saveTranslation(translationLocale, "已取消发布辅助语言，可以继续修改并保存草稿。")
              }
              translation={currentTranslation}
            />
            <TranslationFields
              key={translationLocale}
              config={config}
              locale={translationLocale!}
              resource={typedResource}
              translation={currentTranslation}
              update={(key, value) => translationLocale && updateTranslationField(translationLocale, key, value)}
              updateProse={(key, value, textStyles) => translationLocale && setTranslations((current) => ({ ...current, [translationLocale]: { ...current[translationLocale], [key]: value, text_styles: { ...current[translationLocale].text_styles, [key]: textStyles } } }))}
            />
          </>
        ) : (
          <TranslationSourceSetup
            busy={saving}
            locale={translationLocale!}
            onBack={() => changeLocale("zh")}
            onSave={() => translationLocale && void createPrimaryForTranslation(translationLocale)}
            resourceLabel={config.resourceLabel}
          />
        )
      ) : typedResource === "experience" ? (
        <ExperienceFields form={form} update={update} updateProse={updateProse} updateTitle={updateTitle} />
      ) : (
        <RoutableContentFields
          config={config}
          form={form}
          generatingSummary={generatingSummary}
          onGenerateSummary={generateWritingSummary}
          resource={typedResource}
          update={update}
          updateProse={updateProse}
          updateTitle={updateTitle}
        />
      )}
      {!currentTranslation || isEditing ? (
        <div className={styles.mobileFormActions}>
          <span>{translationLocale ? adminLocaleRoleLabel(translationLocale) : form.publishNow ? "本次保存将公开发布" : "保存后可继续编辑"}</span>
          {currentTranslation ? (
            <button
              className={`${styles.button} ${styles.primary}`}
              disabled={saving}
              onClick={() => translationLocale && void saveTranslation(translationLocale)}
              type="button"
            >
              <Save aria-hidden="true" size={18} />
              {saving ? "保存中..." : "保存当前译文"}
            </button>
          ) : (
            <button className={`${styles.button} ${styles.primary}`} disabled={saving} type="submit">
              <Save aria-hidden="true" size={18} />
              {saving ? "保存中..." : form.publishNow ? "完成并发布" : "完成并保存草稿"}
            </button>
          )}
        </div>
      ) : null}
      {typedResource === "writing" ? (
        <WritingImportDialog
          mode="overwrite"
          onClose={() => setShowImport(false)}
          onCommitted={() => {
            setShowImport(false);
            void reloadDetail("Markdown 导入已覆盖当前草稿。");
          }}
          open={showImport}
          targetId={id ? Number(id) : undefined}
        />
      ) : null}
    </form>
  );
}

function TranslationSourceSetup({
  busy,
  locale,
  onBack,
  onSave,
  resourceLabel,
}: {
  busy: boolean;
  locale: TranslationLocale;
  onBack: () => void;
  onSave: () => void;
  resourceLabel: string;
}) {
  const languageName = adminTranslationLanguageName(locale);
  return (
    <section aria-label={`${languageName}翻译准备`} className={styles.translationWorkflow}>
      <div className={styles.translationWorkflowHeader}>
        <div className={styles.translationWorkflowCopy}>
          <h2>先保存中文主内容</h2>
          <span>AI 翻译需要先创建一条中文主内容。</span>
          <span>{`保存后会自动进入${resourceLabel}的${languageName}翻译页。`}</span>
        </div>
        <span className={styles.statusBadge}>等待中文草稿</span>
      </div>
      <div className={styles.translationWorkflowActions}>
        <button className={styles.button} disabled={busy} onClick={onBack} type="button">
          <ArrowLeft aria-hidden="true" size={17} />
          返回中文填写
        </button>
        <button className={`${styles.button} ${styles.primary}`} disabled={busy} onClick={onSave} type="button">
          <Save aria-hidden="true" size={17} />
          {busy ? "保存中..." : `保存中文草稿并继续${languageName}翻译`}
        </button>
      </div>
    </section>
  );
}

function LocaleTabs({
  activeLocale,
  onChange,
}: {
  activeLocale: Locale;
  onChange: (locale: Locale) => void;
}) {
  return (
    <div aria-label="Locales" className={styles.tabList} role="tablist">
      {(["zh", "en", "ja"] as const satisfies readonly Locale[]).map((locale) => {
        const selected = activeLocale === locale;
        return (
          <button
            aria-selected={selected}
            className={`${styles.tab} ${selected ? styles.tabActive : ""}`}
            key={locale}
            onClick={() => onChange(locale)}
            role="tab"
            type="button"
          >
            {adminLocaleTabLabel(locale)}
          </button>
        );
      })}
    </div>
  );
}

function TranslationFields({
  config,
  resource,
  locale,
  translation,
  update,
  updateProse,
}: {
  config: ResourceConfig;
  resource: Resource;
  locale: TranslationLocale;
  translation: TranslationState;
  update: <Key extends keyof TranslationState>(key: Key, value: TranslationState[Key]) => void;
  updateProse: (key: "description" | "excerpt" | "summary", value: string, textStyles: ProseSpan[]) => void;
}) {
  if (resource === "experience") {
    return (
      <>
        <section className={styles.formSection}>
          <div className={styles.sectionHeader}>
            <div>
              <h2>{adminLocaleRoleLabel(locale)}</h2>
              <p>AI 草稿可以继续人工修改，保存后不会立即公开。</p>
            </div>
          </div>
          <div className={styles.grid}>
            <Field label="标题" onChange={(value) => update("title", value)} required value={translation.title} />
            <Field label="机构" onChange={(value) => update("organization", value)} value={translation.organization} />
            <ExperiencePeriodPicker
              idPrefix={`experience-period-${locale}`}
              onChange={(value) => update("period", value)}
              value={translation.period}
            />
          </div>
        </section>

        <section className={styles.formSection}>
          <h2>描述</h2>
          <Field label="描述" onChange={(value) => update("description", value)} onProseChange={(value, textStyles) => updateProse("description", value, textStyles)} textStyles={translation.text_styles.description} textarea value={translation.description} />
        </section>
      </>
    );
  }

  const summaryKey = resource === "writing" ? "excerpt" : "summary";
  const summaryValue = resource === "writing" ? translation.excerpt : translation.summary;

  return (
    <>
      <section className={styles.formSection}>
        <div className={styles.sectionHeader}>
          <div>
            <h2>{adminLocaleRoleLabel(locale)}</h2>
            <p>AI 草稿可以继续人工修改，保存后不会立即公开。</p>
          </div>
        </div>
        <div className={styles.grid}>
          <Field label="标题" onChange={(value) => update("title", value)} required value={translation.title} />
          {hasLocalizedSlug(resource) ? (
            <Field label="Slug" onChange={(value) => update("slug", value)} value={translation.slug} />
          ) : null}
        </div>
        <Field label={config.summaryLabel} onChange={(value) => update(summaryKey, value)} onProseChange={(value, textStyles) => updateProse(summaryKey, value, textStyles)} textStyles={translation.text_styles[summaryKey]} textarea value={summaryValue} />
      </section>

      {hasLocalizedBody(resource) ? (
        <section className={styles.formSection}>
          <h2>正文</h2>
          <MarkdownEditor
            description="Markdown 正文按辅助语言分别维护。"
            id={`content-body-${locale}`}
            label="Markdown 正文"
            onChange={(value) => update("content_md", value)}
            value={translation.content_md}
          />
        </section>
      ) : null}

      {resource === "talks" ? (
        <section className={styles.formSection}>
          <h2>元数据</h2>
          <div className={styles.grid}>
            <Field label="活动名称" onChange={(value) => update("event_name", value)} value={translation.event_name} />
          </div>
        </section>
      ) : null}

      {hasLocalizedSEO(resource) ? (
        <section className={styles.formSection}>
          <h2>SEO</h2>
          <div className={styles.grid}>
            <Field label="SEO 标题" onChange={(value) => update("seo_title", value)} value={translation.seo_title} />
            <Field
              label="SEO 描述"
              onChange={(value) => update("seo_description", value)}
              paragraphFormatting={false}
              textarea
              value={translation.seo_description}
            />
          </div>
        </section>
      ) : null}
    </>
  );
}

function RoutableContentFields({
  config,
  form,
  generatingSummary = false,
  onGenerateSummary,
  resource,
  update,
  updateProse,
  updateTitle,
}: {
  config: ResourceConfig;
  form: ContentForm;
  generatingSummary?: boolean;
  onGenerateSummary?: () => void;
  resource: Resource;
  update: <Key extends keyof ContentForm>(key: Key, value: ContentForm[Key]) => void;
  updateProse: (value: string, textStyles: ProseSpan[]) => void;
  updateTitle: (value: string) => void;
}) {
  const hasMarkdownBody = resource === "projects" || resource === "writing";
  return (
    <>
      <section className={styles.formSection}>
        <h2>基础信息</h2>
        <div className={styles.grid}>
          <Field label="标题" onChange={updateTitle} required value={form.title} />
          <Field label="Slug" onChange={(value) => update("slug", value)} value={form.slug} />
        </div>
        {resource === "writing" && onGenerateSummary ? (
          <WritingSummaryField
            busy={generatingSummary}
            onChange={(value) => update("summary", value)}
            onProseChange={updateProse}
            textStyles={form.text_styles.excerpt}
            onGenerate={onGenerateSummary}
            value={form.summary}
          />
        ) : (
          <Field label={config.summaryLabel} onChange={(value) => update("summary", value)} onProseChange={updateProse} textStyles={form.text_styles.summary} textarea value={form.summary} />
        )}
        {resource === "writing" ? (
          <TermsInput
            help="添加文章主题标签，例如 AI、工程、架构或产品。"
            label="文章 Tags"
            onChange={(value) => update("terms", value)}
            value={form.terms}
          />
        ) : null}
      </section>

      {resource === "projects" ? (
        <ProjectCoverField cover={form.cover} onChange={(cover) => update("cover", cover)} />
      ) : null}

      {hasMarkdownBody ? (
        <section className={styles.formSection}>
          <h2>正文</h2>
          <MarkdownEditor
            description="支持工具栏编辑和实时 Markdown 预览。"
            id="content-body"
            label="Markdown 正文"
            onChange={(value) => update("body", value)}
            value={form.body}
          />
        </section>
      ) : null}

      <section className={styles.formSection}>
        <h2>元数据</h2>
        {resource === "projects" ? (
          <div className={styles.grid}>
            <Field label="演示 URL" onChange={(value) => update("demoURL", value)} value={form.demoURL} />
            <Field label="仓库 URL" onChange={(value) => update("repoURL", value)} value={form.repoURL} />
          </div>
        ) : null}
        {resource === "talks" ? (
          <div className={styles.grid}>
            <Field label="活动名称" onChange={(value) => update("eventName", value)} value={form.eventName} />
            <Field label="视频 URL" onChange={(value) => update("videoURL", value)} value={form.videoURL} />
            <Field label="时长（分钟）" onChange={(value) => update("durationMinutes", value)} type="number" value={form.durationMinutes} />
          </div>
        ) : null}
        {resource === "projects" ? (
          <TermsInput
            help="添加技术栈，例如 Go、React、SQLite。"
            label="技术栈"
            onChange={(value) => update("terms", value)}
            value={form.terms}
          />
        ) : null}
        {resource !== "experience" ? (
          <label className={styles.switch}>
            <input
              checked={form.featured}
              onChange={(event) => update("featured", event.target.checked)}
              type="checkbox"
            />
            <span>在首页推荐展示</span>
          </label>
        ) : null}
      </section>
    </>
  );
}

function ProjectCoverField({ cover, onChange }: { cover: ProjectCover | null; onChange: (cover: ProjectCover | null) => void }) {
  const [picking, setPicking] = useState(false);

  return (
    <section aria-labelledby="project-cover-heading" className={styles.formSection}>
      <div className={styles.sectionHeader}>
        <div>
          <h2 id="project-cover-heading">项目封面</h2>
          <p>保存后显示在公开项目列表的卡片上，各语言共用同一张封面。</p>
        </div>
      </div>
      {cover?.thumbnail ? <img alt="项目封面预览" className={styles.projectCoverPreview} src={cover.thumbnail} /> : null}
      {cover && !cover.thumbnail ? <p>当前封面暂无预览，可更换或移除。</p> : null}
      {picking ? (
        <EditorMediaPanel
          onCancel={() => setPicking(false)}
          onSelectCover={(image) => {
            onChange(image);
            setPicking(false);
          }}
        />
      ) : (
        <div className={`${styles.actions} ${styles.projectCoverActions}`}>
          <button className={styles.button} onClick={() => setPicking(true)} type="button">{cover ? "更换封面" : "设置封面"}</button>
          {cover ? <button className={styles.button} onClick={() => onChange(null)} type="button">移除封面</button> : null}
        </div>
      )}
    </section>
  );
}

function ExperienceFields({
  form,
  update,
  updateProse,
  updateTitle,
}: {
  form: ContentForm;
  update: <Key extends keyof ContentForm>(key: Key, value: ContentForm[Key]) => void;
  updateProse: (value: string, textStyles: ProseSpan[]) => void;
  updateTitle: (value: string) => void;
}) {
  return (
    <>
      <section className={`${styles.formSection} ${styles.experienceSection}`}>
        <div className={styles.sectionHeader}>
          <div>
            <h2>角色信息</h2>
            <p>选择起止月份后会自动生成时间段，列表和公开页面会沿用这段展示文本。</p>
          </div>
        </div>
        <div className={`${styles.grid} ${styles.experienceGrid}`}>
          <Field label="标题" onChange={updateTitle} required value={form.title} />
          <Field label="机构" onChange={(value) => update("organization", value)} value={form.organization} />
          <ExperiencePeriodPicker onChange={(value) => update("period", value)} value={form.period} />
          <TermsInput
            className={styles.experienceTerms}
            help="添加这一段经历涉及的技术栈，例如 React、Go、PostgreSQL。"
            label="技术栈 Tags"
            onChange={(value) => update("terms", value)}
            value={form.terms}
          />
        </div>
      </section>
      <section className={styles.formSection}>
        <h2>描述</h2>
        <Field label="描述" onChange={(value) => update("summary", value)} onProseChange={updateProse} textStyles={form.text_styles.description} textarea value={form.summary} />
      </section>
    </>
  );
}

function ExperiencePeriodPicker({
  idPrefix = "experience-period",
  onChange,
  value,
}: {
  idPrefix?: string;
  onChange: (value: string) => void;
  value: string;
}) {
  const parts = useMemo(() => periodPartsFrom(value), [value]);
  const displayValue = formattedPeriodFromParts(parts) || value.trim();
  const startID = `${idPrefix}-start`;
  const endID = `${idPrefix}-end`;
  const currentID = `${idPrefix}-current`;

  function updatePeriod(nextParts: PeriodParts) {
    onChange(formattedPeriodFromParts(nextParts));
  }

  return (
    <div className={`${styles.field} ${styles.periodField}`}>
      <div className={styles.labelRow}>
        <label>时间段</label>
        <span>按月份选择</span>
      </div>
      <div className={styles.periodPicker}>
        <div className={styles.periodControlGrid}>
          <label className={styles.periodControl} htmlFor={startID}>
            <span>开始月份</span>
            <input
              id={startID}
              onChange={(event) => updatePeriod({ ...parts, startMonth: event.target.value })}
              type="month"
              value={parts.startMonth}
            />
          </label>
          <label className={styles.periodControl} htmlFor={endID}>
            <span>结束月份</span>
            <input
              disabled={parts.isCurrent}
              id={endID}
              min={parts.startMonth || undefined}
              onChange={(event) => updatePeriod({ ...parts, endMonth: event.target.value, isCurrent: false })}
              type="month"
              value={parts.isCurrent ? "" : parts.endMonth}
            />
          </label>
          <label className={styles.periodCurrent} htmlFor={currentID}>
            <input
              checked={parts.isCurrent}
              id={currentID}
              onChange={(event) => updatePeriod({ ...parts, endMonth: "", isCurrent: event.target.checked })}
              type="checkbox"
            />
            <span>至今</span>
          </label>
        </div>
        <div className={`${styles.periodSummary} ${displayValue ? "" : styles.periodSummaryEmpty}`}>
          <CalendarDays aria-hidden="true" size={17} />
          <span>{displayValue || "选择开始和结束月份后自动生成"}</span>
        </div>
      </div>
    </div>
  );
}

type PeriodParts = {
  endMonth: string;
  isCurrent: boolean;
  startMonth: string;
};

function periodPartsFrom(value: string): PeriodParts {
  const matches = [...value.matchAll(/(\d{4})\s*(?:[./-]|年)?\s*(0?[1-9]|1[0-2])\s*月?/g)];
  const months = matches
    .map((match) => monthInputValue(match[1], match[2]))
    .filter((month): month is string => Boolean(month));
  return {
    endMonth: months[1] ?? "",
    isCurrent: /至今|现在|current|present|now/i.test(value),
    startMonth: months[0] ?? "",
  };
}

function monthInputValue(year: string | undefined, month: string | undefined) {
  if (!year || !month) {
    return "";
  }
  return `${year}-${month.padStart(2, "0")}`;
}

function formattedPeriodFromParts(parts: PeriodParts) {
  const start = displayMonth(parts.startMonth);
  const end = parts.isCurrent ? "至今" : displayMonth(parts.endMonth);
  if (start && end) {
    return `${start} - ${end}`;
  }
  return start || end;
}

function displayMonth(value: string) {
  const match = value.match(/^(\d{4})-(\d{2})$/);
  return match ? `${match[1]}.${match[2]}` : "";
}

function WritingSummaryField({
  busy,
  onChange,
  onProseChange,
  onGenerate,
  value,
  textStyles,
}: {
  busy: boolean;
  onChange: (value: string) => void;
  onProseChange: (value: string, textStyles: ProseSpan[]) => void;
  onGenerate: () => void;
  value: string;
  textStyles?: ProseSpan[];
}) {
  const id = "writing-summary";
  return (
    <div className={styles.field}>
      <div className={styles.labelRow}>
        <label htmlFor={id}>摘要</label>
        <span className={styles.editorMeta}>
          <span>根据标题、正文和 Tags 生成，可继续人工修改</span>
          <button className={styles.inlineToolButton} disabled={busy} onClick={onGenerate} type="button">
            <Sparkles aria-hidden="true" size={15} />
            {busy ? "生成中..." : "AI 生成摘要"}
          </button>
        </span>
      </div>
      <ProseEditor id={id} aria-label="摘要" toolbarLabel="摘要段落格式" onChange={onProseChange ?? ((next) => onChange(next))} textStyles={textStyles} value={value} />
      <p className={styles.fieldHelp}>生成内容只会填入摘要草稿，确认无误后再保存文章。</p>
    </div>
  );
}

function Field({
  help,
  label,
  onChange,
  onProseChange,
  paragraphFormatting = true,
  required = false,
  textarea = false,
  textStyles,
  type = "text",
  value,
}: {
  help?: string;
  label: string;
  onChange: (value: string) => void;
  onProseChange?: (value: string, textStyles: ProseSpan[]) => void;
  paragraphFormatting?: boolean;
  required?: boolean;
  textarea?: boolean;
  textStyles?: ProseSpan[];
  type?: string;
  value: string;
}) {
  const id = label.toLowerCase().replaceAll(" ", "-");
  return (
    <div className={styles.field}>
      <div className={styles.labelRow}>
        <label htmlFor={id}>{label}</label>
        {help ? <span>{help}</span> : null}
      </div>
      {textarea && paragraphFormatting ? (
        <ProseEditor
          id={id}
          aria-label={label}
          toolbarLabel={`${label}段落格式`}
          textStyles={textStyles}
          onChange={(next, nextStyles) => onProseChange ? onProseChange(next, nextStyles) : onChange(next)}
          value={value}
        />
      ) : textarea ? (
        <textarea
          id={id}
          onChange={(event) => onChange(event.target.value)}
          required={required}
          value={value}
        />
      ) : (
        <input
          id={id}
          onChange={(event) => onChange(event.target.value)}
          required={required}
          type={type}
          value={value}
        />
      )}
    </div>
  );
}

function TermsInput({
  className,
  help,
  label,
  onChange,
  value,
}: {
  className?: string;
  help: string;
  label: string;
  onChange: (value: string) => void;
  value: string;
}) {
  const [draft, setDraft] = useState("");
  const terms = termsFrom(value);
  const id = `${label.toLowerCase()}-input`;

  function addTerms(rawValue: string) {
    const nextTerms = mergeTerms(terms, termsFrom(rawValue));
    onChange(nextTerms.join(", "));
    setDraft("");
  }

  function removeTerm(term: string) {
    onChange(terms.filter((candidate) => candidate !== term).join(", "));
  }

  function onKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === "Enter" || event.key === ",") {
      event.preventDefault();
      addTerms(draft);
      return;
    }
    if (event.key === "Backspace" && draft === "" && terms.length > 0) {
      event.preventDefault();
      onChange(terms.slice(0, -1).join(", "));
    }
  }

  function onPaste(event: ClipboardEvent<HTMLInputElement>) {
    const text = event.clipboardData.getData("text");
    if (!/[,\n]/.test(text)) {
      return;
    }
    event.preventDefault();
    addTerms(text);
  }

  return (
    <div className={`${styles.field} ${className ?? ""}`}>
      <div className={styles.labelRow}>
        <label htmlFor={id}>{label}</label>
        <span>回车或逗号可新增一项</span>
      </div>
      <div className={styles.tagEditor}>
        {terms.map((term) => (
          <span className={styles.tagChip} key={term}>
            {term}
            <button aria-label={`删除 ${term}`} onClick={() => removeTerm(term)} type="button">
              <X aria-hidden="true" size={14} />
            </button>
          </span>
        ))}
        <input
          id={id}
          onBlur={() => {
            if (draft.trim()) {
              addTerms(draft);
            }
          }}
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={onKeyDown}
          onPaste={onPaste}
          placeholder={terms.length === 0 ? "输入后按回车添加" : "继续添加"}
          value={draft}
        />
      </div>
      <p className={styles.fieldHelp}>{terms.length > 0 ? `已选择 ${terms.length} 项` : help}</p>
    </div>
  );
}

type ResourceConfig = {
  description: string;
  editTitle: string;
  newTitle: string;
  resourceLabel: string;
  summaryLabel: string;
};

function configFor(resource: Resource): ResourceConfig {
  if (resource === "projects") {
    return {
      description: "维护项目案例、演示链接、技术栈和 Markdown 正文。",
      editTitle: "编辑项目",
      newTitle: "新建项目",
      resourceLabel: "项目",
      summaryLabel: "摘要",
    };
  }
  if (resource === "writing") {
    return {
      description: "维护文章标题、摘要、标签和完整 Markdown 正文。",
      editTitle: "编辑写作",
      newTitle: "新建写作",
      resourceLabel: "写作",
      summaryLabel: "摘要",
    };
  }
  if (resource === "talks") {
    return {
      description: "维护演讲信息、活动上下文、视频链接与公开摘要。",
      editTitle: "编辑演讲",
      newTitle: "新建演讲",
      resourceLabel: "演讲",
      summaryLabel: "摘要",
    };
  }
  return {
    description: "维护经历时间线、角色、机构与阶段描述。",
    editTitle: "编辑经历",
    newTitle: "新建经历",
    resourceLabel: "经历",
    summaryLabel: "描述",
  };
}

function payloadFor(resource: Resource, form: ContentForm) {
  if (resource === "experience") {
    return {
      description: form.summary,
      text_styles: form.text_styles,
      organization: form.organization,
      period: form.period,
      techs: termsFrom(form.terms),
      title: form.title,
    };
  }
  if (resource === "projects") {
    return {
      content_md: form.body,
      text_styles: form.text_styles,
      cover_media_id: form.cover?.id ?? null,
      demo_url: form.demoURL,
      featured: form.featured,
      repo_url: form.repoURL,
      slug: form.slug,
      summary: form.summary,
      techs: termsFrom(form.terms),
      title: form.title,
    };
  }
  if (resource === "writing") {
    return {
      content_md: form.body,
      excerpt: form.summary,
      text_styles: form.text_styles,
      featured: form.featured,
      slug: form.slug,
      tags: termsFrom(form.terms),
      title: form.title,
    };
  }
  return {
    duration_minutes: form.durationMinutes ? Number(form.durationMinutes) : undefined,
    event_name: form.eventName,
    featured: form.featured,
    slug: form.slug,
    summary: form.summary,
    text_styles: form.text_styles,
    title: form.title,
    video_url: form.videoURL,
  };
}

function slugify(value: string) {
  return value
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9\s-]/g, "")
    .replace(/\s+/g, "-")
    .replace(/-+/g, "-")
    .slice(0, 80);
}

function termsFrom(value: string) {
  return mergeTerms(
    [],
    value
      .split(/[,\n]/)
      .map((term) => term.trim())
      .filter(Boolean),
  );
}

function mergeTerms(current: string[], incoming: string[]) {
  const seen = new Set(current.map((term) => term.toLowerCase()));
  const next = [...current];
  for (const term of incoming) {
    const normalized = term.trim().replace(/\s+/g, " ");
    const key = normalized.toLowerCase();
    if (normalized && !seen.has(key)) {
      seen.add(key);
      next.push(normalized);
    }
  }
  return next;
}

async function loadDetail(resource: Resource, id: string) {
  return apiFetch<Record<string, unknown>>(`/api/admin/${resource}/${id}`);
}

function translationPayloadFor(resource: Resource, translation: TranslationState) {
  if (resource === "projects") {
    return {
      content_md: translation.content_md,
      text_styles: translation.text_styles,
      seo_description: translation.seo_description,
      seo_title: translation.seo_title,
      slug: translation.slug,
      summary: translation.summary,
      title: translation.title,
    };
  }
  if (resource === "writing") {
    return {
      content_md: translation.content_md,
      excerpt: translation.excerpt,
      text_styles: translation.text_styles,
      seo_description: translation.seo_description,
      seo_title: translation.seo_title,
      slug: translation.slug,
      title: translation.title,
    };
  }
  if (resource === "talks") {
    return {
      event_name: translation.event_name,
      seo_description: translation.seo_description,
      seo_title: translation.seo_title,
      slug: translation.slug,
      summary: translation.summary,
      text_styles: translation.text_styles,
      title: translation.title,
    };
  }
  return {
    description: translation.description,
    text_styles: translation.text_styles,
    organization: translation.organization,
    period: translation.period,
    title: translation.title,
  };
}

function formFromResponse(resource: Resource, response: Record<string, unknown>): ContentForm {
  const text_styles = stylesFromResponse(response.text_styles);
  if (resource === "experience") {
    return {
      ...emptyForm,
      text_styles,
      organization: stringValue(response.organization),
      period: stringValue(response.period),
      summary: stringValue(response.description),
      terms: termsToInput(response.techs),
      title: stringValue(response.title),
    };
  }
  if (resource === "projects") {
    const coverID = response.cover_media_id;
    return {
      ...emptyForm,
      text_styles,
      body: stringValue(response.content_md),
      cover: typeof coverID === "number" && coverID > 0 ? { id: coverID, thumbnail: stringValue(response.cover_url) } : null,
      demoURL: stringValue(response.demo_url),
      featured: booleanValue(response.featured),
      repoURL: stringValue(response.repo_url),
      slug: stringValue(response.slug),
      summary: stringValue(response.summary),
      terms: termsToInput(response.techs),
      title: stringValue(response.title),
    };
  }
  if (resource === "writing") {
    return {
      ...emptyForm,
      text_styles,
      body: stringValue(response.content_md),
      featured: booleanValue(response.featured),
      slug: stringValue(response.slug),
      summary: stringValue(response.excerpt),
      terms: termsToInput(response.tags),
      title: stringValue(response.title),
    };
  }
  return {
    ...emptyForm,
    text_styles,
    durationMinutes: numberStringValue(response.duration_minutes),
    eventName: stringValue(response.event_name),
    featured: booleanValue(response.featured),
    slug: stringValue(response.slug),
    summary: stringValue(response.summary),
    title: stringValue(response.title),
    videoURL: stringValue(response.video_url),
  };
}

function translationsFromResponse(resource: Resource, response: Record<string, unknown>): Record<TranslationLocale, TranslationState> {
  const next = emptyTranslationMap();
  const translations = objectValue(response.translations);
  if (!translations) {
    return next;
  }

  for (const locale of translationLocales) {
    const translation = objectValue(translations[locale]);
    if (!translation) {
      continue;
    }
    const current = emptyTranslationState();
    current.text_styles = stylesFromResponse(translation.text_styles);
    current.etag = nullableStringValue(translation.etag);
    current.exists = booleanValue(translation.exists);
    current.stale = booleanValue(translation.stale);
    current.title = stringValue(translation.title);
    current.translation_status = translationStatusValue(translation.translation_status);

    if (resource === "projects") {
      current.content_md = stringValue(translation.content_md);
      current.seo_description = stringValue(translation.seo_description);
      current.seo_title = stringValue(translation.seo_title);
      current.slug = stringValue(translation.slug);
      current.summary = stringValue(translation.summary);
    } else if (resource === "writing") {
      current.content_md = stringValue(translation.content_md);
      current.excerpt = stringValue(translation.excerpt);
      current.seo_description = stringValue(translation.seo_description);
      current.seo_title = stringValue(translation.seo_title);
      current.slug = stringValue(translation.slug);
    } else if (resource === "talks") {
      current.event_name = stringValue(translation.event_name);
      current.seo_description = stringValue(translation.seo_description);
      current.seo_title = stringValue(translation.seo_title);
      current.slug = stringValue(translation.slug);
      current.summary = stringValue(translation.summary);
    } else {
      current.description = stringValue(translation.description);
      current.organization = stringValue(translation.organization);
      current.period = stringValue(translation.period);
    }

    next[locale] = current;
  }
  return next;
}

function hasLocalizedBody(resource: Resource) {
  return resource === "projects" || resource === "writing";
}

function hasLocalizedSEO(resource: Resource) {
  return resource === "projects" || resource === "writing" || resource === "talks";
}

function hasLocalizedSlug(resource: Resource) {
  return resource === "projects" || resource === "writing" || resource === "talks";
}

function localeFromSearchParam(value: string | null): Locale {
  return value === "en" || value === "ja" ? value : "zh";
}

function objectValue(value: unknown) {
  return value && typeof value === "object" ? (value as Record<string, unknown>) : null;
}

function stylesFromResponse(value: unknown): ProseStyles {
  return value && typeof value === "object" && !Array.isArray(value) ? value as ProseStyles : {};
}

function stringValue(value: unknown) {
  return typeof value === "string" ? value : "";
}

function nullableStringValue(value: unknown) {
  return typeof value === "string" ? value : null;
}

function booleanValue(value: unknown) {
  return value === true;
}

function numberStringValue(value: unknown) {
  return typeof value === "number" ? String(value) : "";
}

function statusValue(value: unknown): CreatedContent["status"] | null {
  return value === "draft" || value === "published" || value === "archived" ? value : null;
}

function translationStatusValue(value: unknown): TranslationStatus {
  return value === "ai_draft" || value === "reviewed" ? value : "empty";
}

function termsToInput(value: unknown) {
  if (!Array.isArray(value)) {
    return "";
  }
  return value
    .map((item) => {
      if (item && typeof item === "object" && "name" in item && typeof item.name === "string") {
        return item.name;
      }
      return "";
    })
    .filter(Boolean)
    .join(", ");
}
