import {
  Bot,
  ExternalLink,
  FileCode2,
  FlaskConical,
  GitPullRequestArrow,
  Sparkles,
} from "lucide-react";
import type { WatchIssue } from "../../store/watchStore";
import { useWatchStore } from "../../store/watchStore";
import { postToExtension } from "../../bridge/vscodeApi";
import { SeverityBadge } from "./SeverityBadge";
import { CodeDiffPreview } from "./CodeDiffPreview";

interface IssueCardProps {
  issue: WatchIssue;
}

function actionClass(primary = false) {
  return [
    "inline-flex items-center justify-center gap-2 rounded-xl border px-3 py-2 text-xs font-semibold transition",
    primary
      ? "border-caPrimary/40 bg-caPrimary/20 text-blue-100 hover:bg-caPrimary/30"
      : "border-caBorder bg-caSurface2 text-slate-200 hover:border-caPrimary/40 hover:bg-caSurface",
  ].join(" ");
}

export function IssueCard({ issue }: IssueCardProps) {
  const selectedIssueId = useWatchStore((state) => state.selectedIssueId);
  const selectIssue = useWatchStore((state) => state.selectIssue);
  const expanded = selectedIssueId === issue.id;

  const fix = issue.fix || {
    title: issue.title,
    line: issue.line,
    current_code: issue.current_code,
    fixed_code: issue.fixed_code,
    explanation: issue.fix_explanation || issue.suggestion,
    fix_preview: issue.fix_preview,
    file_path: issue.filePath,
  };

  function send(type: string) {
    postToExtension(type, {
      filePath: issue.filePath,
      issue,
      fix,
    });
  }

  return (
    <article
      className={[
        "overflow-hidden rounded-2xl border bg-caSurface shadow-xl shadow-black/10 transition",
        expanded ? "border-caPrimary/50" : "border-caBorder hover:border-slate-600",
      ].join(" ")}
    >
      <button
        type="button"
        onClick={() => selectIssue(issue.id)}
        className="flex w-full items-start gap-3 p-4 text-left"
      >
        <div
          className={[
            "mt-1 h-2.5 w-2.5 shrink-0 rounded-full",
            issue.severity === "critical" || issue.severity === "error"
              ? "bg-red-400"
              : issue.severity === "warning"
                ? "bg-amber-300"
                : "bg-sky-300",
          ].join(" ")}
        />

        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="min-w-0 truncate text-sm font-bold text-white">
              {issue.title}
            </h3>
            <SeverityBadge severity={issue.severity} />
            {issue.line ? (
              <span className="rounded-full bg-caBg px-2 py-0.5 text-[10px] font-semibold text-slate-400">
                L. {issue.line}
              </span>
            ) : null}
          </div>

          <p className="mt-2 line-clamp-2 text-xs leading-5 text-slate-400">
            {issue.message}
          </p>

          <div className="mt-2 flex items-center gap-2 text-[11px] text-slate-500">
            <FileCode2 size={13} />
            <span className="truncate">{issue.fileName}</span>
            {issue.rule ? <span>· {issue.rule}</span> : null}
          </div>
        </div>
      </button>

      {expanded ? (
        <div className="border-t border-caBorder p-4">
          {issue.suggestion ? (
            <div className="mb-3 rounded-xl border border-caBorder bg-caBg p-3">
              <div className="mb-1 flex items-center gap-2 text-xs font-semibold text-slate-300">
                <Sparkles size={14} className="text-caPrimary" />
                AI recommendation
              </div>
              <p className="text-xs leading-5 text-slate-400">{issue.suggestion}</p>
            </div>
          ) : null}

          <CodeDiffPreview
            currentCode={issue.current_code || issue.fix?.current_code}
            fixedCode={issue.fixed_code || issue.fix?.fixed_code}
          />

          <div className="mt-4 grid grid-cols-2 gap-2 xl:grid-cols-5">
            <button className={actionClass(true)} onClick={() => send("previewFix")}>
              <GitPullRequestArrow size={14} />
              Preview
            </button>

            <button className={actionClass(true)} onClick={() => send("applyFix")}>
              <Sparkles size={14} />
              Apply fix
            </button>

            <button className={actionClass()} onClick={() => send("askAI")}>
              <Bot size={14} />
              Ask AI
            </button>

            <button className={actionClass()} onClick={() => send("generateTests")}>
              <FlaskConical size={14} />
              Tests
            </button>

            <button className={actionClass()} onClick={() => send("openFile")}>
              <ExternalLink size={14} />
              Open file
            </button>
          </div>
        </div>
      ) : null}
    </article>
  );
}