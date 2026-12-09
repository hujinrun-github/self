import { useMemo, useState } from "react";
import { CalendarDays, ChevronLeft, ChevronRight, PenLine, Search } from "lucide-react";
import { dateLabel, localDate } from "./helpers";
import { DiaryMedia } from "./DiaryMedia";
import { ProseText } from "../../components/ProseText";
import type { DiaryEntry } from "./types";
import styles from "./Diary.module.css";

export function DiaryCollection({ entries, assetURL, onOpen, onCreate }: { entries: DiaryEntry[]; assetURL: (id: number) => string; onOpen: (entry: DiaryEntry) => void; onCreate?: (date: string) => void }) {
  const [view, setView] = useState<"timeline" | "calendar">("timeline");
  const [search, setSearch] = useState("");
  const [month, setMonth] = useState(() => localDate().slice(0, 7));
  const [day, setDay] = useState(localDate);
  const today = localDate();
  const filtered = useMemo(() => entries.filter((entry) => `${entry.title}\n${entry.body}`.toLocaleLowerCase().includes(search.toLocaleLowerCase())).sort((a, b) => b.entry_date.localeCompare(a.entry_date) || b.id - a.id), [entries, search]);
  const visible = view === "calendar" ? filtered.filter((entry) => entry.entry_date === day) : filtered;
  const groups = new Map<string, DiaryEntry[]>();
  visible.forEach((entry) => groups.set(entry.entry_date, [...(groups.get(entry.entry_date) ?? []), entry]));
  return <>
    <div className={styles.collectionTools}>
      <div className={styles.tabs} aria-label="记录视图"><button type="button" aria-pressed={view === "timeline"} onClick={() => setView("timeline")}>时间流</button><button type="button" aria-pressed={view === "calendar"} onClick={() => setView("calendar")}>月历</button></div>
      <label className={styles.search}><Search size={18} /><span className={styles.srOnly}>搜索日记</span><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="搜索日记" /></label>
    </div>
    <div className={view === "calendar" ? styles.calendarLayout : styles.timelineLayout}>
      {view === "calendar" && <DiaryCalendar month={month} selected={day} dates={filtered.map((entry) => entry.entry_date)} onMonth={setMonth} onSelect={setDay} />}
      <div className={styles.timeline}>
        {view === "calendar" && <div className={styles.dayHeading}><h2>{dateLabel(day)}</h2>{onCreate && <button className={styles.button} onClick={() => onCreate(day)} type="button"><PenLine size={16} />补记这一天</button>}</div>}
        {!visible.length ? <div className={styles.empty}><PenLine size={30} /><h2>{search ? "没有找到这段记忆" : view === "calendar" ? "这一天，还没有记录" : "把今天，留在这里。"}</h2><p>{search ? "换个关键词再找找。" : "一句话、一张照片，或一段声音，都值得留下。"}</p>{onCreate && <button className={styles.primary} type="button" onClick={() => onCreate(view === "calendar" ? day : today)}>记一篇</button>}</div> : [...groups].map(([date, items]) => <section className={styles.dateGroup} key={date}>
          {view === "timeline" && <h2>{date === today ? "今天 · " : ""}{dateLabel(date)}</h2>}
          {items.map((entry) => <article className={styles.timelineEntry} key={entry.id}>
            <time className={styles.entryTime} dateTime={entry.created_at}>{new Date(entry.created_at).toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit", hour12: false })}</time>
            <div className={styles.entryContent}><button className={styles.entryTitle} type="button" onClick={() => onOpen(entry)}>{entry.title || "无题随笔"}</button><p className={`${styles.excerpt} ${/(?:^|\r?\n)\u3000{2}/.test(entry.body) ? styles.excerptIndented : ""}`}><ProseText value={entry.body} textStyles={entry.text_styles?.body} /></p><DiaryMedia attachments={entry.attachments.slice(0, 2)} assetURL={assetURL} />{entry.attachments.length > 2 && <button type="button" className={styles.textButton} onClick={() => onOpen(entry)}>查看全部 {entry.attachments.length} 个附件</button>}</div>
          </article>)}
        </section>)}
      </div>
      {view === "timeline" && <aside className={styles.weekAside}><h3>{new Date(`${month}-01T12:00:00`).toLocaleDateString("zh-CN", { year: "numeric", month: "long" })}</h3><DiaryCalendar compact month={month} selected={day} dates={filtered.map((entry) => entry.entry_date)} onMonth={setMonth} onSelect={(date) => { setDay(date); setView("calendar"); }} /><button className={styles.button} type="button" onClick={() => { setMonth(today.slice(0, 7)); setDay(today); setView("calendar"); }}><CalendarDays size={17} />回到今天</button></aside>}
    </div>
  </>;
}

export function DiaryCalendar({ month, selected, dates, onMonth, onSelect, compact = false }: { month: string; selected: string; dates: string[]; onMonth: (value: string) => void; onSelect: (value: string) => void; compact?: boolean }) {
  const first = new Date(`${month}-01T12:00:00`);
  const start = (first.getDay() + 6) % 7;
  const length = new Date(first.getFullYear(), first.getMonth() + 1, 0).getDate();
  const recorded = new Set(dates);
  const today = localDate();
  const change = (offset: number) => onMonth(localDate(new Date(first.getFullYear(), first.getMonth() + offset, 1)).slice(0, 7));
  const selectedDate = new Date(`${selected}T12:00:00`);
  const weekStart = new Date(selectedDate); weekStart.setDate(selectedDate.getDate() - (selectedDate.getDay() + 6) % 7);
  return <div className={compact ? styles.compactCalendar : styles.calendar}>
    {!compact && <div className={styles.calendarHeader}><button className={styles.iconButton} onClick={() => change(-1)} aria-label="上个月" type="button"><ChevronLeft size={18} /></button><strong>{first.toLocaleDateString("zh-CN", { year: "numeric", month: "long" })}</strong><button className={styles.iconButton} onClick={() => change(1)} aria-label="下个月" type="button"><ChevronRight size={18} /></button></div>}
    <div className={styles.calendarGrid}>{["一", "二", "三", "四", "五", "六", "日"].map((text) => <span className={styles.weekday} key={text}>{text}</span>)}
      {compact ? Array.from({ length: 7 }, (_, index) => { const date = new Date(weekStart); date.setDate(weekStart.getDate() + index); const value = localDate(date); return <button className={styles.calendarDay} type="button" key={value} aria-label={value} aria-pressed={value === selected} data-recorded={recorded.has(value)} onClick={() => { onMonth(value.slice(0, 7)); onSelect(value); }}>{date.getDate()}</button>; }) : <>{Array.from({ length: start }, (_, index) => <span key={`blank-${index}`} />)}{Array.from({ length }, (_, index) => { const value = `${month}-${String(index + 1).padStart(2, "0")}`; return <button className={styles.calendarDay} type="button" key={value} aria-label={`${value}${recorded.has(value) ? " 有记录" : ""}`} aria-current={value === today ? "date" : undefined} aria-pressed={value === selected} data-recorded={recorded.has(value)} onClick={() => onSelect(value)}>{index + 1}</button>; })}</>}
    </div>
  </div>;
}
