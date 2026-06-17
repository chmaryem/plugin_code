import { useState } from "react";
import { Zap, ChevronDown, ChevronRight, Loader2, RefreshCw } from "lucide-react";
import { MarkdownMessage } from "../../chat/MarkdownMessage";
import { useGitCloudStore } from "../../../store/gitCloudStore";

// ── Typed shape from the backend cross_pr_report dict ────────────────────────

interface ConflictItem {
  file_path:  string;
  pr_numbers: number[];
  pr_titles:  string[];
  risk_level: "HIGH" | "MEDIUM" | "LOW";
  note:       string;
}

interface CrossPrReport {
  repo?:             string;
  total_open_prs?:   number;
  has_conflicts?:    boolean;
  high_risk_count?:  number;
  medium_risk_count?: number;
  conflicts?:        ConflictItem[];
  pr_summaries?:     unknown[];
  error?:            string | null;
}

// ─────────────────────────────────────────────────────────────────────────────

export function ConflictRadar() {
  const [expanded, setExpanded] = useState(false);
  const { conflictReport, loadingConflicts, runConflictRadar, prs, owner, repo } =
    useGitCloudStore();

  const hasResult  = !!conflictReport?.response;
  const raw        = (conflictReport?.cross_pr_report ?? {}) as CrossPrReport;

  const conflicts   = raw.conflicts ?? [];
  const highCount   = raw.high_risk_count   ?? conflicts.filter((c) => c.risk_level === "HIGH").length;
  const mediumCount = raw.medium_risk_count ?? conflicts.filter((c) => c.risk_level === "MEDIUM").length;
  const totalPrs    = raw.total_open_prs ?? prs.length;
  const totalFiles  = conflicts.length;

  return (
    <div
      className={`shrink-0 border-t border-caBorder bg-caSurface transition-all duration-300 ${
        expanded ? "h-80" : "h-12"
      }`}
    >
      {/* ── Header — always visible ──────────────────────────────────────── */}
      <div
        className="flex h-12 cursor-pointer items-center justify-between px-5"
        onClick={() => setExpanded((v) => !v)}
      >
        <div className="flex items-center gap-2">
          {expanded ? (
            <ChevronDown size={14} className="text-slate-500" />
          ) : (
            <ChevronRight size={14} className="text-slate-500" />
          )}
          <Zap size={13} className="text-caWarning" />
          <span className="text-[10px] font-black uppercase tracking-[0.2em] text-slate-400">
            Conflict Radar
          </span>

          {/* Collapsed badges */}
          {!expanded && totalFiles > 0 && (
            <span className="rounded-full border border-caDanger/30 bg-caDanger/10 px-1.5 py-px text-[9px] font-black text-caDanger">
              {totalFiles} overlap{totalFiles !== 1 ? "s" : ""}
            </span>
          )}
          {!expanded && prs.length >= 2 && !hasResult && !loadingConflicts && (
            <span className="rounded-full border border-caWarning/20 bg-caWarning/10 px-1.5 py-px text-[9px] font-semibold text-caWarning">
              {prs.length} PRs · check conflicts
            </span>
          )}
        </div>

        {expanded && (
          <div onClick={(e) => e.stopPropagation()}>
            <button
              onClick={() => void runConflictRadar()}
              disabled={loadingConflicts || !owner || !repo}
              className="flex items-center gap-1.5 rounded-lg border border-caBorder bg-caSurface2 px-2.5 py-1 text-[10px] font-bold text-slate-300 hover:border-caWarning/40 disabled:opacity-40"
            >
              {loadingConflicts ? (
                <Loader2 size={10} className="animate-spin" />
              ) : (
                <RefreshCw size={10} />
              )}
              Run Analysis
            </button>
          </div>
        )}
      </div>

      {/* ── Content ──────────────────────────────────────────────────────── */}
      {expanded && (
        <div className="h-[calc(100%-3rem)] overflow-y-auto px-5 pb-4">

          {/* Loading */}
          {loadingConflicts && (
            <div className="flex items-center gap-2 py-4 text-sm text-slate-500">
              <Loader2 size={15} className="animate-spin text-caWarning" />
              Scanning cross-PR file overlaps…
            </div>
          )}

          {/* Empty CTA */}
          {!loadingConflicts && !hasResult && (
            <div className="flex flex-col gap-2 py-4">
              <p className="text-xs text-slate-500">
                Run Cross-PR Analysis to detect files modified simultaneously across{" "}
                {prs.length > 0 ? `${prs.length} open PRs` : "open PRs"}.
                Overlapping files are high-risk for merge conflicts.
              </p>
              {(!owner || !repo) && (
                <p className="text-xs text-caDanger">Set owner/repo first.</p>
              )}
            </div>
          )}

          {/* Results */}
          {!loadingConflicts && hasResult && (
            <div className="flex flex-col gap-3 pt-1">

              {/* Stats bar */}
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-[10px] text-slate-500">{totalPrs} PRs analysées</span>
                {highCount > 0 && (
                  <span className="rounded-full border border-caDanger/30 bg-caDanger/10 px-2 py-0.5 text-[9px] font-black text-caDanger">
                    {highCount} HIGH
                  </span>
                )}
                {mediumCount > 0 && (
                  <span className="rounded-full border border-caWarning/30 bg-caWarning/10 px-2 py-0.5 text-[9px] font-black text-caWarning">
                    {mediumCount} MEDIUM
                  </span>
                )}
                {totalFiles === 0 && (
                  <span className="rounded-full border border-caSuccess/30 bg-caSuccess/10 px-2 py-0.5 text-[9px] font-black text-caSuccess">
                    Aucun conflit détecté
                  </span>
                )}
              </div>

              {/* Conflict list */}
              {conflicts.length > 0 && (
                <div className="flex flex-col gap-1.5">
                  {conflicts.map((c, i) => (
                    <div
                      key={i}
                      className="flex items-start gap-2.5 rounded-xl border border-caBorder bg-caSurface2 px-3 py-2"
                    >
                      <span
                        className={`mt-1 h-2 w-2 flex-shrink-0 rounded-full ${
                          c.risk_level === "HIGH" ? "bg-caDanger" : "bg-caWarning"
                        }`}
                      />
                      <div className="min-w-0 flex-1">
                        <p className="truncate font-mono text-[10px] font-bold text-slate-300">
                          {c.file_path}
                        </p>
                        <p className="mt-0.5 text-[9px] leading-relaxed text-slate-500">
                          PRs : {c.pr_numbers?.map((n: number) => `#${n}`).join(", ")}
                          {c.note ? ` — ${c.note}` : ""}
                        </p>
                      </div>
                    </div>
                  ))}
                </div>
              )}

              {/* Markdown fallback — recommendation section */}
              <div className="border-t border-caBorder pt-2">
                <MarkdownMessage content={conflictReport!.response} />
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
