import { GitPullRequest, MessageSquare, FileCode } from "lucide-react";
import { useGitCloudStore } from "../../../store/gitCloudStore";
import type { PrListItem } from "../../../api/gitApi";

function timeAgo(iso: string): string {
  const diff = Date.now() - new Date(iso).getTime();
  const m = Math.floor(diff / 60_000);
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h`;
  const d = Math.floor(h / 24);
  if (d < 30) return `${d}d`;
  return `${Math.floor(d / 30)}mo`;
}

function MergeStateDot({ state }: { state: string }) {
  const style =
    state === "clean"   ? "bg-caSuccess" :
    state === "dirty"   ? "bg-caDanger"  :
    state === "blocked" ? "bg-caWarning" :
    "bg-slate-600";
  const label =
    state === "clean"   ? "Mergeable"  :
    state === "dirty"   ? "Conflicts"  :
    state === "blocked" ? "Blocked CI" :
    "Unknown";
  return <span className={`mt-0.5 h-2 w-2 shrink-0 rounded-full ${style}`} title={label} />;
}

function PrCard({
  pr,
  selected,
  onClick,
}: {
  pr: PrListItem;
  selected: boolean;
  onClick: () => void;
}) {
  return (
    <button
      onClick={onClick}
      className={`group w-full rounded-2xl border p-4 text-left transition-all ${
        selected
          ? "border-caPrimary/60 bg-caPrimary/10 ring-1 ring-caPrimary/20"
          : "border-caBorder bg-transparent hover:border-caPrimary/25 hover:bg-caSurface2"
      }`}
    >
      {/* Row 1 — number + draft + time */}
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <MergeStateDot state={pr.mergeable_state} />
          <span className="text-[11px] font-black text-caPrimary">#{pr.number}</span>
          {pr.draft && (
            <span className="rounded border border-slate-600/60 px-1 py-px text-[8px] font-bold uppercase tracking-widest text-slate-500">
              Draft
            </span>
          )}
        </div>
        <span className="shrink-0 text-[10px] text-slate-600">{timeAgo(pr.updated_at)}</span>
      </div>

      {/* Row 2 — title */}
      <p className="mt-1.5 line-clamp-2 text-[13px] font-semibold leading-snug text-slate-100">
        {pr.title}
      </p>

      {/* Row 3 — branch + stats */}
      <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[10px] text-slate-500">
        <span className="font-mono">
          {pr.head} → {pr.base}
        </span>
        {pr.comments > 0 && (
          <span className="flex items-center gap-0.5">
            <MessageSquare size={9} />
            {pr.comments}
          </span>
        )}
        {pr.changed_files > 0 && (
          <span className="flex items-center gap-0.5">
            <FileCode size={9} />
            {pr.changed_files}
          </span>
        )}
        <span className="text-slate-600">@{pr.author}</span>
      </div>

      {/* Row 4 — labels */}
      {pr.labels.length > 0 && (
        <div className="mt-2 flex flex-wrap gap-1">
          {pr.labels.slice(0, 4).map((lbl) => (
            <span
              key={lbl}
              className="rounded-full border border-caBorder bg-caSurface2 px-1.5 py-px text-[9px] font-medium text-slate-300"
            >
              {lbl}
            </span>
          ))}
        </div>
      )}
    </button>
  );
}

function SkeletonCard() {
  return (
    <div className="rounded-2xl border border-caBorder bg-caSurface2 p-4">
      <div className="flex items-center gap-2">
        <div className="h-2 w-2 rounded-full bg-slate-700 animate-pulse" />
        <div className="h-3 w-8 rounded bg-slate-700 animate-pulse" />
      </div>
      <div className="mt-2 h-4 w-full rounded bg-slate-700 animate-pulse" />
      <div className="mt-1 h-3 w-4/5 rounded bg-slate-700 animate-pulse" />
      <div className="mt-2 h-3 w-1/2 rounded bg-slate-700 animate-pulse" />
    </div>
  );
}

export function PrList() {
  const { prs, loadingPrs, prsError, selectedPrNumber, selectPr, owner, repo } =
    useGitCloudStore();

  return (
    <aside className="flex w-72 shrink-0 flex-col border-r border-caBorder">
      {/* Header */}
      <div className="flex items-center justify-between border-b border-caBorder px-4 py-3">
        <span className="text-[10px] font-black uppercase tracking-[0.2em] text-slate-400">
          Open PRs
        </span>
        {prs.length > 0 && (
          <span className="rounded-full bg-caPrimary/20 px-2 py-0.5 text-[10px] font-black text-caPrimary">
            {prs.length}
          </span>
        )}
      </div>

      {/* Body */}
      <div className="flex-1 overflow-y-auto p-3">
        {loadingPrs ? (
          <div className="flex flex-col gap-2">
            {[...Array(5)].map((_, i) => (
              <SkeletonCard key={i} />
            ))}
          </div>
        ) : prsError ? (
          <div className="rounded-2xl border border-caDanger/30 bg-caDanger/10 p-4 text-xs text-caDanger">
            {prsError}
          </div>
        ) : prs.length === 0 ? (
          <div className="flex flex-col items-center justify-center gap-2 py-16 text-center">
            <GitPullRequest size={28} className="text-slate-700" />
            <p className="max-w-[160px] text-xs text-slate-500">
              {owner && repo
                ? "No open PRs found. Adjust base branch or refresh."
                : "Set owner/repo in the top bar and click Refresh."}
            </p>
          </div>
        ) : (
          <div className="flex flex-col gap-2">
            {prs.map((pr) => (
              <PrCard
                key={pr.number}
                pr={pr}
                selected={selectedPrNumber === pr.number}
                onClick={() => selectPr(pr.number)}
              />
            ))}
          </div>
        )}
      </div>
    </aside>
  );
}