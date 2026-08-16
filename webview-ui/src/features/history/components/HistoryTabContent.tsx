import { Loader2, ChevronDown } from "lucide-react";
import { useHistoryStore } from "../../../store/historyStore";
import { HistoryTimelineItem } from "./HistoryTimelineItem";
import { EmptyHistoryState } from "./EmptyHistoryState";
import type { HistoryEvent } from "../../../api/historyApi";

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

// ── Unified timeline feed ─────────────────────────────────────────────────────

interface Props {
  onSelectEvent: (id: string) => void;
}

export function HistoryTabContent({ onSelectEvent }: Props) {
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
