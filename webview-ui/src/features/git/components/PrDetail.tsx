import { GitPullRequest, ExternalLink, AlertTriangle } from "lucide-react";
import { useGitCloudStore, type PrTab } from "../../../store/gitCloudStore";
import { ReadinessTab } from "../tabs/ReadinessTab";
import { ReviewTab } from "../tabs/ReviewTab";
import { DescriptionTab } from "../tabs/DescriptionTab";
import { ConflictResolutionTab } from "../tabs/ConflictResolutionTab";

const TABS: { id: PrTab; label: string }[] = [
  { id: "readiness",   label: "Readiness"   },
  { id: "review",      label: "Review"      },
  { id: "description", label: "Description" },
  { id: "resolve",     label: "Resolve"     },
];

function EmptyState() {
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-3 text-center">
      <GitPullRequest size={44} className="text-slate-700" />
      <div>
        <p className="text-sm font-bold text-slate-400">No PR selected</p>
        <p className="mt-1 text-xs text-slate-600">
          Pick a pull request from the list on the left.
        </p>
      </div>
    </div>
  );
}

export function PrDetail() {
  const { prs, selectedPrNumber, activeTab, setTab } = useGitCloudStore();
  const pr = prs.find((p) => p.number === selectedPrNumber);

  if (!pr || selectedPrNumber === null) {
    return <EmptyState />;
  }

  const isConflicted = pr.mergeable === false || pr.mergeable_state === "dirty";

  return (
    <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
      {/* ── PR header ── */}
      <div className="shrink-0 border-b border-caBorder bg-caSurface px-6 py-4">
        <div className="flex items-start justify-between gap-4">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs font-black text-caPrimary">#{pr.number}</span>
              {pr.draft && (
                <span className="rounded border border-slate-600/50 px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-widest text-slate-500">
                  Draft
                </span>
              )}
              {isConflicted && (
                <span className="flex items-center gap-1 rounded border border-caWarning/40 bg-caWarning/10 px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-widest text-caWarning">
                  <AlertTriangle size={8} />
                  Conflicts
                </span>
              )}
              <code className="rounded bg-caSurface2 px-1.5 py-0.5 text-[11px] text-slate-400">
                {pr.head}
              </code>
              <span className="text-slate-600">→</span>
              <code className="rounded bg-caSurface2 px-1.5 py-0.5 text-[11px] text-slate-400">
                {pr.base}
              </code>
            </div>
            <h2 className="mt-1.5 text-[15px] font-black leading-snug text-white">{pr.title}</h2>
            <div className="mt-1 flex flex-wrap items-center gap-3 text-[10px] text-slate-500">
              <span>by @{pr.author}</span>
              <span>·</span>
              <span>{pr.commits} commit{pr.commits !== 1 ? "s" : ""}</span>
              <span>·</span>
              <span>{pr.changed_files} file{pr.changed_files !== 1 ? "s" : ""} changed</span>
              {pr.review_comments > 0 && (
                <>
                  <span>·</span>
                  <span>{pr.review_comments} review comment{pr.review_comments !== 1 ? "s" : ""}</span>
                </>
              )}
              {pr.labels.length > 0 && (
                <>
                  <span>·</span>
                  {pr.labels.slice(0, 3).map((lbl) => (
                    <span
                      key={lbl}
                      className="rounded-full border border-caBorder bg-caSurface2 px-1.5 py-px text-[9px]"
                    >
                      {lbl}
                    </span>
                  ))}
                </>
              )}
            </div>
          </div>
          <a
            href={pr.html_url}
            target="_blank"
            rel="noreferrer"
            className="flex shrink-0 items-center gap-1.5 rounded-xl border border-caBorder bg-caSurface2 px-3 py-1.5 text-xs font-bold text-slate-300 hover:border-caPrimary/40 hover:text-white"
          >
            <ExternalLink size={12} />
            Open
          </a>
        </div>
      </div>

      {/* ── Tab bar ── */}
      <div className="flex shrink-0 items-center border-b border-caBorder bg-caSurface px-6">
        {TABS.map((tab) => (
          <button
            key={tab.id}
            onClick={() => setTab(tab.id)}
            className={`relative px-4 py-3 text-xs font-bold transition-colors ${
              activeTab === tab.id
                ? "border-b-2 border-caPrimary text-white"
                : "text-slate-500 hover:text-slate-300"
            }`}
          >
            {tab.label}
            {tab.id === "resolve" && isConflicted && (
              <span className="absolute right-2 top-2.5 h-1.5 w-1.5 rounded-full bg-caWarning" />
            )}
          </button>
        ))}
      </div>

      {/* ── Tab content ── */}
      <div className="min-h-0 flex-1 overflow-y-auto">
        {activeTab === "readiness"   && <ReadinessTab          prNumber={pr.number} />}
        {activeTab === "review"      && <ReviewTab             prNumber={pr.number} pr={pr} />}
        {activeTab === "description" && <DescriptionTab        prNumber={pr.number} pr={pr} />}
        {activeTab === "resolve"     && <ConflictResolutionTab prNumber={pr.number} pr={pr} />}
      </div>
    </div>
  );
}
