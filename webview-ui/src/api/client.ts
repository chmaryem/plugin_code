import { useSettingsStore } from "../store/settingsStore";
import { useAuthStore } from "../store/authStore";

function backendBase(): string {
  return useSettingsStore.getState().backendUrl.replace(/\/+$/, "");
}

export class ApiError extends Error {
  status: number;

  constructor(status: number, message: string) {
    super(message);
    this.name = "ApiError";
    this.status = status;
  }
}

async function doFetch(path: string, opts: RequestInit, token?: string): Promise<Response> {
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    ...((opts.headers as Record<string, string>) || {}),
  };

  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }

  return fetch(`${backendBase()}${path}`, { ...opts, headers });
}

/**
 * Central fetch wrapper.
 * - `auth = true` attaches the access token and, on a 401, transparently tries
 *   one refresh + retry before giving up (and clearing the session).
 */
export async function apiFetch<T>(path: string, opts: RequestInit = {}, auth = true): Promise<T> {
  const token = auth ? useAuthStore.getState().accessToken : undefined;
  let resp = await doFetch(path, opts, token);

  if (resp.status === 401 && auth && useAuthStore.getState().refreshToken) {
    const refreshed = await useAuthStore.getState().refresh();
    if (refreshed) {
      resp = await doFetch(path, opts, useAuthStore.getState().accessToken);
    }
  }

  if (!resp.ok) {
    let detail = `Request failed (${resp.status})`;
    try {
      const data = await resp.json();
      if (data?.detail) {
        detail = typeof data.detail === "string" ? data.detail : JSON.stringify(data.detail);
      }
    } catch {
      // Non-JSON error body — keep the generic message.
    }

    if (resp.status === 401 && auth) {
      useAuthStore.getState().clearSession();
    }

    throw new ApiError(resp.status, detail);
  }

  if (resp.status === 204) {
    return undefined as T;
  }

  return (await resp.json()) as T;
}