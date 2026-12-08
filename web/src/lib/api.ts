import type { APIError } from "./types";

let csrfToken = "";
let csrfRefresh: Promise<boolean> | undefined;

export class APIRequestError extends Error {
  readonly status: number;
  fields?: Record<string, string>;

  constructor(status: number, payload: APIError) {
    super(payload.error.message);
    this.name = "APIRequestError";
    this.status = status;
    this.fields = payload.error.fields;
  }
}

export function setCSRFToken(token: string) {
  csrfToken = token;
}

/** Progress uploads and JSON writes share the same rotating session token. */
export function getCSRFToken() {
  return csrfToken;
}

export async function apiFetch<T>(
  path: string,
  init: RequestInit = {},
): Promise<T> {
  const method = (init.method ?? "GET").toUpperCase();
  const attemptedCSRFToken = csrfToken;
  const response = await fetchWithAdminHeaders(path, method, init);
  if (response.ok) {
    return responseBody<T>(response);
  }

  const payload = (await response.json()) as APIError;
  if (shouldRefreshCSRF(path, method, response.status, payload) && (await refreshCSRFToken(attemptedCSRFToken))) {
    const retryResponse = await fetchWithAdminHeaders(path, method, init);
    if (retryResponse.ok) {
      return responseBody<T>(retryResponse);
    }
    throw new APIRequestError(retryResponse.status, (await retryResponse.json()) as APIError);
  }

  throw new APIRequestError(response.status, payload);
}

function fetchWithAdminHeaders(path: string, method: string, init: RequestInit) {
  const headers = new Headers(init.headers);
  if (init.body && !(init.body instanceof FormData) && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }
  if (isUnsafe(method) && path.startsWith("/api/admin") && csrfToken) {
    headers.set("X-CSRF-Token", csrfToken);
  }
  return fetch(path, {
    ...init,
    method,
    headers,
    credentials: "include",
  });
}

async function responseBody<T>(response: Response): Promise<T> {
  if (response.status === 204) {
    return undefined as T;
  }
  return (await response.json()) as T;
}

function shouldRefreshCSRF(path: string, method: string, status: number, payload: APIError) {
  return (
    status === 403 &&
    isUnsafe(method) &&
    path.startsWith("/api/admin") &&
    payload.error.code === "forbidden" &&
    payload.error.message === "Invalid CSRF token"
  );
}

export async function refreshCSRFToken(rejectedToken = csrfToken): Promise<boolean> {
  // Another in-flight request may already have refreshed the rejected token.
  if (csrfToken && csrfToken !== rejectedToken) return true;
  if (csrfRefresh) return csrfRefresh;
  csrfRefresh = requestCSRFToken();
  try {
    return await csrfRefresh;
  } finally {
    csrfRefresh = undefined;
  }
}

async function requestCSRFToken() {
  try {
    const response = await fetch("/api/admin/csrf", { credentials: "include" });
    if (!response.ok) {
      return false;
    }
    const payload = (await response.json()) as { csrf_token?: string };
    if (!payload.csrf_token) {
      return false;
    }
    setCSRFToken(payload.csrf_token);
    return true;
  } catch {
    return false;
  }
}

function isUnsafe(method: string) {
  return !["GET", "HEAD", "OPTIONS"].includes(method);
}
