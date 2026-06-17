import { useEffect, useMemo, useState } from "react";
import {
  History,
  MessageSquarePlus,
  PanelRightClose,
  PanelRightOpen,
  Search,
  Trash2,
} from "lucide-react";
import { useChatStore, type SessionSummary } from "../../store/chatStore";

/** Buckets a flat session list into the day-based groups every modern chat app uses. */
function groupByRecency(sessions: SessionSummary[]) {
  const now = Date.now();
  const startOfToday = new Date();
  startOfToday.setHours(0, 0, 0, 0);
  const todayMs = startOfToday.getTime();
  const dayMs = 24 * 60 * 60 * 1000;

  const groups: { label: string; items: SessionSummary[] }[] = [
    { label: "Today", items: [] },
    { label: "Yesterday", items: [] },
    { label: "Previous 7 days", items: [] },
    { label: "Previous 30 days", items: [] },
    { label: "Older", items: [] },
  ];

  for (const s of sessions) {
    const ts = s.updated_at * 1000;
    const age = now - ts;
    if (ts >= todayMs) groups[0].items.push(s);
    else if (ts >= todayMs - dayMs) groups[1].items.push(s);
    else if (age <= 7 * dayMs) groups[2].items.push(s);
    else if (age <= 30 * dayMs) groups[3].items.push(s);
    else groups[4].items.push(s);
  }

  return groups.filter((g) => g.items.length > 0);
}

function relativeTime(updatedAtSeconds: number): string {
  const diffMs = Date.now() - updatedAtSeconds * 1000;
  const mins = Math.floor(diffMs / 60000);
  if (mins < 1) return "now";
  if (mins < 60) return `${mins}m`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h`;
  const days = Math.floor(hours / 24);
  return `${days}d`;
}

export function ChatHistorySidebar() {
  const isOpen = useChatStore((s) => s.isHistoryOpen);
  const toggle = useChatStore((s) => s.toggleHistory);
  const sessions = useChatStore((s) => s.sessions);
  const sessionsLoading = useChatStore((s) => s.sessionsLoading);
  const activeSessionId = useChatStore((s) => s.sessionId);
  const listSessions = useChatStore((s) => s.listSessions);
  const loadHistory = useChatStore((s) => s.loadHistory);
  const deleteSession = useChatStore((s) => s.deleteSession);
  const clear = useChatStore((s) => s.clear);

  const [query, setQuery] = useState("");
  const [confirmId, setConfirmId] = useState<string | null>(null);

  useEffect(() => {
    if (isOpen) void listSessions();
  }, [isOpen, listSessions]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return sessions;
    return sessions.filter((s) => s.title.toLowerCase().includes(q));
  }, [sessions, query]);

  const grouped = useMemo(() => groupByRecency(filtered), [filtered]);

  if (!isOpen) {
    return (
      <button
        onClick={toggle}
        title="Open conversation history"
        className="group absolute right-0 top-1/2 z-20 -translate-y-1/2 rounded-l-2xl border border-r-0 border-caBorder bg-caSurface px-1.5 py-3 text-slate-400 shadow-lg transition hover:border-caPrimary/40 hover:text-caPrimary"
      >
        <PanelRightOpen size={16} />
      </button>
    );
  }

  return (
    <aside className="relative flex h-full w-80 shrink-0 flex-col border-l border-caBorder bg-gradient-to-b from-caSurface to-caBg">
      {/* Header */}
      <div className="flex items-center justify-between gap-2 border-b border-caBorder/60 px-4 py-3.5">
        <div className="flex items-center gap-2">
          <span className="grid h-7 w-7 place-items-center rounded-lg bg-caPrimary/15 text-caPrimary">
            <History size={14} />
          </span>
          <span className="text-sm font-bold text-white">History</span>
        </div>
        <button
          onClick={toggle}
          title="Collapse"
          className="grid h-7 w-7 place-items-center rounded-lg text-slate-400 hover:bg-caSurface2 hover:text-white"
        >
          <PanelRightClose size={15} />
        </button>
      </div>

      {/* New chat */}
      <div className="px-3 pt-3">
        <button
          onClick={() => void clear()}
          className="flex w-full items-center justify-center gap-2 rounded-xl border border-caPrimary/40 bg-caPrimary/10 px-3 py-2 text-xs font-bold text-caPrimary transition hover:bg-caPrimary/20"
        >
          <MessageSquarePlus size={14} />
          New conversation
        </button>
      </div>

      {/* Search */}
      <div className="px-3 pt-3">
        <div className="flex items-center gap-2 rounded-xl border border-caBorder bg-caBg px-3 py-2 focus-within:border-caPrimary/50">
          <Search size={13} className="text-slate-500" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search conversations…"
            className="w-full bg-transparent text-xs text-white outline-none placeholder:text-slate-600"
          />
        </div>
      </div>

      {/* List */}
      <div className="min-h-0 flex-1 overflow-y-auto px-3 py-3">
        {sessionsLoading && sessions.length === 0 ? (
          <div className="space-y-2">
            {[0, 1, 2].map((i) => (
              <div key={i} className="h-12 animate-pulse rounded-xl bg-caSurface2/60" />
            ))}
          </div>
        ) : grouped.length === 0 ? (
          <div className="mt-10 flex flex-col items-center gap-2 text-center">
            <span className="grid h-10 w-10 place-items-center rounded-xl bg-caSurface2 text-slate-500">
              <History size={18} />
            </span>
            <p className="text-xs text-slate-500">
              {query ? "No matches." : "No past conversations yet."}
            </p>
          </div>
        ) : (
          <div className="space-y-4">
            {grouped.map((group) => (
              <div key={group.label}>
                <div className="mb-1.5 px-1 text-[10px] font-bold uppercase tracking-wider text-slate-500">
                  {group.label}
                </div>
                <div className="space-y-1">
                  {group.items.map((s) => {
                    const active = s.session_id === activeSessionId;
                    return (
                      <div
                        key={s.session_id}
                        className={`group relative flex items-center gap-2 rounded-xl border px-3 py-2.5 transition cursor-pointer ${
                          active
                            ? "border-caPrimary/50 bg-caPrimary/10"
                            : "border-transparent hover:border-caBorder hover:bg-caSurface2/60"
                        }`}
                        onClick={() => void loadHistory(s.session_id)}
                      >
                        <div className="min-w-0 flex-1">
                          <p
                            className={`truncate text-xs font-semibold ${
                              active ? "text-caPrimary" : "text-slate-200"
                            }`}
                          >
                            {s.title}
                          </p>
                          <p className="mt-0.5 text-[10px] text-slate-500">
                            {relativeTime(s.updated_at)} · {s.turn_count} turn
                            {s.turn_count === 1 ? "" : "s"}
                          </p>
                        </div>

                        {confirmId === s.session_id ? (
                          <div className="flex shrink-0 items-center gap-1">
                            <button
                              onClick={(e) => {
                                e.stopPropagation();
                                void deleteSession(s.session_id);
                                setConfirmId(null);
                              }}
                              className="rounded-md bg-caDanger px-1.5 py-1 text-[10px] font-bold text-white hover:brightness-110"
                            >
                              Delete
                            </button>
                            <button
                              onClick={(e) => {
                                e.stopPropagation();
                                setConfirmId(null);
                              }}
                              className="rounded-md border border-caBorder px-1.5 py-1 text-[10px] text-slate-400 hover:text-white"
                            >
                              Cancel
                            </button>
                          </div>
                        ) : (
                          <button
                            onClick={(e) => {
                              e.stopPropagation();
                              setConfirmId(s.session_id);
                            }}
                            title="Delete conversation"
                            className="shrink-0 rounded-md p-1 text-slate-600 opacity-0 transition hover:text-caDanger group-hover:opacity-100"
                          >
                            <Trash2 size={13} />
                          </button>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </aside>
  );
}
