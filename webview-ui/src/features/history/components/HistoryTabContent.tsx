import { Loader2, ChevronDown, ChevronRight } from "lucide-react";
import { useHistoryStore } from "../../../store/historyStore";
import { useUiStore } from "../../../store/uiStore";
import { useChatStore } from "../../../store/chatStore";
import { HistoryTimelineItem } from "./HistoryTimelineItem";
import { EmptyHistoryState } from "./EmptyHistoryState";
import type { HistoryEvent, ConversationItem, CICDItem, GitReviewItem, FixItem } from "../../../api/historyApi";

// ── Shared primitives ─────────────────────────────────────────────────────────

function LoadMoreButton({ onClick, loading }: { onClick: () => void; loading: boolean }) {
  return (
    <button
      onClick={onClick}
      disabled={loading}
      className="flex w-full items-center justify-center gap-2 rounded-xl border border-caBorder bg-caSurface py-2.5 text-xs font-semibold text-slate-400 transition hover:border-caBorder/80 hover:text-slate-200 disabled:opacity-50"
    >
      {loading ? <Loader2 size={13} className="animate-spin" /> : <ChevronDown size={13} />}
      {loading ? "Loading…" : "Load more"}
    </button>
  );
}

function SkeletonList() {
  return (
    <div className="space-y-3">
      {[0, 1, 2].map((i) => (
        <div key={i} className="h-20 animate-pulse rounded-2xl bg-caSurface2/60" />
      ))}
    </div>
  );
}

function SectionLabel({ label }: { label: string }) {
  return (
    <p className="mb-2 px-1 text-[10px] font-bold uppercase tracking-widest text-slate-500">
      {label}
    </p>
  );
}

// ── Date grouping util ────────────────────────────────────────────────────────

const DATE_GROUP_ORDER = ["Today", "Yesterday", "This week", "Earlier"] as const;
type DateGroup = (typeof DATE_GROUP_ORDER)[number];

function getDateGroup(iso: string): DateGroup {
  const now = new Date();
  const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const d = new Date(iso).getTime();

  if (d >= todayStart) return "Today";
  if (d >= todayStart - 86_400_000) return "Yesterday";
  if (d >= todayStart - 6 * 86_400_000) return "This week";
  return "Earlier";
}

function groupByDate<T extends { created_at: string }>(
  items: T[],
): { label: DateGroup; items: T[] }[] {
  const map = new Map<DateGroup, T[]>();
  for (const item of items) {
    const g = getDateGroup(item.created_at);
    if (!map.has(g)) map.set(g, []);
    map.get(g)!.push(item);
  }
  return DATE_GROUP_ORDER.filter((l) => map.has(l)).map((l) => ({ label: l, items: map.get(l)! }));
}

// ── Timeline ──────────────────────────────────────────────────────────────────

interface TimelineProps {
  onSelectEvent: (id: string) => void;
}

function TimelineList({ onSelectEvent }: TimelineProps) {
  const events      = useHistoryStore((s) => s.timeline);
  const hasMore     = useHistoryStore((s) => s.timelineHasMore);
  const loading     = useHistoryStore((s) => s.loadingTimeline);
  const fetchMore   = useHistoryStore((s) => s.fetchMoreTimeline);
  const selectedId  = useHistoryStore((s) => s.selectedEvent?.id ?? null);

  if (loading && events.length === 0) return <SkeletonList />;
  if (!loading && events.length === 0) return <EmptyHistoryState />;

  const grouped = groupByDate(events);

  return (
    <div className="space-y-5">
      {grouped.map(({ label, items }) => (
        <div key={label}>
          <SectionLabel label={label} />
          <div className="space-y-2">
            {items.map((e: HistoryEvent) => (
              <HistoryTimelineItem
                key={e.id}
                event={e}
                isSelected={e.id === selectedId}
                onClick={() => onSelectEvent(e.id)}
              />
            ))}
          </div>
        </div>
      ))}
      {loading && events.length > 0 && <SkeletonList />}
      {hasMore && !loading && <LoadMoreButton onClick={fetchMore} loading={loading} />}
    </div>
  );
}

// ── Conversations ─────────────────────────────────────────────────────────────

function ConversationList() {
  const conversations = useHistoryStore((s) => s.conversations);
  const hasMore       = useHistoryStore((s) => s.tabHasMore);
  const loading       = useHistoryStore((s) => s.loadingTab);
  const fetchMore     = useHistoryStore((s) => s.fetchMoreTab);
  const setPage       = useUiStore((s) => s.setActivePage);
  const loadHistory   = useChatStore((s) => s.loadHistory);

  if (loading && conversations.length === 0) return <SkeletonList />;
  if (!loading && conversations.length === 0) return <EmptyHistoryState />;

  const handleOpen = (c: ConversationItem) => {
    if (c.session_id) void loadHistory(c.session_id);
    setPage("assistant");
  };

  const grouped = groupByDate(conversations);

  return (
    <div className="space-y-5">
      {grouped.map(({ label, items }) => (
        <div key={label}>
          <SectionLabel label={label} />
          <div className="space-y-2">
            {items.map((c: ConversationItem) => (
              <button
                key={c.id}
                onClick={() => handleOpen(c)}
                className="group w-full rounded-2xl border border-caBorder bg-caSurface p-4 text-left transition hover:border-caPrimary/40 hover:bg-caSurface2/40"
              >
                <div className="flex items-start justify-between gap-2">
                  <p className="truncate text-sm font-semibold text-white">{c.title}</p>
                  <div className="flex shrink-0 items-center gap-1.5 text-[10px] text-slate-500">
                    <span>{new Date(c.updated_at).toLocaleDateString()}</span>
                    <ChevronRight size={12} className="text-slate-600 transition group-hover:text-slate-400" />
                  </div>
                </div>
                {c.intent && (
                  <p className="mt-1 line-clamp-1 text-xs text-slate-400">{c.intent}</p>
                )}
                <p className="mt-1.5 text-[11px] text-slate-500">
                  {c.turn_count} turn{c.turn_count === 1 ? "" : "s"}
                </p>
              </button>
            ))}
          </div>
        </div>
      ))}
      {loading && <SkeletonList />}
      {hasMore && !loading && <LoadMoreButton onClick={fetchMore} loading={loading} />}
    </div>
  );
}

// ── CI/CD ─────────────────────────────────────────────────────────────────────

const OUTCOME_COLORS: Record<string, string> = {
  success: "bg-emerald-500/10 text-emerald-400",
  failure: "bg-rose-500/10 text-rose-400",
};

function CICDList() {
  const list      = useHistoryStore((s) => s.cicdList);
  const hasMore   = useHistoryStore((s) => s.tabHasMore);
  const loading   = useHistoryStore((s) => s.loadingTab);
  const fetchMore = useHistoryStore((s) => s.fetchMoreTab);
  const setPage   = useUiStore((s) => s.setActivePage);

  if (loading && list.length === 0) return <SkeletonList />;
  if (!loading && list.length === 0) return <EmptyHistoryState />;

  const grouped = groupByDate(list);

  return (
    <div className="space-y-5">
      {grouped.map(({ label, items }) => (
        <div key={label}>
          <SectionLabel label={label} />
          <div className="space-y-2">
            {items.map((r: CICDItem) => (
              <button
                key={r.id}
                onClick={() => setPage("cicd")}
                className="group w-full rounded-2xl border border-caBorder bg-caSurface p-4 text-left transition hover:border-caPrimary/40 hover:bg-caSurface2/40"
              >
                <div className="flex items-start justify-between gap-2">
                  <p className="truncate text-sm font-semibold text-white">{r.repo ?? "—"}</p>
                  <div className="flex shrink-0 items-center gap-2">
                    {r.outcome && (
                      <span className={`rounded-md px-2 py-0.5 text-[10px] font-semibold ${OUTCOME_COLORS[r.outcome] ?? "bg-slate-700/50 text-slate-300"}`}>
                        {r.outcome}
                      </span>
                    )}
                    <span className="text-[10px] text-slate-500">
                      {new Date(r.created_at).toLocaleDateString()}
                    </span>
                    <ChevronRight size={12} className="text-slate-600 transition group-hover:text-slate-400" />
                  </div>
                </div>
                {r.stage_failed && (
                  <p className="mt-1 text-xs text-slate-400">
                    Stage: <span className="text-slate-200">{r.stage_failed}</span>
                  </p>
                )}
                {r.root_cause && (
                  <p className="mt-1 line-clamp-2 text-xs text-slate-500">{r.root_cause}</p>
                )}
              </button>
            ))}
          </div>
        </div>
      ))}
      {loading && <SkeletonList />}
      {hasMore && !loading && <LoadMoreButton onClick={fetchMore} loading={loading} />}
    </div>
  );
}

// ── Git & PRs ─────────────────────────────────────────────────────────────────

const VERDICT_COLORS: Record<string, string> = {
  APPROVED:      "bg-emerald-500/10 text-emerald-400",
  BLOCKED:       "bg-rose-500/10 text-rose-400",
  NEEDS_CHANGES: "bg-amber-500/10 text-amber-400",
};

const TYPE_LABELS: Record<string, string> = {
  pr_review:   "PR Review",
  branch:      "Branch",
  commit_lint: "Commit Lint",
  secret_scan: "Secret Scan",
  test_impact: "Test Impact",
};

function GitList() {
  const list      = useHistoryStore((s) => s.gitList);
  const hasMore   = useHistoryStore((s) => s.tabHasMore);
  const loading   = useHistoryStore((s) => s.loadingTab);
  const fetchMore = useHistoryStore((s) => s.fetchMoreTab);
  const setPage   = useUiStore((s) => s.setActivePage);

  if (loading && list.length === 0) return <SkeletonList />;
  if (!loading && list.length === 0) return <EmptyHistoryState />;

  const grouped = groupByDate(list);

  return (
    <div className="space-y-5">
      {grouped.map(({ label, items }) => (
        <div key={label}>
          <SectionLabel label={label} />
          <div className="space-y-2">
            {items.map((r: GitReviewItem) => (
              <button
                key={r.id}
                onClick={() => setPage("git")}
                className="group w-full rounded-2xl border border-caBorder bg-caSurface p-4 text-left transition hover:border-caPrimary/40 hover:bg-caSurface2/40"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="flex min-w-0 items-center gap-2">
                    <span className="shrink-0 rounded-md border border-caBorder px-1.5 py-0.5 text-[10px] font-semibold text-slate-400">
                      {TYPE_LABELS[r.report_type] ?? r.report_type}
                    </span>
                    {r.branch && (
                      <span className="truncate text-sm font-semibold text-white">{r.branch}</span>
                    )}
                  </div>
                  <div className="flex shrink-0 items-center gap-2">
                    {r.verdict && (
                      <span className={`rounded-md px-2 py-0.5 text-[10px] font-semibold ${VERDICT_COLORS[r.verdict] ?? "bg-slate-700/50 text-slate-300"}`}>
                        {r.verdict}
                      </span>
                    )}
                    <span className="text-[10px] text-slate-500">
                      {new Date(r.created_at).toLocaleDateString()}
                    </span>
                    <ChevronRight size={12} className="text-slate-600 transition group-hover:text-slate-400" />
                  </div>
                </div>
                {r.summary && (
                  <p className="mt-2 line-clamp-2 text-xs leading-5 text-slate-400">{r.summary}</p>
                )}
                {r.total_score !== null && (
                  <p className="mt-1 text-[11px] text-slate-500">
                    Score: <span className="font-semibold text-slate-300">{r.total_score}/100</span>
                  </p>
                )}
              </button>
            ))}
          </div>
        </div>
      ))}
      {loading && <SkeletonList />}
      {hasMore && !loading && <LoadMoreButton onClick={fetchMore} loading={loading} />}
    </div>
  );
}

// ── Fixes ─────────────────────────────────────────────────────────────────────

function FixesList() {
  const list      = useHistoryStore((s) => s.fixesList);
  const hasMore   = useHistoryStore((s) => s.tabHasMore);
  const loading   = useHistoryStore((s) => s.loadingTab);
  const fetchMore = useHistoryStore((s) => s.fetchMoreTab);

  if (loading && list.length === 0) return <SkeletonList />;
  if (!loading && list.length === 0) return <EmptyHistoryState />;

  const grouped = groupByDate(list);

  return (
    <div className="space-y-5">
      {grouped.map(({ label, items }) => (
        <div key={label}>
          <SectionLabel label={label} />
          <div className="space-y-2">
            {items.map((f: FixItem) => (
              <div
                key={f.id}
                className="rounded-2xl border border-caBorder bg-caSurface p-4"
              >
                <div className="flex items-start justify-between gap-2">
                  <p className="truncate text-sm font-semibold text-white">{f.title}</p>
                  <span className={`shrink-0 rounded-md px-2 py-0.5 text-[10px] font-semibold ${f.status === "applied" ? "bg-emerald-500/10 text-emerald-400" : "bg-slate-700/50 text-slate-300"}`}>
                    {f.status}
                  </span>
                </div>
                {f.description && (
                  <p className="mt-1.5 line-clamp-2 text-xs text-slate-400">{f.description}</p>
                )}
                <p className="mt-1.5 text-[11px] text-slate-500">
                  {f.source_module.replace("_", " ")} ·{" "}
                  {f.applied_at
                    ? new Date(f.applied_at).toLocaleDateString()
                    : new Date(f.created_at).toLocaleDateString()}
                </p>
              </div>
            ))}
          </div>
        </div>
      ))}
      {loading && <SkeletonList />}
      {hasMore && !loading && <LoadMoreButton onClick={fetchMore} loading={loading} />}
    </div>
  );
}

// ── Memory ────────────────────────────────────────────────────────────────────

const FACT_TYPE_COLORS: Record<string, string> = {
  tech_stack:      "bg-violet-500/10 text-violet-400",
  recurring_issue: "bg-rose-500/10 text-rose-400",
  convention:      "bg-sky-500/10 text-sky-400",
  team_preference: "bg-amber-500/10 text-amber-400",
};

function MemoryList() {
  const facts   = useHistoryStore((s) => s.memoryFacts);
  const loading = useHistoryStore((s) => s.loadingTab);

  if (!loading && facts.length === 0) {
    return (
      <div className="flex flex-col items-center gap-3 py-16 text-center">
        <p className="text-sm text-slate-500">No project memory yet.</p>
        <p className="text-xs text-slate-600">
          Facts about your repositories will appear here as you use the dashboard.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-2">
      {facts.map((f) => (
        <div
          key={f.id}
          className="rounded-2xl border border-caBorder bg-caSurface p-4"
        >
          <div className="flex items-start gap-3">
            <span className={`shrink-0 rounded-md px-2 py-1 text-[10px] font-bold uppercase tracking-wide ${FACT_TYPE_COLORS[f.fact_type] ?? "bg-slate-700/50 text-slate-300"}`}>
              {f.fact_type.replace(/_/g, " ")}
            </span>
            <p className="flex-1 text-sm text-slate-200">{f.content}</p>
          </div>
          {f.confidence < 1.0 && (
            <p className="mt-2 text-[10px] text-slate-500">
              Confidence: {Math.round(f.confidence * 100)}%
            </p>
          )}
        </div>
      ))}
    </div>
  );
}

// ── Root ──────────────────────────────────────────────────────────────────────

interface Props {
  onSelectEvent: (id: string) => void;
}

export function HistoryTabContent({ onSelectEvent }: Props) {
  const tab = useHistoryStore((s) => s.activeTab);

  if (tab === "timeline")      return <TimelineList onSelectEvent={onSelectEvent} />;
  if (tab === "conversations") return <ConversationList />;
  if (tab === "cicd")          return <CICDList />;
  if (tab === "git")           return <GitList />;
  if (tab === "fixes")         return <FixesList />;
  if (tab === "memory")        return <MemoryList />;
  return null;
}
