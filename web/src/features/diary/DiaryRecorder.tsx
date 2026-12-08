import { useEffect, useRef, useState } from "react";
import { Mic, Pause, Play, RotateCcw } from "lucide-react";
import { DiaryDialog } from "./DiaryDialog";
import { message } from "./helpers";
import styles from "./Diary.module.css";

export function DiaryRecorder({ onFile, onClose, onUpload }: { onFile: (file: File) => void; onClose: () => void; onUpload: () => void }) {
  const recorder = useRef<MediaRecorder | null>(null);
  const stream = useRef<MediaStream | null>(null);
  const chunks = useRef<Blob[]>([]);
  const alive = useRef(true);
  const request = useRef(0);
  const [state, setState] = useState<"ready" | "requesting" | "recording" | "paused" | "review">("ready");
  const [seconds, setSeconds] = useState(0);
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState("");
  const previewURL = useRef("");
  const previewAudio = useRef<HTMLAudioElement>(null);
  const [error, setError] = useState("");
  // The request ref is a permission-request generation, not a DOM ref.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { alive.current = true; return () => { alive.current = false; request.current++; if (recorder.current && recorder.current.state !== "inactive") recorder.current.stop(); stream.current?.getTracks().forEach((track) => track.stop()); if (previewURL.current) URL.revokeObjectURL(previewURL.current); }; }, []);
  useEffect(() => {
    const audio = previewAudio.current;
    if (!audio || !preview) return;
    audio.setAttribute("src", preview);
    return () => { audio.pause(); audio.removeAttribute("src"); audio.load(); };
  }, [preview]);
  useEffect(() => { if (state !== "recording") return; const timer = window.setInterval(() => setSeconds((old) => old + 1), 1000); return () => clearInterval(timer); }, [state]);
  async function start() {
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") { setError("当前浏览器无法录音，请上传语音文件。录音需要 HTTPS 或本机安全连接。"); return; }
    setError(""); setState("requesting");
    const generation = ++request.current;
    try {
      const input = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (!alive.current || generation !== request.current) { input.getTracks().forEach((track) => track.stop()); return; }
      stream.current = input;
      const mime = ["audio/mp4", "audio/webm;codecs=opus", "audio/webm", "audio/ogg;codecs=opus"].find((value) => MediaRecorder.isTypeSupported(value));
      const device = new MediaRecorder(input, mime ? { mimeType: mime } : undefined);
      recorder.current = device; chunks.current = []; setSeconds(0); setFile(null);
      let bytes = 0;
      device.ondataavailable = (event) => { if (event.data.size) { chunks.current.push(event.data); bytes += event.data.size; if (bytes > 30 * 1024 * 1024 && device.state !== "inactive") device.stop(); } };
      device.onstop = () => {
        input.getTracks().forEach((track) => track.stop());
        if (!alive.current || generation !== request.current) return;
        const type = device.mimeType || chunks.current[0]?.type || "audio/webm";
        const extension = type.includes("mp4") ? "m4a" : type.includes("ogg") ? "ogg" : "webm";
        const recorded = new File(chunks.current, `语音-${Date.now()}.${extension}`, { type });
        if (recorded.size === 0) { setError("没有录到声音，请重试。"); setState("ready"); return; }
        if (recorded.size > 30 * 1024 * 1024) { setError("录音超过 30 MB，请录制较短的片段。"); setState("ready"); return; }
        if (previewURL.current) URL.revokeObjectURL(previewURL.current);
        previewURL.current = URL.createObjectURL(recorded); setPreview(previewURL.current);
        setFile(recorded); setState("review");
      };
      device.onerror = () => { if (alive.current) { setError("录音中断，请重试或上传语音文件。"); setState("ready"); } input.getTracks().forEach((track) => track.stop()); };
      device.start(1000); setState("recording");
    } catch (failure) { stream.current?.getTracks().forEach((track) => track.stop()); stream.current = null; recorder.current = null; if (alive.current && generation === request.current) { setError(failure instanceof DOMException && failure.name === "NotAllowedError" ? "没有获得麦克风权限，也可以直接上传语音文件。" : message(failure)); setState("ready"); } }
  }
  return <DiaryDialog title="记录一段声音" onClose={onClose} sheet><div className={styles.recording}>
    <p className={styles.muted}>{state === "review" ? "先听一听，满意后添加到日记。" : "说下此刻的想法，声音也会随日记一起加锁。"}</p>
    {error && <p className={styles.error} role="alert">{error}</p>}
    <div className={styles.recordTimer} role="status"><Mic size={22} color={state === "recording" ? "#b44242" : undefined} />{String(Math.floor(seconds / 60)).padStart(2, "0")}:{String(seconds % 60).padStart(2, "0")}{state === "paused" && <small>已暂停</small>}</div>
    {state === "review" && preview && <audio ref={previewAudio} className={styles.recordPreview} src={preview} controls preload="metadata" />}
    <div className={styles.actions}>
      {(state === "ready" || state === "requesting") && <button className={styles.primary} type="button" disabled={state === "requesting"} onClick={() => void start()}><Mic size={18} />{state === "requesting" ? "正在请求麦克风…" : "开始录音"}</button>}
      {(state === "recording" || state === "paused") && <><button className={styles.button} type="button" onClick={() => { if (state === "recording" && recorder.current?.state === "recording") { recorder.current.pause(); setState("paused"); } else if (recorder.current?.state === "paused") { recorder.current.resume(); setState("recording"); } }}>{state === "recording" ? <Pause size={17} /> : <Play size={17} />}{state === "recording" ? "暂停" : "继续"}</button><button className={styles.primary} type="button" onClick={() => { if (recorder.current && recorder.current.state !== "inactive") recorder.current.stop(); }}>完成录音</button></>}
      {state === "review" && <><button className={styles.button} type="button" onClick={() => { setFile(null); setPreview(""); setState("ready"); }}><RotateCcw size={16} />重录</button><button className={styles.primary} type="button" onClick={() => { if (file) onFile(file); }}>添加到日记</button></>}
    </div><button className={styles.textButton} type="button" onClick={onUpload}>上传语音文件</button>
  </div></DiaryDialog>;
}
