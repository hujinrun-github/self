import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { LockKeyhole } from "lucide-react";
import { diaryAPI } from "./api";
import type { DiaryPublicNotebook } from "./types";
import styles from "./Diary.module.css";

export function DiaryBookCards({ books, locale = "zh" }: { books: DiaryPublicNotebook[]; locale?: string }) {
  return <div className={styles.bookCards}>{books.map((book) => <Link key={book.id} to={`/${locale}/diary/${book.id}`} className={styles.bookCard}><span className={styles.lockRound}><LockKeyhole size={24} /></span><h2>{book.public_title}</h2><span>密码查看</span></Link>)}</div>;
}
export function DiaryHomeSection({ locale = "zh" }: { locale?: string }) {
  const [books, setBooks] = useState<DiaryPublicNotebook[]>([]);
  useEffect(() => { let active = true; diaryAPI.publicBooks().then((result) => { if (active) setBooks(Array.isArray(result.items) ? result.items : []); }).catch(() => {}); return () => { active = false; }; }, []);
  if (!books.length) return null;
  return <section className={styles.homeSection}><header className={styles.pageHeader}><div><h2>日记随笔</h2><p>日常的片刻，留给未来的自己。</p></div><Link className={styles.textButton} to={`/${locale}/diary`}>查看日记</Link></header><DiaryBookCards books={books} locale={locale} /></section>;
}
