import {
  AlertTriangle,
  Bot,
  CheckCircle2,
  Database,
  GitBranch,
  Rocket,
  ShieldAlert,
} from "lucide-react";
import { useCicdStore } from "../../store/cicdStore";

function tone(status: string) {
  if (status === "READY" || status === "success") {
    return "text-caSuccess border-caSuccess/30 bg-caSuccess/10";
  }

  if (status === "FAILED" || status === "failed") {
    return "text-caDanger border-caDanger/30 bg-caDanger/10";
  }

  return "text-caWarning border-caWarning/30 bg-caWarning/10";
}

export function RightPanel() {
  const {
    repoName,
    repoUrl,
    verdict,
    globalScore,
    pipelineDeclared,
    steps,
    issues,
  } = useCicdStore();

  const openIssues = issues.filter((issue) => !issue.applied);
  const fixedIssues = issues.filter((issue) => issue.applied);

  return (
    <aside className="hidden w-96 shrink-0 border-l border-caBorder bg-caSurface p-4 2xl:block">
      <div className="mb-4">
        <h2 className="flex items-center gap-2 text-sm font-black text-white">
          <Bot size={16} className="text-caPrimary" />
          AI Context
        </h2>

        <p className="mt-1 text-xs text-slate-400">
          Shared context used by ChatAgent, CI/CD, Smart Git and Watch modules.
        </p>
      </div>

      <div className="space-y-3">
        <div className="rounded-2xl border border-caBorder bg-caBg p-4">
          <div className="flex items-center gap-2 text-sm font-bold text-white">
            <GitBranch size={16} className="text-caInfo" />
            Active repository
          </div>

          <p className="mt-3 break-all text-xs text-slate-400">
            {repoUrl || "No GitHub repository URL provided yet."}
          </p>

          {repoName ? (
            <p className="mt-2 font-mono text-xs text-caInfo">{repoName}</p>
          ) : null}
        </div>

        <div className={`rounded-2xl border p-4 ${tone(verdict)}`}>
          <div className="flex items-center gap-2 text-sm font-bold">
            <Rocket size={16} />
            Pipeline status
          </div>

          <div className="mt-3 text-4xl font-black">{globalScore}</div>
          <p className="mt-1 text-xs opacity-80">
            {pipelineDeclared ? verdict : "Pipeline not declared"}
          </p>
        </div>

        <div className="rounded-2xl border border-caBorder bg-caBg p-4">
          <div className="flex items-center gap-2 text-sm font-bold text-white">
            <ShieldAlert size={16} className="text-caDanger" />
            Open problems
          </div>

          <div className="mt-3 text-3xl font-black text-white">
            {openIssues.length}
          </div>

          <p className="mt-1 text-xs text-slate-500">
            {fixedIssues.length} fix applied
          </p>
        </div>

        <div className="rounded-2xl border border-caBorder bg-caBg p-4">
          <div className="flex items-center gap-2 text-sm font-bold text-white">
            <Database size={16} className="text-caInfo" />
            Pipeline steps
          </div>

          <div className="mt-3 space-y-2">
            {steps.map((step) => (
              <div
                key={step.id}
                className="flex items-center justify-between rounded-xl bg-caSurface p-2 text-xs"
              >
                <span className="text-slate-300">{step.label}</span>

                <span
                  className={
                    step.status === "success"
                      ? "text-caSuccess"
                      : step.status === "failed"
                        ? "text-caDanger"
                        : step.status === "warning"
                          ? "text-caWarning"
                          : "text-slate-500"
                  }
                >
                  {step.status}
                </span>
              </div>
            ))}
          </div>
        </div>

        <div className="rounded-2xl border border-caPrimary/30 bg-caPrimary/10 p-4">
          <div className="flex items-center gap-2 text-sm font-bold text-white">
            {openIssues.length ? (
              <AlertTriangle size={16} className="text-caWarning" />
            ) : (
              <CheckCircle2 size={16} className="text-caSuccess" />
            )}
            Next best action
          </div>

          <p className="mt-2 text-xs leading-5 text-slate-300">
            {openIssues.length
              ? "Open CI/CD page, review failed steps and apply fixes one by one."
              : "All visible problems are fixed. You can re-analyze the pipeline or ask ChatAgent for a deployment summary."}
          </p>
        </div>
      </div>
    </aside>
  );
}