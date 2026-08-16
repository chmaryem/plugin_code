import { create } from "zustand";
import { streamChat, type ChatRequestBody } from "../api/chatStream";
import { apiFetch } from "../api/client";
import { useProjectStore } from "./projectStore";
import { useUiStore } from "./uiStore";

export type ChatRole = "user" | "assistant";

/** A file or snippet the developer attaches to a turn for the agent to read. */
export interface ChatAttachment {
  name: string;
  content: string;
}

export interface ChatMessage {
  id: string;
  role: ChatRole;
  content: string;
  streaming: boolean;
  /** Names of files attached to a user turn (shown as chips, not inlined). */
  attachments?: { name: string }[];
  /** Transient "thinking" label driven by SSE status/plan events. */
  status?: string;
  intent?: string;
  contextLevel?: string;
  error?: string;
  /** Which project-state sources (git, ci, tests, security…) fed this answer. */
  contextSources?: string[];
  /** Dashboard context snapshot used for this answer (shown in context card). */
  meta?: {
    repository?: string;
    branch?: string;
    module?: string;
    targetFile?: string;
  };
}

/** Max characters of file content inlined into the prompt, per attachment. */
const ATTACHMENT_CHAR_LIMIT = 12000;

interface SessionHistoryResponse {
  session_id: string;
  turns: { role: string; content: string }[];
  turn_count: number;
}

export interface SessionSummary {
  session_id: string;
  title: string;
  updated_at: number;
  turn_count: number;
}

interface SessionListResponse {
  sessions: SessionSummary[];
}

interface ChatState {
  messages: ChatMessage[];
  sessionId: string;
  isStreaming: boolean;
  error: string;

  sessions: SessionSummary[];
  sessionsLoading: boolean;
  isHistoryOpen: boolean;

  sendMessage: (text: string, attachments?: ChatAttachment[]) => Promise<void>;
  stop: () => void;
  /** Efface la conversation courante (ne supprime PAS les données PostgreSQL). */
  clear: () => Promise<void>;
  /**
   * Reset complet appelé au logout : vide messages, sessions et sessionId en
   * mémoire uniquement. Ne touche pas PostgreSQL ni les données durables.
   */
  reset: () => void;
  loadHistory: (sessionId: string) => Promise<void>;
  listSessions: () => Promise<void>;
  deleteSession: (sessionId: string) => Promise<void>;
  toggleHistory: () => void;
}

let abortController: AbortController | null = null;

function newId(): string {
  return `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

/** Per-project localStorage key so the active session survives a reload/webview restart. */
function lastSessionKey(): string {
  const projectPath = useProjectStore.getState().projectPath || "default";
  return `ca.chat.lastSession:${projectPath}`;
}

function persistSessionId(sessionId: string) {
  try {
    if (sessionId) localStorage.setItem(lastSessionKey(), sessionId);
    else localStorage.removeItem(lastSessionKey());
  } catch {
    // localStorage unavailable (e.g. restricted webview) — non-fatal.
  }
}

export const useChatStore = create<ChatState>((set, get) => ({
  messages: [],
  sessionId: "",
  isStreaming: false,
  error: "",
  sessions: [],
  sessionsLoading: false,
  isHistoryOpen: false,

  sendMessage: async (text, attachments = []) => {
    const trimmed = text.trim();
    if ((!trimmed && attachments.length === 0) || get().isStreaming) return;

    const project = useProjectStore.getState();

    // Dashboard scope: attachments travel as a STRUCTURED field (attached_files),
    // not inlined into the prompt, so the backend can gate the perimeter reliably
    // (attached files are the only code it reads — it never scans the project).
    const attachedFiles = attachments.map((a) => ({
      path: a.name,
      content: a.content.slice(0, ATTACHMENT_CHAR_LIMIT),
    }));

    const question = trimmed || "Review the attached file(s).";
    const messageToSend = question;

    const userMsg: ChatMessage = {
      id: newId(),
      role: "user",
      content: question,
      streaming: false,
      attachments: attachments.map((a) => ({ name: a.name })),
    };
    const activePage = useUiStore.getState().activePage;

    // Meta snapshot shown in the context card under each assistant reply
    const msgMeta = {
      module:     activePage || "",
      targetFile: project.activeFile || "",
    };

    const assistantMsg: ChatMessage = {
      id: newId(),
      role: "assistant",
      content: "",
      streaming: true,
      status: "Thinking…",
      meta: msgMeta,
    };

    set((s) => ({
      messages: [...s.messages, userMsg, assistantMsg],
      isStreaming: true,
      error: "",
    }));

    const patchAssistant = (patch: Partial<ChatMessage>) =>
      set((s) => ({
        messages: s.messages.map((m) =>
          m.id === assistantMsg.id ? { ...m, ...patch } : m,
        ),
      }));

    const body: ChatRequestBody = {
      message:       messageToSend,
      project_path:  project.projectPath || ".",
      session_id:    get().sessionId,
      // Dashboard context — enriches agent reasoning (branch/repo detected by backend)
      active_module: activePage || "",
      // Structured attachments — the only code the dashboard chat reads.
      attached_files: attachedFiles,
    };

    abortController = new AbortController();

    try {
      for await (const ev of streamChat(body, abortController.signal)) {
        switch (ev.type) {
          case "status":
            patchAssistant({ status: ev.content });
            break;
          case "plan":
            patchAssistant({ intent: ev.intent, contextLevel: ev.context_level });
            break;
          case "token":
            set((s) => ({
              messages: s.messages.map((m) =>
                m.id === assistantMsg.id
                  ? { ...m, content: m.content + ev.content, status: undefined }
                  : m,
              ),
            }));
            break;
          case "done":
            if (ev.session_id) {
              set({ sessionId: ev.session_id });
              persistSessionId(ev.session_id);
            }
            // Some answer paths (git_question, ci_question) build their
            // response with plain Python string formatting, not an LLM
            // stream — no "token" events ever fire for them, so `content`
            // would otherwise stay empty forever. Fall back to the full
            // response bundled in "done" whenever streaming never populated it.
            set((s) => ({
              messages: s.messages.map((m) =>
                m.id === assistantMsg.id
                  ? { ...m, content: m.content || ev.response || m.content }
                  : m,
              ),
            }));
            patchAssistant({
              streaming:    false,
              status:       undefined,
              intent:       ev.intent ?? undefined,
              contextLevel: ev.context_level ?? undefined,
              contextSources: ev.context_sources?.length ? ev.context_sources : undefined,
            });
            void get().listSessions();
            break;
          case "error":
            patchAssistant({ streaming: false, status: undefined, error: ev.content });
            set({ error: ev.content });
            break;
        }
      }
    } catch (e) {
      // AbortError is an intentional stop, not a failure.
      const aborted = e instanceof DOMException && e.name === "AbortError";
      if (!aborted) {
        const msg = e instanceof Error ? e.message : "Stream failed.";
        patchAssistant({ error: msg });
        set({ error: msg });
      }
    } finally {
      abortController = null;
      // Ensure the bubble never stays stuck in the streaming state.
      patchAssistant({ streaming: false, status: undefined });
      set({ isStreaming: false });
    }
  },

  stop: () => {
    abortController?.abort();
    abortController = null;
    set({ isStreaming: false });
  },

  clear: async () => {
    get().stop();
    set({ messages: [], error: "", sessionId: "" });
    persistSessionId("");
  },

  reset: () => {
    // Interrompt le streaming en cours si nécessaire
    abortController?.abort();
    abortController = null;
    // Vide l'état mémoire sans toucher PostgreSQL
    set({
      messages:      [],
      sessionId:     "",
      isStreaming:   false,
      error:         "",
      sessions:      [],
      isHistoryOpen: false,
    });
    persistSessionId("");
  },

  loadHistory: async (sessionId) => {
    if (!sessionId) return;
    try {
      const data = await apiFetch<SessionHistoryResponse>(
        `/api/chat/history/${encodeURIComponent(sessionId)}`,
        { method: "GET" },
      );
      const messages: ChatMessage[] = data.turns.map((t) => ({
        id: newId(),
        role: t.role === "assistant" ? "assistant" : "user",
        content: t.content,
        streaming: false,
      }));
      set({ messages, sessionId, error: "" });
      persistSessionId(sessionId);
    } catch {
      // Leave existing state untouched on failure.
    }
  },

  listSessions: async () => {
    const projectPath = useProjectStore.getState().projectPath || ".";
    set({ sessionsLoading: true });
    try {
      const data = await apiFetch<SessionListResponse>(
        `/api/chat/sessions?project_path=${encodeURIComponent(projectPath)}`,
        { method: "GET" },
      );
      set({ sessions: data.sessions ?? [] });
    } catch {
      // Keep last known list on failure (e.g. transient backend hiccup).
    } finally {
      set({ sessionsLoading: false });
    }
  },

  deleteSession: async (sessionId) => {
    set((s) => ({ sessions: s.sessions.filter((sess) => sess.session_id !== sessionId) }));
    if (get().sessionId === sessionId) {
      get().stop();
      set({ messages: [], sessionId: "" });
      persistSessionId("");
    }
    try {
      await apiFetch(`/api/chat/history/${encodeURIComponent(sessionId)}`, { method: "DELETE" });
    } catch {
      // Best-effort; local state is already updated.
    }
  },

  toggleHistory: () => set((s) => ({ isHistoryOpen: !s.isHistoryOpen })),
}));