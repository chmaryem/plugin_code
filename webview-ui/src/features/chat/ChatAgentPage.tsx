import { useEffect, useRef, useState } from "react";
import {
  Bot,
  FileCode2,
  GitBranch,
  GitPullRequest,
  History,
  Layers,
  Loader2,
  Paperclip,
  Plus,
  Rocket,
  Send,
  ShieldAlert,
  Sparkles,
  Square,
  TestTube2,
  X,
} from "lucide-react";
import { useUiStore } from "../../store/uiStore";
import { useProjectStore } from "../../store/projectStore";
import { useChatStore, type ChatAttachment } from "../../store/chatStore";
import { MarkdownMessage } from "./MarkdownMessage";
import { ChatHistorySidebar } from "./ChatHistorySidebar";

/** Mirrors the key chatStore uses, so the page can restore the last session on mount. */
function lastSessionKey(projectPath: string): string {
  return `ca.chat.lastSession:${projectPath || "default"}`;
}

const suggestions = [
  "Can I safely deploy this? Give me the full picture.",
  "What changed since my last commit?",
  "Explain what this file does and its risks.",
  "Is my CI/CD pipeline ready to merge?",
];

/** Maps a project_state_context key to a short label + icon for the source chips. */
const SOURCE_META: Record<string, { label: string; icon: typeof GitBranch }> = {
  git_risk: { label: "Git risk", icon: GitBranch },
  ci_readiness: { label: "CI/CD readiness", icon: Rocket },
  test_gaps: { label: "Test gaps", icon: TestTube2 },
  security_quality: { label: "Security & quality", icon: ShieldAlert },
  secrets: { label: "Secret scan", icon: ShieldAlert },
};

/** Read up to a few text files into in-memory attachments. */
async function readFiles(files: FileList): Promise<ChatAttachment[]> {
  const picked = Array.from(files).slice(0, 5);
  const out: ChatAttachment[] = [];
  for (const f of picked) {
    try {
      const content = await f.text();
      out.push({ name: f.name, content });
    } catch {
      // Binary or unreadable file — skip silently.
    }
  }
  return out;
}

export function ChatAgentPage() {
  const setActivePage = useUiStore((state) => state.setActivePage);
  const projectPath = useProjectStore((s) => s.projectPath);

  const messages = useChatStore((s) => s.messages);
  const isStreaming = useChatStore((s) => s.isStreaming);
  const error = useChatStore((s) => s.error);
  const sendMessage = useChatStore((s) => s.sendMessage);
  const stop = useChatStore((s) => s.stop);
  const clear = useChatStore((s) => s.clear);
  const loadHistory = useChatStore((s) => s.loadHistory);
  const toggleHistory = useChatStore((s) => s.toggleHistory);
  const isHistoryOpen = useChatStore((s) => s.isHistoryOpen);

  const [draft, setDraft] = useState("");
  const [attachments, setAttachments] = useState<ChatAttachment[]>([]);
  const scrollRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const taRef = useRef<HTMLTextAreaElement>(null);

  const isEmpty = messages.length === 0;

  // Restore the developer's last conversation for this project on mount —
  // sessions otherwise only lived in memory and vanished on reload.
  useEffect(() => {
    try {
      const savedId = localStorage.getItem(lastSessionKey(projectPath));
      if (savedId) void loadHistory(savedId);
    } catch {
      // localStorage unavailable — start a fresh session silently.
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Keep the transcript pinned to the latest token as it streams.
  useEffect(() => {
    const el = scrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages]);

  // Auto-grow the textarea up to a cap.
  useEffect(() => {
    const ta = taRef.current;
    if (!ta) return;
    ta.style.height = "0px";
    ta.style.height = `${Math.min(ta.scrollHeight, 200)}px`;
  }, [draft]);

  const submit = (text: string) => {
    const value = text.trim();
    if ((!value && attachments.length === 0) || isStreaming) return;
    setDraft("");
    const sent = attachments;
    setAttachments([]);
    void sendMessage(value, sent);
  };

  const onPickFiles = async (files: FileList | null) => {
    if (!files?.length) return;
    const read = await readFiles(files);
    setAttachments((prev) => [...prev, ...read].slice(0, 5));
    if (fileInputRef.current) fileInputRef.current.value = "";
  };

  return (
    <div className="relative flex h-full min-h-0 bg-caBg">
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      {/* Slim top bar — agent identity + lightweight actions */}
      <header className="flex items-center justify-between border-b border-caBorder/60 px-5 py-3">
        <div className="flex items-center gap-2.5">
          <span className="grid h-8 w-8 place-items-center rounded-xl bg-caPrimary/15 text-caPrimary">
            <Bot size={18} />
          </span>
          <div className="leading-tight">
            <div className="text-sm font-bold text-white">ChatAgent</div>
            <div className="text-[11px] text-slate-500">Contextual AI · project-aware</div>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <button
            onClick={() => setActivePage("cicd")}
            title="Open CI/CD panel"
            className="flex items-center gap-1 rounded-lg px-3 py-1.5 text-xs font-semibold text-slate-400 hover:bg-caSurface hover:text-white"
          >
            <Rocket size={12} />
            CI/CD
          </button>
          <button
            onClick={() => setActivePage("git")}
            title="Open Smart Git panel"
            className="flex items-center gap-1 rounded-lg px-3 py-1.5 text-xs font-semibold text-slate-400 hover:bg-caSurface hover:text-white"
          >
            <GitPullRequest size={12} />
            Smart Git
          </button>
          <button
            onClick={toggleHistory}
            title="Conversation history"
            className={`flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold transition ${
              isHistoryOpen
                ? "border-caPrimary/50 bg-caPrimary/10 text-caPrimary"
                : "border-caBorder text-slate-300 hover:border-caPrimary/40 hover:text-white"
            }`}
          >
            <History size={14} />
            History
          </button>
          <button
            onClick={() => void clear()}
            className="flex items-center gap-1.5 rounded-lg border border-caBorder px-3 py-1.5 text-xs font-semibold text-slate-300 hover:border-caPrimary/40 hover:text-white"
          >
            <Plus size={14} />
            New chat
          </button>
        </div>
      </header>

      {/* Conversation */}
      <div ref={scrollRef} className="min-h-0 flex-1 overflow-auto">
        {isEmpty ? (
          <div className="mx-auto flex h-full max-w-2xl flex-col items-center justify-center px-6 text-center">
            <span className="mb-5 grid h-14 w-14 place-items-center rounded-2xl bg-caPrimary/15 text-caPrimary">
              <Sparkles size={26} />
            </span>
            <h1 className="text-2xl font-black text-white">How can I help you today?</h1>
            <p className="mt-2 max-w-md text-sm leading-6 text-slate-400">
              Ask about your code, CI/CD, Git risk or deployments. Attach a file
              with the clip to give me extra context.
            </p>

            <div className="mt-7 grid w-full gap-2.5 sm:grid-cols-2">
              {suggestions.map((item) => (
                <button
                  key={item}
                  onClick={() => submit(item)}
                  className="rounded-2xl border border-caBorder bg-caSurface px-4 py-3 text-left text-sm font-medium text-slate-300 transition hover:border-caPrimary/40 hover:text-white"
                >
                  {item}
                </button>
              ))}
            </div>
          </div>
        ) : (
          <div className="mx-auto w-full max-w-3xl space-y-6 px-5 py-8">
            {messages.map((m) =>
              m.role === "user" ? (
                <div key={m.id} className="flex flex-col items-end gap-1.5">
                  {m.attachments?.length ? (
                    <div className="flex flex-wrap justify-end gap-1.5">
                      {m.attachments.map((a, i) => (
                        <span
                          key={i}
                          className="flex items-center gap-1 rounded-lg border border-caBorder bg-caSurface px-2 py-1 text-[11px] text-slate-400"
                        >
                          <Paperclip size={11} />
                          {a.name}
                        </span>
                      ))}
                    </div>
                  ) : null}
                  <div className="max-w-[85%] whitespace-pre-wrap rounded-2xl rounded-tr-sm bg-caPrimary px-4 py-3 text-sm font-medium text-white">
                    {m.content}
                  </div>
                </div>
              ) : (
                <div key={m.id} className="flex gap-3">
                  <span className="mt-0.5 grid h-7 w-7 shrink-0 place-items-center rounded-lg bg-caPrimary/15 text-caPrimary">
                    <Bot size={15} />
                  </span>
                  <div className="min-w-0 flex-1">
                    {m.status && !m.content ? (
                      <div className="flex items-center gap-2 py-1 text-sm text-slate-400">
                        <Loader2 size={15} className="animate-spin text-caInfo" />
                        {m.status}
                      </div>
                    ) : null}

                    {m.content ? <MarkdownMessage content={m.content} /> : null}

                    {m.streaming && m.content ? (
                      <span className="ml-0.5 inline-block h-4 w-1.5 animate-pulse bg-caInfo align-middle" />
                    ) : null}

                    {!m.streaming && m.contextSources?.length ? (
                      <div className="mt-2 flex flex-wrap gap-1.5">
                        {m.contextSources.map((key) => {
                          const meta = SOURCE_META[key];
                          if (!meta) return null;
                          const Icon = meta.icon;
                          return (
                            <span
                              key={key}
                              className="flex items-center gap-1 rounded-md border border-caBorder bg-caSurface px-2 py-0.5 text-[10px] font-medium text-slate-400"
                            >
                              <Icon size={10} className="text-caPrimary" />
                              {meta.label}
                            </span>
                          );
                        })}
                      </div>
                    ) : null}

                    {/* Context card — shown after streaming completes */}
                    {!m.streaming && (m.meta?.module || m.meta?.targetFile || m.intent) ? (
                      <div className="mt-2 flex flex-wrap items-center gap-1.5">
                        {m.meta?.module && m.meta.module !== "assistant" ? (
                          <span className="flex items-center gap-1 rounded-md border border-caBorder/50 bg-caSurface px-2 py-0.5 text-[10px] text-slate-500">
                            <Layers size={9} className="text-caPrimary/60" />
                            {m.meta.module}
                          </span>
                        ) : null}
                        {m.meta?.targetFile ? (
                          <span className="flex items-center gap-1 rounded-md border border-caBorder/50 bg-caSurface px-2 py-0.5 font-mono text-[10px] text-slate-500">
                            <FileCode2 size={9} className="text-caPrimary/60" />
                            {m.meta.targetFile.split(/[\\/]/).pop()}
                          </span>
                        ) : null}
                        {m.intent && m.intent !== "question" ? (
                          <span className="flex items-center gap-1 rounded-md border border-caPrimary/20 bg-caPrimary/5 px-2 py-0.5 text-[10px] font-medium text-caPrimary/70">
                            <GitBranch size={9} />
                            {m.intent.replace(/_/g, " ")}
                          </span>
                        ) : null}
                      </div>
                    ) : null}

                    {m.error ? (
                      <div className="mt-2 rounded-xl border border-caDanger/30 bg-caDanger/10 px-3 py-2 text-xs font-medium text-caDanger">
                        ⚠ {m.error}
                      </div>
                    ) : null}
                  </div>
                </div>
              ),
            )}
          </div>
        )}
      </div>

      {/* Input dock */}
      <div className="px-5 pb-5">
        <div className="mx-auto w-full max-w-3xl">
          {error ? (
            <div className="mb-2 rounded-xl border border-caDanger/30 bg-caDanger/10 px-3 py-2 text-xs text-caDanger">
              {error}
            </div>
          ) : null}

          <div className="rounded-3xl border border-caBorder bg-caSurface p-2 shadow-lg shadow-black/20 focus-within:border-caPrimary/50">
            {attachments.length ? (
              <div className="flex flex-wrap gap-1.5 px-2 pb-2 pt-1">
                {attachments.map((a, i) => (
                  <span
                    key={i}
                    className="flex items-center gap-1.5 rounded-lg border border-caBorder bg-caBg px-2 py-1 text-[11px] text-slate-300"
                  >
                    <Paperclip size={11} className="text-caInfo" />
                    {a.name}
                    <button
                      onClick={() => setAttachments((prev) => prev.filter((_, j) => j !== i))}
                      className="text-slate-500 hover:text-caDanger"
                    >
                      <X size={11} />
                    </button>
                  </span>
                ))}
              </div>
            ) : null}

            <div className="flex items-end gap-2">
              <input
                ref={fileInputRef}
                type="file"
                multiple
                hidden
                accept=".txt,.md,.py,.js,.jsx,.ts,.tsx,.json,.yaml,.yml,.html,.css,.java,.go,.rs,.c,.cpp,.h,.sh,.sql,.toml,.ini,.env,.xml"
                onChange={(e) => void onPickFiles(e.target.files)}
              />
              <button
                onClick={() => fileInputRef.current?.click()}
                title="Attach a file as context"
                className="grid h-9 w-9 shrink-0 place-items-center rounded-xl text-slate-400 hover:bg-caBg hover:text-caInfo"
              >
                <Paperclip size={18} />
              </button>

              <textarea
                ref={taRef}
                rows={1}
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.shiftKey) {
                    e.preventDefault();
                    submit(draft);
                  }
                }}
                placeholder="Message ChatAgent…  (Enter to send, Shift+Enter for newline)"
                className="max-h-[200px] min-w-0 flex-1 resize-none bg-transparent py-2 text-sm leading-6 text-white outline-none placeholder:text-slate-600"
              />

              {isStreaming ? (
                <button
                  onClick={stop}
                  title="Stop generating"
                  className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-caDanger/90 text-white hover:bg-caDanger"
                >
                  <Square size={15} />
                </button>
              ) : (
                <button
                  onClick={() => submit(draft)}
                  disabled={!draft.trim() && attachments.length === 0}
                  className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-caPrimary text-white hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-40"
                >
                  <Send size={16} />
                </button>
              )}
            </div>
          </div>

          <p className="mt-2 text-center text-[11px] text-slate-600">
            ChatAgent is project-aware and can make mistakes. Verify important changes.
          </p>
        </div>
      </div>
      </div>

      <ChatHistorySidebar />
    </div>
  );
}
