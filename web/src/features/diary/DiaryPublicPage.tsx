import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { Link, useParams } from "react-router-dom";
import { ArrowLeft, Eye, EyeOff, LockKeyhole } from "lucide-react";
import { APIRequestError } from "../../lib/api";
import { PublicLayout } from "../public/PublicLayout";
import { usePublicPageMeta } from "../public/head";
import { coerceLocale } from "../public/locale";
import { diaryAPI, loadDiaryEntries } from "./api";
import { DiaryCollection } from "./DiaryCollection";
import { DiaryBookCards } from "./DiaryHomeSection";
import { DiaryMedia } from "./DiaryMedia";
import { ProseText } from "../../components/ProseText";
import { dateLabel, message } from "./helpers";
import type { DiaryEntry, DiaryPublicNotebook } from "./types";
import styles from "./Diary.module.css";

export function DiaryPublicPage() {
  const { notebookId, locale } = useParams();
  return <DiaryPublicContent key={`${locale}:${notebookId}`} />;
}
function DiaryPublicContent() {
  const { notebookId, locale: localeParam } = useParams();
  const locale = coerceLocale(localeParam);
  const id = Number(notebookId);
  const [books, setBooks] = useState<DiaryPublicNotebook[]>([]);
  const [catalogLoaded, setCatalogLoaded] = useState(false);
  const [unlocked, setUnlocked] = useState(false);
  const [verifying, setVerifying] = useState(false);
  const [entries, setEntries] = useState<DiaryEntry[]>([]);
  const [selected, setSelected] = useState<DiaryEntry | null>(null);
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [locking, setLocking] = useState(false);
  const [lockFailed, setLockFailed] = useState(false);
  const [deadline, setDeadline] = useState<string | null>(null);
  const generation = useRef(0), sessionGeneration = useRef(0), selectedGeneration = useRef(0);
  const authorized = useRef(false), alive = useRef(true), lastTouch = useRef(0);
  const resumeNeeded = useRef(false);
  const book = books.find((item) => item.id === id);
  usePublicPageMeta({ title: `日记随笔 · ${book?.public_title ?? "密码查看"}`, canonicalPath: `/${locale}/diary${notebookId ? `/${notebookId}` : ""}`, robots: "noindex, nofollow, noarchive", description: "日记随笔需要密码解锁后阅读。" });
  const clear = useCallback((notice = "") => {
    generation.current++; sessionGeneration.current++; selectedGeneration.current++; authorized.current = false;
    setUnlocked(false); setVerifying(false); setEntries([]); setSelected(null); setPassword(""); setDeadline(null); setLoading(false); setError(notice);
  }, []);
  const load = useCallback(async () => {
    const version = ++generation.current;
    setLoading(true);
    try {
      const result = await loadDiaryEntries((offset) => diaryAPI.publicEntries(id, { limit: 100, offset }), () => alive.current && authorized.current && version === generation.current);
      if (alive.current && authorized.current && version === generation.current) { setEntries(result); setError(""); }
    } catch (failure) {
      if (!alive.current || version !== generation.current) return;
      if (failure instanceof APIRequestError && [401, 403, 404].includes(failure.status)) clear("解锁已失效，请重新输入查看密码。");
      else setError(message(failure));
    } finally { if (alive.current && version === generation.current) setLoading(false); }
  }, [id, clear]);
  // Generation counters are mutable request state, not DOM refs.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { alive.current = true; return () => { alive.current = false; authorized.current = false; generation.current++; sessionGeneration.current++; selectedGeneration.current++; }; }, []);
  useEffect(() => {
    let active = true;
    diaryAPI.publicBooks().then((result) => { if (active) setBooks(Array.isArray(result.items) ? result.items : []); }).catch(() => { if (active) setError("暂时无法加载日记目录，请稍后重试。"); }).finally(() => { if (active) setCatalogLoaded(true); });
    return () => { active = false; };
  }, []);
  useEffect(() => {
    if (!book) return;
    let active = true;
    const version = ++sessionGeneration.current;
    diaryAPI.publicSession(id).then((result) => {
      if (!active || version !== sessionGeneration.current || !result.unlocked) return;
      authorized.current = true; setUnlocked(true); setDeadline(result.expires_at ?? null); void load();
    }).catch(() => {});
    return () => { active = false; };
  }, [book, id, load]);
  useEffect(() => {
    if (!unlocked || !deadline) return;
    const timer = window.setTimeout(() => clear("本次阅读已到期，请重新解锁。"), Math.max(0, Date.parse(deadline) - Date.now()));
    return () => clearTimeout(timer);
  }, [unlocked, deadline, clear]);
  useEffect(() => {
    if (!unlocked) return;
    let active = true;
    async function check(resume = false) {
      const version = ++sessionGeneration.current;
      try {
        const result = await diaryAPI.publicSession(id);
        if (!active || !alive.current || !authorized.current || version !== sessionGeneration.current || document.visibilityState === "hidden") return;
        if (!result.unlocked) { clear("解锁已失效，请重新输入查看密码。"); return; }
        setDeadline(result.expires_at ?? null); setVerifying(false);
        if (resume || resumeNeeded.current) { resumeNeeded.current = false; void load(); }
      } catch { if (active && version === sessionGeneration.current) clear("暂时无法验证阅读权限，请重新解锁。"); }
    }
    const visibility = () => {
      if (document.visibilityState === "hidden") {
        generation.current++; selectedGeneration.current++; sessionGeneration.current++;
        setEntries([]); setSelected(null); setVerifying(true); resumeNeeded.current = true;
      } else { setVerifying(true); resumeNeeded.current = true; void check(true); }
    };
    const touch = () => {
      if (!authorized.current || document.visibilityState !== "visible" || Date.now() - lastTouch.current < 60_000) return;
      lastTouch.current = Date.now();
      const version = sessionGeneration.current;
      diaryAPI.touch(id).then((result) => { if (active && authorized.current && version === sessionGeneration.current) { if (result.unlocked) setDeadline(result.expires_at ?? null); else clear("请重新解锁。"); } }).catch((failure) => { if (active && version === sessionGeneration.current && failure instanceof APIRequestError && [401, 403, 404].includes(failure.status)) clear("解锁已失效，请重新输入查看密码。"); });
    };
    const timer = window.setInterval(() => { if (document.visibilityState === "visible") void check(); }, 30_000);
    document.addEventListener("visibilitychange", visibility); window.addEventListener("pointerdown", touch); window.addEventListener("keydown", touch);
    return () => { active = false; clearInterval(timer); document.removeEventListener("visibilitychange", visibility); window.removeEventListener("pointerdown", touch); window.removeEventListener("keydown", touch); };
  }, [unlocked, id, clear, load]);
  async function unlock(event: FormEvent) {
    event.preventDefault(); if (locking || lockFailed) return; setBusy(true); setError("");
    const version = ++sessionGeneration.current;
    try {
      const result = await diaryAPI.unlock(id, password);
      if (!alive.current || version !== sessionGeneration.current) return;
      if (!result.unlocked) throw new Error("解锁未成功，请重新输入密码。");
      setPassword(""); authorized.current = true; setUnlocked(true); setDeadline(result.expires_at ?? null); lastTouch.current = Date.now(); void load();
    } catch (failure) { if (alive.current && version === sessionGeneration.current) setError(message(failure)); }
    finally { if (alive.current) setBusy(false); }
  }
  async function lock() {
    clear(); setLocking(true); setLockFailed(false);
    try { await diaryAPI.lock(id); } catch { if (alive.current) { setLockFailed(true); setError("页面已收起，但服务器锁定尚未确认，请联网后重试锁定。"); } } finally { if (alive.current) setLocking(false); }
  }
  async function open(entry: DiaryEntry) {
    const version = ++selectedGeneration.current;
    setLoading(true);
    try { const result = await diaryAPI.publicEntry(id, entry.id); if (alive.current && authorized.current && version === selectedGeneration.current) setSelected(result); }
    catch (failure) { if (version === selectedGeneration.current) { if (failure instanceof APIRequestError && [401, 403, 404].includes(failure.status)) clear("此记录暂时无法阅读，请重新验证密码。"); else setError(message(failure)); } }
    finally { if (alive.current && version === selectedGeneration.current) setLoading(false); }
  }
  return <PublicLayout><section className={`${styles.page} ${styles.publicPage}`}>
    {!notebookId ? <><header className={styles.pageHeader}><div><h1>日记随笔</h1><p>日常的片刻，留给未来的自己。</p></div></header>{!catalogLoaded ? <p role="status">正在加载目录…</p> : books.length ? <DiaryBookCards books={books} locale={locale} /> : <p className={styles.empty}>暂时没有开放的日记本。</p>}{error && <p role="alert" className={styles.error}>{error}</p>}</> : <>
      <Link className={styles.back} to={`/${locale}/diary`}><ArrowLeft size={16} />返回目录</Link>
      {!catalogLoaded ? <p role="status">正在加载…</p> : !book ? <div className={styles.empty}><LockKeyhole size={30} /><h1>这本日记暂时无法查看</h1><p>它可能尚未开放，或已关闭前台展示。</p></div> : !unlocked ? <form className={styles.lockForm} onSubmit={(event) => void unlock(event)}><span className={styles.lockRound}><LockKeyhole size={30} /></span><h1>{book.public_title}</h1><p>这本日记已加锁，请输入查看密码。</p><label>查看密码<div className={styles.passwordField}><input type={showPassword ? "text" : "password"} autoComplete="current-password" required value={password} onChange={(event) => setPassword(event.target.value)} /><button type="button" className={styles.iconButton} aria-label={showPassword ? "隐藏密码" : "显示密码"} onClick={() => setShowPassword((old) => !old)}>{showPassword ? <EyeOff size={19} /> : <Eye size={19} />}</button></div></label>{error && <p role="alert" className={styles.error}>{error}</p>}<button className={styles.primary} disabled={busy || locking || lockFailed} type="submit">{locking ? "正在锁定…" : busy ? "正在解锁…" : "解锁阅读"}</button>{lockFailed && <button className={styles.button} type="button" onClick={() => void lock()}>重试锁定</button>}<small>解锁后可阅读，不能编辑。</small></form> : <>
        <header className={styles.pageHeader}><div><span className={styles.privacy}>已解锁 · 只读</span><h1>{book.public_title}</h1></div><button className={styles.button} type="button" onClick={() => void lock()}><LockKeyhole size={17} />锁定</button></header>
        {error && <p role="alert" className={styles.error}>{error}</p>}
        {verifying ? <div className={styles.empty} role="status">正在重新验证阅读权限…</div> : loading && !entries.length ? <div className={styles.empty} role="status">正在加载日记…</div> : selected ? <><button className={styles.textButton} type="button" onClick={() => { selectedGeneration.current++; setSelected(null); }}><ArrowLeft size={17} />返回所有记录</button><article className={styles.reader}><time>{dateLabel(selected.entry_date)}</time><h1>{selected.title || "无题随笔"}</h1><p className={styles.readerBody}><ProseText value={selected.body} textStyles={selected.text_styles?.body} /></p><DiaryMedia attachments={selected.attachments} assetURL={(asset) => diaryAPI.assetURL(asset, id)} /></article></> : <DiaryCollection entries={entries} assetURL={(asset) => diaryAPI.assetURL(asset, id)} onOpen={(entry) => void open(entry)} />}
      </>}
    </>}
  </section></PublicLayout>;
}
