import { useEffect, useRef, useState } from "react";
import { RefreshCw, Search } from "lucide-react";
import { useHistoryStore } from "../../store/historyStore";
import { HistoryStatsCards } from "./components/HistoryStatsCards";
import { HistoryFilters } from "./components/HistoryFilters";
import { HistoryTabContent } from "./components/HistoryTabContent";
import { HistoryDetailPanel } from "./components/HistoryDetailPanel";

// ── Search bar ────────────────────────────────────────────────────────────────

function SearchBar() {
  const setSearch = useHistoryStore((s) => s.setSearch);
  const fetchTimeline = useHistoryStore((s) => s.fetchTimeline);
  const [value, setValue] = useState("");
  const debounce = useRef<ReturnType<typeof setTimeout> | null>(null);

  const handleChange = (v: string) => {
    setValue(v);
    if (debounce.current) clearTimeout(debounce.current);
    debounce.current = setTimeout(() => {
      setSearch(v);
      void fetchTimeline(true);
    }, 350);
  };

  return (
    <div className="flex items-center gap-2 rounded-xl border border-caBorder bg-caSurface px-3 py-2 focus-within:border-caPrimary/50">
      <Search size={13} className="shrink-0 text-slate-500" />
      <input
        value={value}
        onChange={(e) => handleChange(e.target.value)}
        placeholder="Search events, conversations, CI/CD, Git reviews…"
        className="w-full bg-transparent text-xs text-white outline-none placeholder:text-slate-600"
      />
    </div>
  );
}

// ── Main Page ─────────────────────────────────────────────────────────────────

export function HistoryPage() {
  const summary        = useHistoryStore((s) => s.summary);
  const loadingSummary = useHistoryStore((s) => s.loadingSummary);
  const selectedEvent  = useHistoryStore((s) => s.selectedEvent);
  const loadingDetail  = useHistoryStore((s) => s.loadingDetail);
  const filters        = useHistoryStore((s) => s.filters);
  const error          = useHistoryStore((s) => s.error);

  const fetchSummary          = useHistoryStore((s) => s.fetchSummary);
  const fetchTimeline         = useHistoryStore((s) => s.fetchTimeline);
  const selectEvent           = useHistoryStore((s) => s.selectEvent);
  const clearSelected         = useHistoryStore((s) => s.clearSelectedEvent);
  const applyCardFilter       = useHistoryStore((s) => s.applyCardFilter);
  const refresh               = useHistoryStore((s) => s.refresh);
  const subscribeToWsUpdates  = useHistoryStore((s) => s.subscribeToWsUpdates);

  const [refreshing, setRefreshing] = useState(false);

  // Initial load
  useEffect(() => {
    void fetchSummary();
    void fetchTimeline(true);
  }, [fetchSummary, fetchTimeline]);

  // Real-time updates via WebSocket
  useEffect(() => {
    const unsub = subscribeToWsUpdates();
    return unsub;
  }, [subscribeToWsUpdates]);

  const handleRefresh = async () => {
    setRefreshing(true);
    await refresh();
    setRefreshing(false);
  };

  const handleSelectEvent = (id: string) => {
    void selectEvent(id);
  };

  return (
    <div className="flex h-full min-h-0 overflow-hidden">
      {/* Main content */}
      <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
        <div className="flex-1 overflow-y-auto p-5">
          {/* ── Header ─────────────────────────────────────────────────────── */}
          <div className="mb-5 flex items-start justify-between gap-4">
            <div>
              <div className="flex items-center gap-2">
                <p className="text-xs font-medium text-caPrimary">Code Auditor AI</p>
              </div>
              <h1 className="mt-0.5 text-2xl font-black text-white">
                History & Developer Memory
              </h1>
              <p className="mt-1.5 max-w-xl text-sm leading-6 text-slate-400">
                Repository-aware history of AI conversations, CI/CD analyses, Git/PR
                reviews and applied dashboard fixes.
              </p>
              {summary?.active_repository && (
                <div className="mt-2 flex items-center gap-2">
                  <span className="rounded-lg border border-caBorder bg-caSurface px-2.5 py-1 text-[11px] font-semibold text-slate-300">
                    {summary.active_repository}
                  </span>
                </div>
              )}
            </div>
            <button
              onClick={() => void handleRefresh()}
              disabled={refreshing}
              className="flex shrink-0 items-center gap-2 rounded-xl border border-caBorder bg-caSurface px-3.5 py-2 text-xs font-semibold text-slate-300 transition hover:border-caBorder/80 hover:text-white disabled:opacity-60"
            >
              <RefreshCw size={13} className={refreshing ? "animate-spin" : ""} />
              Refresh
            </button>
          </div>

          {/* ── Stats cards ────────────────────────────────────────────────── */}
          {(summary || loadingSummary) && (
            <div className="mb-5">
              <HistoryStatsCards
                summary={
                  summary ?? {
                    conversations_count: 0,
                    cicd_analyses_count: 0,
                    git_reviews_count: 0,
                    fixes_count: 0,
                    open_issues_count: 0,
                    last_activity: null,
                    active_repository: null,
                    conversations_this_week: 0,
                    cicd_this_week: 0,
                    git_reviews_this_week: 0,
                    fixes_this_week: 0,
                  }
                }
                loading={loadingSummary}
                filters={filters}
                onCardClick={applyCardFilter}
              />
            </div>
          )}

          {/* ── Error banner ───────────────────────────────────────────────── */}
          {error && (
            <div className="mb-4 rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-sm text-rose-400">
              {error}
            </div>
          )}

          {/* ── Search ─────────────────────────────────────────────────────── */}
          <div className="mb-4">
            <SearchBar />
          </div>

          {/* ── Source / status / date filters ─────────────────────────────── */}
          <div className="mb-4">
            <HistoryFilters />
          </div>

          {/* ── Unified timeline feed ──────────────────────────────────────── */}
          <HistoryTabContent onSelectEvent={handleSelectEvent} />
        </div>
      </div>

      {/* ── Detail side panel ──────────────────────────────────────────────── */}
      {selectedEvent && (
        <div className="w-80 shrink-0 border-l border-caBorder bg-caSurface">
          <HistoryDetailPanel
            event={selectedEvent}
            loading={loadingDetail}
            onClose={clearSelected}
          />
        </div>
      )}
    </div>
  );
}
