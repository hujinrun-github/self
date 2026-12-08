import { useEffect, useRef, type ReactNode } from "react";
import { X } from "lucide-react";
import styles from "./Diary.module.css";

export function DiaryDialog({ title, children, onClose, sheet = false }: { title: string; children: ReactNode; onClose: () => void; sheet?: boolean }) {
  const root = useRef<HTMLElement>(null);
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    root.current?.querySelector<HTMLElement>("input, button, textarea, select")?.focus();
    return () => { document.body.style.overflow = overflow; previous?.focus(); };
  }, []);
  return <div className={styles.backdrop} onClick={onClose}><section ref={root} className={sheet ? styles.sheet : styles.dialog} role="dialog" aria-modal="true" aria-label={title} onClick={(event) => event.stopPropagation()} onKeyDown={(event) => {
    if (event.key === "Escape") { event.preventDefault(); onClose(); }
    if (event.key === "Tab") {
      const controls = [...(root.current?.querySelectorAll<HTMLElement>('button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), a[href]') ?? [])];
      const first = controls[0], last = controls[controls.length - 1];
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
    }
  }}><header className={styles.dialogHeader}><h2>{title}</h2><button className={styles.iconButton} type="button" onClick={onClose} aria-label="关闭"><X size={20} /></button></header>{children}</section></div>;
}
