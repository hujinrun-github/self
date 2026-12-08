import { useEffect, useState, type FormEvent } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { BookOpen, LockKeyhole, Plus, Settings2 } from "lucide-react";
import { APIRequestError } from "../../lib/api";
import { diaryAPI, loadDiaryEntries } from "./api";
import { DiaryCollection } from "./DiaryCollection";
import { DiaryDialog } from "./DiaryDialog";
import { message } from "./helpers";
import { useDiaryAdminSession } from "./useDiaryAdminSession";
import type { DiaryEntry, DiaryNotebook, DiaryNotebookInput } from "./types";
import styles from "./Diary.module.css";

export function DiaryAdminPage() {
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const { expired, checking, setExpired } = useDiaryAdminSession();
  const [books, setBooks] = useState<DiaryNotebook[]>([]);
  const requestedBook = /^\d+$/.test(params.get("notebook") ?? "") ? Number(params.get("notebook")) : null;
  const bookID = books.find((book) => book.id === requestedBook)?.id ?? books[0]?.id ?? null;
  const [entries, setEntries] = useState<DiaryEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [revision, setRevision] = useState(0);
  const [settings, setSettings] = useState<DiaryNotebook | "new" | null>(null);
  useEffect(() => {
    let active = true;
    diaryAPI.adminBooks().then((result) => { if (active) setBooks(result.items); }).catch((failure) => { if (active) { setError(message(failure)); if (failure instanceof APIRequestError && failure.status === 401) setExpired(true); } }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [revision, setExpired]);
  useEffect(() => {
    if (!bookID || expired) return;
    let active = true;
    queueMicrotask(() => { if (active) { setLoading(true); setEntries([]); setError(""); } });
    loadDiaryEntries((offset) => diaryAPI.entries(bookID, { limit: 100, offset }), () => active).then((result) => { if (active) setEntries(result); }).catch((failure) => { if (active) { setError(message(failure)); if (failure instanceof APIRequestError && failure.status === 401) setExpired(true); } }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [bookID, revision, expired, setExpired]);
  const book = books.find((item) => item.id === bookID);
  const create = (date?: string) => { if (book && !book.archived) navigate(`/admin/diary/new?notebook=${book.id}${date ? `&date=${date}` : ""}`); else setSettings("new"); };
  if (expired) return <DiarySessionExpired />;
  if (checking) return <p role="status">正在验证管理员会话…</p>;
  return <section className={styles.page}>
    <header className={styles.pageHeader}><div><h1>日记随笔</h1><p>把今天，留在这里。</p></div><div className={styles.headerActions}><span className={styles.privacy}><LockKeyhole size={16} />{book?.public_enabled ? "密码查看" : "仅自己可见"}</span><button type="button" className={styles.iconButton} aria-label="日记本设置" onClick={() => setSettings(book ?? "new")}><Settings2 size={20} /></button><button className={styles.primary} onClick={() => create()} type="button"><Plus size={19} />记一篇</button></div></header>
    {books.length > 0 && <div className={styles.bookBar}><label className={styles.bookSelect}><BookOpen size={17} /><span className={styles.srOnly}>选择日记本</span><select aria-label="选择日记本" value={bookID ?? ""} onChange={(event) => setParams({ notebook: event.target.value })}>{books.map((item) => <option key={item.id} value={item.id}>{item.name}{item.archived ? "（已归档）" : ""}</option>)}</select></label><button className={styles.textButton} type="button" onClick={() => setSettings("new")}><Plus size={15} />新建日记本</button>{book?.public_enabled && <Link className={styles.textButton} to={`/zh/diary/${book.id}`} target="_blank">预览密码阅读页</Link>}</div>}
    {error && <div role="alert" className={styles.error}>{error}<button className={styles.textButton} type="button" onClick={() => setRevision((old) => old + 1)}>重试</button></div>}
    {loading ? <div className={styles.empty} role="status">正在加载日记…</div> : !books.length ? <div className={styles.empty}><BookOpen size={34} /><h2>从第一本日记开始</h2><p>文字、照片和声音，留住生活里的小片刻。</p><button className={styles.primary} type="button" onClick={() => setSettings("new")}>创建日记本</button></div> : <DiaryCollection key={bookID} entries={entries} assetURL={(id) => diaryAPI.assetURL(id)} onOpen={(entry) => navigate(`/admin/diary/entries/${entry.id}`)} onCreate={book?.archived ? undefined : create} />}
    {settings && <NotebookSettings notebook={settings === "new" ? undefined : settings} onClose={() => setSettings(null)} onSaved={(saved) => { setSettings(null); setBooks((old) => old.some((item) => item.id === saved.id) ? old.map((item) => item.id === saved.id ? saved : item) : [...old, saved]); setParams({ notebook: String(saved.id) }); setRevision((old) => old + 1); }} onDeleted={() => { setSettings(null); setParams({}); setRevision((old) => old + 1); }} onExpired={() => setExpired(true)} />}
  </section>;
}

export function DiarySessionExpired() { return <section className={styles.empty}><LockKeyhole size={32} /><h1>管理员登录已过期</h1><p>日记内容已隐藏，请重新登录后继续。</p><a className={styles.primary} href="/admin/login" target="_blank" rel="noreferrer">重新登录后台</a><button className={styles.button} type="button" onClick={() => window.location.reload()}>我已登录，重新加载</button></section>; }

function NotebookSettings({ notebook, onClose, onSaved, onDeleted, onExpired }: { notebook?: DiaryNotebook; onClose: () => void; onSaved: (value: DiaryNotebook) => void; onDeleted: () => void; onExpired: () => void }) {
  const [input, setInput] = useState<DiaryNotebookInput>({ name: notebook?.name ?? "日常", public_title: notebook?.public_title ?? "", cover_color: notebook?.cover_color ?? "#789888", paper: "plain", public_enabled: notebook?.public_enabled ?? false, archived: notebook?.archived ?? false, version: notebook?.version });
  const [password, setPassword] = useState("");
  const [clearPassword, setClearPassword] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const hasPassword = !clearPassword && (!!notebook?.has_password || new TextEncoder().encode(password).length >= 8);
  function change<K extends keyof DiaryNotebookInput>(key: K, value: DiaryNotebookInput[K]) { setInput((old) => ({ ...old, [key]: value })); }
  async function submit(event: FormEvent) {
    event.preventDefault(); setBusy(true); setError("");
    try {
      const bytes = new TextEncoder().encode(password).length;
      if (password && (bytes < 8 || bytes > 72)) throw new Error("查看密码需为 8–72 字节（中文通常每字 3 字节）。");
      const body = { ...input, ...(password ? { password } : {}), ...(clearPassword ? { clear_password: true } : {}) };
      onSaved(notebook ? await diaryAPI.updateBook(notebook.id, body) : await diaryAPI.createBook(body));
      setPassword("");
    } catch (failure) { setError(message(failure)); if (failure instanceof APIRequestError && failure.status === 401) onExpired(); } finally { setBusy(false); }
  }
  return <DiaryDialog title={notebook ? "日记本设置" : "新建日记本"} onClose={() => { if (!busy) onClose(); }}><form onSubmit={(event) => void submit(event)} className={styles.form}>
    {error && <p className={styles.error} role="alert">{error}</p>}
    <label>日记本名称<input required maxLength={100} value={input.name} onChange={(event) => change("name", event.target.value)} /></label>
    <p className={styles.muted}>默认仅后台管理员可见。图片、语音和视频跟随本日记本的查看权限。</p>
    <hr /><h3>前台密码阅读</h3><label>{notebook?.has_password ? "更换查看密码（留空则保留）" : "设置查看密码"}<input type="password" autoComplete="new-password" value={password} onChange={(event) => { setPassword(event.target.value); setClearPassword(false); }} placeholder="8–72 字节" /></label>
    <p className={styles.muted}>更换密码或关闭展示，旧的解锁凭证立即失效。</p>
    {notebook?.has_password && <label className={styles.check}><input type="checkbox" checked={clearPassword} onChange={(event) => { setClearPassword(event.target.checked); setPassword(""); if (event.target.checked) change("public_enabled", false); }} />清除密码并关闭前台展示</label>}
    <label>可公开的本名<input maxLength={100} required={input.public_enabled} value={input.public_title} onChange={(event) => change("public_title", event.target.value)} placeholder="目录中只展示此名称，不展示正文和附件" /></label>
    <label className={styles.check}><input type="checkbox" disabled={!hasPassword || input.archived} checked={input.public_enabled} onChange={(event) => change("public_enabled", event.target.checked)} />开启前台展示，访客输入密码后只读查看</label>
    {!hasPassword && <p className={styles.muted}>设置密码后才能开启。后台管理不需要再次输入此密码。</p>}
    {notebook && <label className={styles.check}><input type="checkbox" checked={input.archived} onChange={(event) => { change("archived", event.target.checked); if (event.target.checked) change("public_enabled", false); }} />归档并关闭前台展示</label>}
    <div className={styles.actions}><button className={styles.primary} disabled={busy} type="submit">{busy ? "正在保存…" : "保存设置"}</button><button className={styles.button} disabled={busy} type="button" onClick={onClose}>取消</button>{notebook && <button className={styles.danger} disabled={busy} type="button" onClick={async () => { if (!window.confirm("删除这个空日记本？本内已删除的日记及附件会被永久清理，无法恢复。仍有日记的本子不能删除。")) return; setBusy(true); try { await diaryAPI.deleteBook(notebook.id); onDeleted(); } catch (failure) { setError(message(failure)); } finally { setBusy(false); } }}>删除空本</button>}</div>
  </form></DiaryDialog>;
}
