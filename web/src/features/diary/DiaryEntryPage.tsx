import { useCallback, useEffect, useRef, useState } from "react";
import { Link, useBlocker, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { ArrowLeft, Check, ImagePlus, LockKeyhole, Mic, RefreshCw, Trash2, Video, X } from "lucide-react";
import { ProseEditor } from "../../components/ProseEditor";
import { APIRequestError } from "../../lib/api";
import { diaryAPI, uploadDiaryAsset, uploadLimits } from "./api";
import { DiarySessionExpired } from "./DiaryAdminPage";
import { DiaryDialog } from "./DiaryDialog";
import { DiaryMedia } from "./DiaryMedia";
import { DiaryRecorder } from "./DiaryRecorder";
import { localDate, message } from "./helpers";
import { useDiaryAdminSession } from "./useDiaryAdminSession";
import type { DiaryAttachment, DiaryInput, DiaryNotebook } from "./types";
import styles from "./Diary.module.css";

type Upload = { id: string; file: File; kind: DiaryAttachment["kind"]; progress: number; error: string; status: "uploading" | "failed"; controller: AbortController };
const blank = (date: string): DiaryInput => ({ title: "", body: "", text_styles: {}, entry_date: /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : localDate(), attachments: [] });

export function DiaryEntryPage() {
  const { entryId } = useParams();
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const { expired, checking, setExpired } = useDiaryAdminSession();
  const [draft, setDraft] = useState<DiaryInput>(() => blank(params.get("date") ?? ""));
  const draftRef = useRef(draft);
  const record = useRef({ id: 0, book: 0, version: 0, ready: false });
  const revisionRef = useRef(0), savedRef = useRef(0);
  const [revision, setRevision] = useState(0), [savedRevision, setSavedRevision] = useState(0);
  const [recordID, setRecordID] = useState(Number(entryId) || 0);
  const [book, setBook] = useState<DiaryNotebook | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [savedAt, setSavedAt] = useState("");
  const [error, setError] = useState("");
  const [conflict, setConflict] = useState(false);
  const [uploads, setUploads] = useState<Upload[]>([]);
  const uploadsRef = useRef(new Map<string, Upload>());
  const [recording, setRecording] = useState(false);
  const [pendingSignOut, setPendingSignOut] = useState<{ proceed: () => Promise<void> } | null>(null);
  const allowLeave = useRef(false);
  const blockedRef = useRef(false);
  const alive = useRef(true);
  const flight = useRef<Promise<boolean> | null>(null);
  const uploadQueue = useRef<Promise<void>>(Promise.resolve());
  const imageInput = useRef<HTMLInputElement>(null), audioInput = useRef<HTMLInputElement>(null), videoInput = useRef<HTMLInputElement>(null);
  const dirty = revision > savedRevision;
  const pending = uploads.length > 0 || recording;
  const blocker = useBlocker(({ currentLocation, nextLocation }) => !allowLeave.current && (revisionRef.current > savedRef.current || uploadsRef.current.size > 0 || recording) && currentLocation.pathname !== nextLocation.pathname && nextLocation.pathname !== `/admin/diary/entries/${record.current.id}`);
  const listURL = book ? `/admin/diary?notebook=${book.id}` : "/admin/diary";

  function update(value: Partial<DiaryInput>) {
    draftRef.current = { ...draftRef.current, ...value };
    setDraft(draftRef.current); revisionRef.current++; setRevision(revisionRef.current);
    setError("");
  }
  useEffect(() => {
    alive.current = true;
    const activeUploads = uploadsRef.current;
    return () => { alive.current = false; activeUploads.forEach((upload) => upload.controller.abort()); activeUploads.clear(); };
  }, []);
  useEffect(() => {
    if (entryId && Number(entryId) === record.current.id) return;
    let active = true;
    Promise.all([diaryAPI.adminBooks(), entryId ? diaryAPI.entry(Number(entryId)) : Promise.resolve(null)]).then(([result, entry]) => {
      if (!active) return;
      const selected = result.items.find((item) => item.id === (entry?.notebook_id ?? Number(params.get("notebook")))) ?? result.items.find((item) => !item.archived);
      if (!selected) throw new Error("请先创建一本日记本，再开始记录。");
      record.current = { id: entry?.id ?? 0, book: selected.id, version: entry?.version ?? 0, ready: true };
      setBook(selected); setRecordID(entry?.id ?? 0);
      if (entry) { const input = { title: entry.title, body: entry.body, text_styles: entry.text_styles ?? {}, entry_date: entry.entry_date, attachments: entry.attachments }; draftRef.current = input; setDraft(input); }
      revisionRef.current = 0; savedRef.current = 0; setRevision(0); setSavedRevision(0);
    }).catch((failure) => { if (active) { setError(message(failure)); if (failure instanceof APIRequestError && failure.status === 401) setExpired(true); } }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [entryId, params, setExpired]);
  useEffect(() => {
    blockedRef.current = expired || checking;
    if (expired || checking) {
      uploadsRef.current.forEach((upload) => upload.controller.abort());
      queueMicrotask(() => { if (!alive.current) return; if (recording) { setError("录音已中断，请重新录制或上传语音文件。"); setRecording(false); } if (expired) setUploads((old) => old.map((upload) => ({ ...upload, status: "failed", error: "会话已过期，请重新登录后上传。" }))); });
    }
  }, [expired, checking, recording]);

  const save = useCallback(async (): Promise<boolean> => {
    if (flight.current) return flight.current;
    if (!record.current.ready || blockedRef.current) return false;
    // A no-op save must not leave a synchronously resolved promise in flight.
    if (savedRef.current >= revisionRef.current) return true;
    if (!draftRef.current.title.trim() && !draftRef.current.body.trim() && !draftRef.current.attachments.length) {
      if (record.current.id) { setError("这篇日记已清空。请写下一点内容，或使用删除按钮移除记录。"); return false; }
      return true;
    }
    const work = async () => {
      setSaving(true); setError("");
      try {
        while (savedRef.current < revisionRef.current) {
          if (blockedRef.current || !alive.current) return false;
          const version = revisionRef.current;
          const input = { ...draftRef.current, version: record.current.version || undefined };
          const result = record.current.id ? await diaryAPI.saveEntry(record.current.id, input) : await diaryAPI.createEntry(record.current.book, input);
          if (!alive.current) return false;
          const wasNew = !record.current.id;
          record.current.id = result.id; setRecordID(result.id); record.current.version = result.version;
          savedRef.current = version; setSavedRevision(version); setSavedAt(new Date(result.updated_at).toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit" }));
          if (wasNew) navigate(`/admin/diary/entries/${result.id}`, { replace: true });
        }
        return true;
      } catch (failure) {
        if (!alive.current) return false;
        if (failure instanceof APIRequestError && failure.status === 401) setExpired(true);
        if (failure instanceof APIRequestError && failure.status === 409) { setConflict(true); setError("其他设备已更新这篇日记。你的修改仍保留在当前页，请另存副本或载入最新版本。"); }
        else setError(navigator.onLine ? message(failure) : "离线，修改暂未同步。请保持页面打开，联网后重试。");
        return false;
      } finally { if (alive.current) setSaving(false); flight.current = null; }
    };
    flight.current = work(); return flight.current;
  }, [navigate, setExpired]);
  useEffect(() => {
    if (!dirty || loading || conflict || expired || checking) return;
    const timer = window.setTimeout(() => { void save(); }, 900);
    return () => window.clearTimeout(timer);
  }, [revision, dirty, loading, conflict, expired, checking, save]);
  useEffect(() => {
    const before = (event: BeforeUnloadEvent) => { if (!allowLeave.current && (revisionRef.current > savedRef.current || uploadsRef.current.size || recording)) { event.preventDefault(); event.returnValue = ""; } };
    const online = () => { if (!conflict) void save(); };
    window.addEventListener("beforeunload", before); window.addEventListener("online", online);
    return () => { window.removeEventListener("beforeunload", before); window.removeEventListener("online", online); };
  }, [recording, conflict, save]);
  useEffect(() => {
    const beforeSignOut = (event: Event) => {
      if (!(event instanceof CustomEvent) || typeof event.detail?.proceed !== "function" || !(revisionRef.current > savedRef.current || uploadsRef.current.size || recording)) return;
      event.preventDefault();
      setPendingSignOut({ proceed: event.detail.proceed });
    };
    window.addEventListener("portfolio:before-sign-out", beforeSignOut);
    return () => window.removeEventListener("portfolio:before-sign-out", beforeSignOut);
  }, [recording]);

  async function uploadFile(file: File, kind: DiaryAttachment["kind"], retryID?: string) {
    if (file.size > uploadLimits[kind] * 1024 * 1024) { setError(`${kind === "image" ? "图片" : kind === "audio" ? "语音" : "视频"}最大 ${uploadLimits[kind]} MB，请选择较小的文件。`); return; }
    if (!record.current.ready || blockedRef.current) return;
    const id = retryID ?? crypto.randomUUID();
    const upload: Upload = { id, file, kind, progress: 0, status: "uploading", error: "", controller: new AbortController() };
    uploadsRef.current.set(id, upload); setUploads([...uploadsRef.current.values()]);
    const previous = uploadQueue.current;
    let release!: () => void;
    uploadQueue.current = new Promise<void>((resolve) => { release = resolve; });
    await previous;
    try {
      if (!alive.current || blockedRef.current || upload.controller.signal.aborted || uploadsRef.current.get(id) !== upload) return;
      const asset = await uploadDiaryAsset(record.current.book, file, upload.controller.signal, (progress) => { if (alive.current && uploadsRef.current.get(id) === upload) { upload.progress = progress; setUploads([...uploadsRef.current.values()]); } });
      if (!alive.current || blockedRef.current || uploadsRef.current.get(id) !== upload) return;
      const actualKind = asset.mime_type.startsWith("image/") ? "image" : asset.mime_type.startsWith("audio/") ? "audio" : "video";
      update({ attachments: [...draftRef.current.attachments, { asset_id: asset.id, kind: actualKind, file_name: asset.file_name }] });
      uploadsRef.current.delete(id); setUploads([...uploadsRef.current.values()]);
    } catch (failure) {
      if (!alive.current || uploadsRef.current.get(id) !== upload) return;
      upload.status = "failed"; upload.error = failure instanceof DOMException && failure.name === "AbortError" ? "上传已暂停，请重试。" : message(failure);
      setUploads([...uploadsRef.current.values()]);
      if (failure instanceof APIRequestError && failure.status === 401) setExpired(true);
    } finally { release(); }
  }
  function cancelUpload(id: string) { const upload = uploadsRef.current.get(id); uploadsRef.current.delete(id); upload?.controller.abort(); setUploads([...uploadsRef.current.values()]); }
  async function complete() { if (pending) return; if (await save()) navigate(listURL); }
  async function finishLeaving() {
    if (pendingSignOut) {
      allowLeave.current = true; blockedRef.current = true;
      uploadsRef.current.forEach((upload) => upload.controller.abort()); uploadsRef.current.clear(); setUploads([]); setRecording(false);
      const proceed = pendingSignOut.proceed; setPendingSignOut(null); await proceed();
    } else if (blocker.state === "blocked") blocker.proceed();
  }
  function cancelLeaving() { setPendingSignOut(null); if (blocker.state === "blocked") blocker.reset(); }
  if (expired) return <DiarySessionExpired />;
  if (checking || loading) return <p role="status">正在加载日记…</p>;
  return <section className={styles.editorPage}>
    <header className={styles.editorHeader}><Link to={listURL} className={styles.back}><ArrowLeft size={18} /><span>写日记</span></Link><div className={styles.actions}>{recordID > 0 && <button type="button" className={styles.iconButton} aria-label="删除日记" disabled={saving || pending} onClick={async () => { if (!window.confirm("删除这篇日记及其中的记录？")) return; try { await diaryAPI.deleteEntry(record.current.id); savedRef.current = revisionRef.current; setSavedRevision(revisionRef.current); navigate(listURL); } catch (failure) { setError(message(failure)); } }}><Trash2 size={18} /></button>}<button className={styles.primary} disabled={saving || pending || conflict || !book} type="button" onClick={() => void complete()}>{saving ? "保存中…" : "完成"}</button></div></header>
    <div className={styles.saveStatus} role="status"><LockKeyhole size={14} />{book?.public_enabled ? "密码查看" : "仅自己可见"}<span>·</span>{uploads.length ? `${dirty ? "正在保存文字" : "文字已保存"} · ${uploads.length} 个附件${uploads.some((item) => item.status === "failed") ? "待重试" : "上传中"}` : saving ? "正在保存…" : dirty ? "尚未同步" : savedAt ? <><Check size={14} />已保存于 {savedAt}</> : "自动保存"}</div>
    {error && <div className={styles.error} role="alert">{error}{!conflict && book && <button className={styles.textButton} type="button" onClick={() => void save()}><RefreshCw size={15} />重试保存</button>}</div>}
    {conflict && <div className={styles.actions}><button type="button" className={styles.button} onClick={() => { record.current.id = 0; setRecordID(0); record.current.version = 0; savedRef.current = -1; setConflict(false); revisionRef.current++; setRevision(revisionRef.current); }}>另存副本</button><button type="button" className={styles.button} onClick={() => { if (window.confirm("放弃当前修改并载入服务器最新版本？")) window.location.reload(); }}>载入最新版本</button></div>}
    {book && <div className={styles.document}><label className={styles.dateInput}><span className={styles.srOnly}>日记日期</span><input type="date" aria-label="日记日期" required value={draft.entry_date} onChange={(event) => { if (event.target.value) update({ entry_date: event.target.value }); }} /><span>{book?.name}</span></label><input className={styles.titleInput} aria-label="标题（可选）" placeholder="标题（可选）" maxLength={200} value={draft.title} onChange={(event) => update({ title: event.target.value })} /><ProseEditor className={styles.bodyInput} aria-label="日记正文" placeholder="今天，有什么想记下来？" value={draft.body} textStyles={draft.text_styles?.body} maxLength={100000} onChange={(body, bodyStyles) => update({ body, text_styles: { ...draftRef.current.text_styles, body: bodyStyles } })} />
      <DiaryMedia attachments={draft.attachments} assetURL={(id) => diaryAPI.assetURL(id)} onRemove={(id) => update({ attachments: draftRef.current.attachments.filter((attachment) => attachment.asset_id !== id) })} />
      {uploads.map((upload) => <div className={styles.upload} key={upload.id}><span className={styles.uploadName}>{upload.file.name}</span><button className={styles.iconButton} type="button" onClick={() => cancelUpload(upload.id)} aria-label={`取消上传 ${upload.file.name}`}><X size={17} /></button>{upload.status === "failed" ? <><p role="alert">{upload.error}</p><button className={styles.button} type="button" onClick={() => void uploadFile(upload.file, upload.kind, upload.id)}>重新上传</button></> : <><progress aria-label={`上传 ${upload.file.name}`} value={upload.progress} max={100} /><small>{upload.progress < 100 ? `上传中 ${upload.progress}%` : "正在处理附件…"}</small></>}</div>)}
    </div>}
    {book && <div className={styles.attachmentToolbar} aria-label="添加附件"><button type="button" onClick={() => imageInput.current?.click()}><ImagePlus size={21} />图片</button><button type="button" onClick={() => setRecording(true)}><Mic size={21} />语音</button><button type="button" onClick={() => videoInput.current?.click()}><Video size={21} />视频</button></div>}
    <input className={styles.hidden} ref={imageInput} type="file" accept="image/jpeg,image/png,image/webp" multiple aria-label="上传日记图片" onChange={(event) => { [...(event.target.files ?? [])].forEach((file) => void uploadFile(file, "image")); event.target.value = ""; }} /><input className={styles.hidden} ref={audioInput} type="file" accept="audio/*,.m4a,.mp3,.wav,.ogg,.webm" aria-label="上传日记语音" onChange={(event) => { const file = event.target.files?.[0]; if (file) void uploadFile(file, "audio"); event.target.value = ""; }} /><input className={styles.hidden} ref={videoInput} type="file" accept="video/*,.mov,.mp4,.webm" aria-label="上传日记视频" onChange={(event) => { const file = event.target.files?.[0]; if (file) void uploadFile(file, "video"); event.target.value = ""; }} />
    {recording && <DiaryRecorder onClose={() => setRecording(false)} onFile={(file) => { setRecording(false); void uploadFile(file, "audio"); }} onUpload={() => { setRecording(false); audioInput.current?.click(); }} />}
    {(blocker.state === "blocked" || pendingSignOut) && <DiaryDialog title="还有内容未保存" onClose={cancelLeaving}><p>未同步的修改和附件只暂存在当前页，离开后可能丢失。</p><div className={styles.actions}><button className={styles.primary} type="button" disabled={pending || saving || conflict} onClick={async () => { if (await save()) await finishLeaving(); }}>{pendingSignOut ? "保存并退出登录" : "保存后离开"}</button><button className={styles.button} type="button" onClick={cancelLeaving}>继续记录</button><button className={styles.danger} type="button" onClick={() => void finishLeaving()}>{pendingSignOut ? "放弃修改并退出登录" : "放弃并离开"}</button></div>{pending && <p className={styles.muted}>请先完成录音，等待上传完成或取消失败附件。</p>}</DiaryDialog>}
  </section>;
}
