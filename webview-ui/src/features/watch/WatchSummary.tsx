import { AlertTriangle, CheckCircle2, FileWarning, GitCommit, TestTube2 } from "lucide-react";
import { useWatchStore } from "../../store/watchStore";

function SummaryCard({
  label,
  value,
  hint,
  icon,
}: {
  label: string;
  value: string | number;
  hint?: string;
  icon: React.ReactNode;
}) {
  return (
    <div className="rounded-2xl border border-caBorder bg-caSurface p-4">
      <div className="flex items-center justify-between">
        <span className="text-xs font-medium text-slate-400">{label}</span>
        <span className="text-caPrimary">{icon}</span>
      </div>
      <div className="mt-2 text-2xl font-bold text-white">{value}</div>
      {hint ? <div className="mt-1 text-xs text-slate-500">{hint}</div> : null}
    </div>
  );
}

export function WatchSummary() {
  const issues = useWatchStore((state) => state.issues);
  const testGaps = useWatchStore((state) => Object.values(state.testGaps));
  const impacts = useWatchStore((state) => Object.values(state.dependencyImpacts));
  const git = useWatchStore((state) => state.gitRecommendation);

  const criticalCount = issues.filter(
    (issue) => issue.severity === "critical" || issue.severity === "error"
  ).length;

  const filesCount = new Set(issues.map((issue) => issue.filePath)).size;
  const hasTestsMissing = testGaps.some((gap) => gap.missingTests);

  return (
    <aside className="space-y-3">
      <SummaryCard
        label="Issues"
        value={issues.length}
        hint={`${criticalCount} critical/error · ${filesCount} file(s)`}
        icon={<FileWarning size={18} />}
      />

      <SummaryCard
        label="Critical"
        value={criticalCount}
        hint={criticalCount > 0 ? "Needs attention" : "No blocker"}
        icon={<AlertTriangle size={18} />}
      />

      <SummaryCard
        label="Tests"
        value={hasTestsMissing ? "Missing" : "OK"}
        hint={testGaps[0]?.recommendation || "No test gap reported"}
        icon={<TestTube2 size={18} />}
      />

      <div className="rounded-2xl border border-caBorder bg-caSurface p-4">
        <div className="flex items-center justify-between">
          <span className="text-xs font-medium text-slate-400">Git readiness</span>
          {git?.shouldCommit ? (
            <CheckCircle2 size={18} className="text-caSuccess" />
          ) : (
            <GitCommit size={18} className="text-caPrimary" />
          )}
        </div>

        <div className="mt-2 text-sm font-bold text-white">
          {git ? (git.shouldCommit ? "Commit ready" : "Commit blocked") : "Waiting"}
        </div>

        <p className="mt-2 text-xs leading-5 text-slate-500">
          {git?.message || "No git recommendation yet."}
        </p>

        {git?.blockingReasons?.length ? (
          <ul className="mt-3 space-y-1 text-xs text-slate-400">
            {git.blockingReasons.slice(0, 3).map((reason) => (
              <li key={reason}>• {reason}</li>
            ))}
          </ul>
        ) : null}
      </div>

      {impacts.length ? (
        <div className="rounded-2xl border border-caBorder bg-caSurface p-4">
          <div className="text-xs font-medium text-slate-400">Dependency impact</div>
          <div className="mt-2 text-sm font-bold text-white">
            {impacts.reduce((total, item) => total + item.impactedFiles.length, 0)} impacted file(s)
          </div>
          <p className="mt-2 text-xs leading-5 text-slate-500">
            {impacts[0]?.reason || "Impact analysis available."}
          </p>
        </div>
      ) : null}
    </aside>
  );
}