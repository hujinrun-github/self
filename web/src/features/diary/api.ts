import { APIRequestError, apiFetch, getCSRFToken, refreshCSRFToken } from "../../lib/api";
import type { DiaryAsset, DiaryEntry, DiaryFilters, DiaryInput, DiaryList, DiaryNotebook, DiaryNotebookInput, DiaryPublicNotebook, DiarySession } from "./types";

const admin = "/api/admin/diary";
const site = "/api/site/diary";
function query(filters: DiaryFilters = {}) {
  const params = new URLSearchParams();
  Object.entries(filters).forEach(([key, value]) => { if (value !== undefined && value !== "") params.set(key, String(value)); });
  return params.size ? `?${params}` : "";
}
export const diaryAPI = {
  adminSession: () => apiFetch<{ expires_at: string; server_time: string }>(`${admin}/session`),
  adminBooks: () => apiFetch<{ items: DiaryNotebook[] }>(`${admin}/notebooks`),
  createBook: (input: DiaryNotebookInput) => apiFetch<DiaryNotebook>(`${admin}/notebooks`, { method: "POST", body: JSON.stringify(input) }),
  updateBook: (id: number, input: DiaryNotebookInput) => apiFetch<DiaryNotebook>(`${admin}/notebooks/${id}`, { method: "PUT", body: JSON.stringify(input) }),
  deleteBook: (id: number) => apiFetch<void>(`${admin}/notebooks/${id}`, { method: "DELETE" }),
  entries: (id: number, filters?: DiaryFilters) => apiFetch<DiaryList>(`${admin}/notebooks/${id}/entries${query(filters)}`),
  entry: (id: number) => apiFetch<DiaryEntry>(`${admin}/entries/${id}`),
  createEntry: (book: number, input: DiaryInput) => apiFetch<DiaryEntry>(`${admin}/notebooks/${book}/entries`, { method: "POST", body: JSON.stringify(input) }),
  saveEntry: (id: number, input: DiaryInput) => apiFetch<DiaryEntry>(`${admin}/entries/${id}`, { method: "PUT", body: JSON.stringify(input) }),
  deleteEntry: (id: number) => apiFetch<void>(`${admin}/entries/${id}`, { method: "DELETE" }),
  publicBooks: () => apiFetch<{ items: DiaryPublicNotebook[] }>(`${site}/notebooks`),
  publicSession: (id: number) => apiFetch<DiarySession>(`${site}/notebooks/${id}/session`),
  unlock: (id: number, password: string) => apiFetch<DiarySession>(`${site}/notebooks/${id}/unlock`, { method: "POST", body: JSON.stringify({ password }) }),
  lock: (id: number) => apiFetch<void>(`${site}/notebooks/${id}/lock`, { method: "POST" }),
  touch: (id: number) => apiFetch<DiarySession>(`${site}/notebooks/${id}/touch`, { method: "POST" }),
  publicEntries: (id: number, filters?: DiaryFilters) => apiFetch<DiaryList>(`${site}/notebooks/${id}/entries${query(filters)}`),
  publicEntry: (book: number, id: number) => apiFetch<DiaryEntry>(`${site}/notebooks/${book}/entries/${id}`),
  assetURL: (id: number, book?: number) => book === undefined ? `${admin}/assets/${id}` : `${site}/notebooks/${book}/assets/${id}`,
};

/** Load every page so a past month never silently loses records after page one. */
export async function loadDiaryEntries(fetchPage: (offset: number) => Promise<DiaryList>, active = () => true) {
  const items: DiaryEntry[] = [];
  let offset = 0;
  while (active()) {
    const page = await fetchPage(offset);
    if (!active()) return [];
    items.push(...page.items);
    offset += page.items.length;
    if (!page.items.length || offset >= page.total) break;
  }
  return items;
}

export const uploadLimits = { image: 20, audio: 30, video: 100 };
export async function uploadDiaryAsset(book: number, file: File, signal: AbortSignal, onProgress: (value: number) => void, retry = true): Promise<DiaryAsset> {
  if (!getCSRFToken() && !await refreshCSRFToken("")) throw new Error("管理员会话已过期，请重新登录。");
  const token = getCSRFToken();
  if (signal.aborted) throw new DOMException("Upload cancelled", "AbortError");
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    const cancel = () => xhr.abort();
    const cleanup = () => signal.removeEventListener("abort", cancel);
    xhr.open("POST", `${admin}/notebooks/${book}/assets`);
    xhr.withCredentials = true;
    xhr.setRequestHeader("X-CSRF-Token", token);
    xhr.upload.onprogress = (event) => { if (event.lengthComputable) onProgress(Math.round(event.loaded / event.total * 100)); };
    xhr.onload = () => {
      cleanup();
      try {
        const payload = JSON.parse(xhr.responseText);
        if (xhr.status >= 200 && xhr.status < 300) resolve(payload as DiaryAsset);
        else if (retry && xhr.status === 403 && payload.error?.code === "forbidden" && payload.error?.message === "Invalid CSRF token") {
          void refreshCSRFToken(token).then((refreshed) => {
            if (refreshed && !signal.aborted) return uploadDiaryAsset(book, file, signal, onProgress, false).then(resolve, reject);
            reject(new APIRequestError(xhr.status, payload));
          }, reject);
        } else reject(new APIRequestError(xhr.status, payload));
      } catch { reject(new Error("上传失败，请重试。")); }
    };
    xhr.onerror = () => { cleanup(); reject(new Error("网络连接中断，附件尚未保存，请重试。")); };
    xhr.onabort = () => { cleanup(); reject(new DOMException("Upload cancelled", "AbortError")); };
    signal.addEventListener("abort", cancel, { once: true });
    const form = new FormData(); form.append("file", file); xhr.send(form);
  });
}
