import { useEffect, useRef } from "react";
import type { DiaryAttachment } from "./types";
import styles from "./Diary.module.css";

export function DiaryMedia({ attachments, assetURL, onRemove }: { attachments: DiaryAttachment[]; assetURL: (id: number) => string; onRemove?: (id: number) => void }) {
  return <div className={styles.mediaList}>{attachments.map((attachment) => <DiaryMediaItem key={attachment.asset_id} attachment={attachment} url={assetURL(attachment.asset_id)} onRemove={onRemove} />)}</div>;
}
function DiaryMediaItem({ attachment, url, onRemove }: { attachment: DiaryAttachment; url: string; onRemove?: (id: number) => void }) {
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const element = root.current;
    element?.querySelectorAll("audio, video").forEach((item) => item.setAttribute("src", url));
    return () => {
      element?.querySelectorAll("audio, video").forEach((item) => {
        const media = item as HTMLMediaElement;
        media.pause(); media.removeAttribute("src"); media.load();
      });
    };
  }, [url]);
  return <div ref={root}><figure className={styles.media}>
    {attachment.kind === "image" ? <a href={url} target="_blank" rel="noreferrer" aria-label={`查看图片 ${attachment.file_name}`}><img src={url} alt={attachment.file_name} loading="lazy" /></a> : attachment.kind === "audio" ? <audio src={url} controls preload="none" aria-label={attachment.file_name} /> : <video src={url} controls preload="metadata" playsInline aria-label={attachment.file_name} />}
    {onRemove && <button type="button" className={styles.removeMedia} onClick={() => onRemove(attachment.asset_id)} aria-label={`移除 ${attachment.file_name}`}>移除</button>}
  </figure></div>;
}
