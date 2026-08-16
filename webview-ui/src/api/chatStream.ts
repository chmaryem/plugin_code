import { useSettingsStore } from "../store/settingsStore";
import { useAuthStore } from "../store/authStore";

/**
 * SSE transport for POST /api/chat/dashboard/stream.
 *
 * The dashboard uses the RESTRICTED chat endpoint: it answers about git / PR /
 * repo / CI-CD / general questions and only reads files the dev explicitly
 * attaches — it never scans the whole project (that's the VS Code extension's role).
 *
 * The browser `EventSource` API is GET-only and cannot attach an Authorization
 * header, so it is unusable here. Instead we POST with `fetch`, read the body as
 * a stream, and parse Server-Sent-Event frames (`data: {...}\n\n`) by hand.
 */

/** A file the developer attached via the 📎 button — sent as structured context. */
export interface AttachedFile {
  path: string;
  content: string;
}

export interface ChatRequestBody {
  message: string;
  project_path?: string;
  session_id?: string;
  target_file?: string;
  cursor_line?: number;
  active_function?: string;
  selected_text?: string;
  visible_range?: [number, number];
  /** Dashboard context — enriches the agent's reasoning */
  active_module?: string;
  branch?: string;
  active_repository?: string;
  /** Files explicitly attached by the dev (dashboard scope = attached-only). */
  attached_files?: AttachedFile[];
}

export type ChatStreamEvent =
  | { type: "status"; content: string }
  | { type: "plan"; intent: string; context_level?: string }
  | { type: "token"; content: string }
  | { type: "done"; session_id: string; intent?: string; context_level?: string; context_sources?: string[]; response?: string }
  | { type: "error"; content: string };

function backendBase(): string {
  return useSettingsStore.getState().backendUrl.replace(/\/+$/, "");
}

async function openStream(body: ChatRequestBody, signal: AbortSignal, token?: string): Promise<Response> {
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    Accept: "text/event-stream",
  };
  if (token) headers.Authorization = `Bearer ${token}`;

  return fetch(`${backendBase()}/api/chat/dashboard/stream`, {
    method: "POST",
    headers,
    body: JSON.stringify(body),
    signal,
  });
}

/**
 * Stream a chat turn. Yields typed SSE events until the server closes the stream.
 * Mirrors `client.apiFetch`: attaches the access token and, on a 401, transparently
 * refreshes once before retrying.
 */
export async function* streamChat(
  body: ChatRequestBody,
  signal: AbortSignal,
): AsyncGenerator<ChatStreamEvent> {
  let token = useAuthStore.getState().accessToken;
  let resp = await openStream(body, signal, token);

  if (resp.status === 401 && useAuthStore.getState().refreshToken) {
    const refreshed = await useAuthStore.getState().refresh();
    if (refreshed) {
      token = useAuthStore.getState().accessToken;
      resp = await openStream(body, signal, token);
    }
  }

  if (!resp.ok || !resp.body) {
    if (resp.status === 401) useAuthStore.getState().clearSession();
    let detail = `Stream failed (${resp.status})`;
    try {
      const data = await resp.json();
      if (data?.detail) detail = typeof data.detail === "string" ? data.detail : JSON.stringify(data.detail);
    } catch {
      // Non-JSON error body — keep the generic message.
    }
    yield { type: "error", content: detail };
    return;
  }

  const reader = resp.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;

      buffer += decoder.decode(value, { stream: true });

      // SSE frames are separated by a blank line.
      let sep: number;
      while ((sep = buffer.indexOf("\n\n")) !== -1) {
        const frame = buffer.slice(0, sep);
        buffer = buffer.slice(sep + 2);

        for (const line of frame.split("\n")) {
          const trimmed = line.trimStart();
          if (!trimmed.startsWith("data:")) continue;
          const payload = trimmed.slice(5).trim();
          if (!payload || payload === "[DONE]") continue;

          try {
            yield JSON.parse(payload) as ChatStreamEvent;
          } catch {
            // Ignore malformed frame; keep streaming.
          }
        }
      }
    }
  } finally {
    reader.releaseLock();
  }
}
