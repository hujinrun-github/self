import { afterEach, describe, expect, it, vi } from "vitest";

import { apiFetch, getCSRFToken, refreshCSRFToken, setCSRFToken } from "./api";

afterEach(() => {
  setCSRFToken("");
  vi.unstubAllGlobals();
});

const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), {
  status, headers: { "Content-Type": "application/json" },
});
const invalidCSRF = () => json({ error: { code: "forbidden", message: "Invalid CSRF token" } }, 403);

describe("shared CSRF for concurrent diary uploads and autosave", () => {
  it("refreshes once for simultaneous rejected writes, then retries both with the shared token", async () => {
    setCSRFToken("stale-token");
    let finishRefresh!: (response: Response) => void;
    const pendingRefresh = new Promise<Response>((resolve) => { finishRefresh = resolve; });
    let rotations = 0;
    const successfulPaths: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (path: string, init?: RequestInit) => {
      if (path === "/api/admin/csrf") { rotations++; return pendingRefresh; }
      if (new Headers(init?.headers).get("X-CSRF-Token") !== "new-token") return invalidCSRF();
      successfulPaths.push(path);
      return json({ saved: true });
    }));

    const writes = ["/api/admin/diary/entries/1", "/api/admin/diary/notebooks/2"].map((path) =>
      apiFetch<{ saved: boolean }>(path, { method: "PUT", body: "{}" }));
    await vi.waitFor(() => expect(rotations).toBe(1));
    finishRefresh(json({ csrf_token: "new-token" }));

    expect(await Promise.all(writes)).toEqual([{ saved: true }, { saved: true }]);
    expect(rotations).toBe(1);
    expect(successfulPaths).toHaveLength(2);
    expect(getCSRFToken()).toBe("new-token");
  });

  it("reuses a newer token when an older upload rejection arrives late", async () => {
    setCSRFToken("replacement-token");
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    expect(await refreshCSRFToken("rejected-old-token")).toBe(true);
    expect(getCSRFToken()).toBe("replacement-token");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("does not retry authorization failures as token refreshes", async () => {
    const fetchMock = vi.fn(async () => json({ error: { code: "unauthorized", message: "Authentication required" } }, 401));
    vi.stubGlobal("fetch", fetchMock);

    await expect(apiFetch("/api/admin/diary/entries/1", { method: "PUT", body: "{}" })).rejects.toMatchObject({ status: 401 });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
