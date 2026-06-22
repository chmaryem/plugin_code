import { Bot, GitPullRequest, Wrench, Zap, ChevronRight } from "lucide-react";
import type { HistoryEvent } from "../../../api/historyApi";

interface Props {
  event: HistoryEvent;
  isSelected: boolean;
  onClick: () => void;
}

const MODULE_META: Record<string, { icon: React.ReactNode; color: string; bg: string }> = {
  chat: {
    icon: <Bot size={13} />,
    color: "text-violet-400",
    bg: "bg-violet-500/10 border-violet-500/20",
  },
  cicd: {
    icon: <Zap size={13} />,
    color: "text-amber-400",
    bg: "bg-amber-500/10 border-amber-500/20",
  },
  smart_git: {
    icon: <GitPullRequest size={13} />,
    color: "text-sky-400",
    bg: "bg-sky-500/10 border-sky-500/20",
  },
  fixes: {
    icon: <Wrench size={13} />,
    color: "text-emerald-400",
    bg: "bg-emerald-500/10 border-emerald-500/20",
  },
};

const MODULE_LABELS: Record<string, string> = {
  chat:      "ChatAgent",
  cicd:      "CI/CD",
  smart_git: "Smart Git",
  fixes:     "Fixes",
};

const SEVERITY_BADGE: Record<string, string> = {
  info:     "bg-slate-700/60 text-slate-300",
  warning:  "bg-amber-500/15 text-amber-300",
  error:    "bg-rose-500/15 text-rose-400",
  critical: "bg-rose-700/20 text-rose-300",
};

const STATUS_BADGE: Record<string, string> = {
  completed: "bg-emerald-500/10 text-emerald-400",
  failed:    "bg-rose-500/10 text-rose-400",
  pending:   "bg-amber-500/10 text-amber-400",
};

function relativeTime(iso: string): string {
  const diff = Date.now() - new Date(iso).getTime();
  const mins = Math.floor(diff / 60000);
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  return `${Math.floor(hours / 24)}d ago`;
}

export function HistoryTimelineItem({ event, isSelected, onClick }: Props) {
  const meta = MODULE_META[event.source_module] ?? MODULE_META.chat;
  const moduleLabel = MODULE_LABELS[event.source_module] ?? event.source_module;

  return (
    <button
      onClick={onClick}
      className={`group w-full rounded-2xl border p-4 text-left transition ${
        isSelected
          ? "border-caPrimary/50 bg-caPrimary/8"
          : "border-caBorder bg-caSurface hover:border-caBorder/80 hover:bg-caSurface2/40"
      }`}
    >
      <div className="flex items-start gap-3">
        {/* Module icon */}
        <div
          className={`mt-0.5 grid h-7 w-7 shrink-0 place-items-center rounded-lg border ${meta.bg} ${meta.color}`}
        >
          {meta.icon}
        </div>

        {/* Content */}
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2 flex-wrap">
            <span className={`text-[10px] font-bold uppercase tracking-wider ${meta.color}`}>
              {moduleLabel}
            </span>
            <span
              className={`rounded-md px-1.5 py-0.5 text-[10px] font-semibold ${
                STATUS_BADGE[event.status] ?? STATUS_BADGE.completed
              }`}
            >
              {event.status}
            </span>
            {event.severity !== "info" && (
              <span
                className={`rounded-md px-1.5 py-0.5 text-[10px] font-semibold ${
                  SEVERITY_BADGE[event.severity] ?? SEVERITY_BADGE.info
                }`}
              >
                {event.severity}
              </span>
            )}
            <span className="ml-auto text-[10px] text-slate-500">
              {relativeTime(event.created_at)}
            </span>
          </div>

          <p className="mt-1 truncate text-sm font-semibold text-white">{event.title}</p>

          {event.summary && (
            <p className="mt-0.5 line-clamp-2 text-xs leading-5 text-slate-400">
              {event.summary}
            </p>
          )}
        </div>

        {/* Chevron */}
        <ChevronRight
          size={14}
          className="mt-1 shrink-0 text-slate-600 transition group-hover:text-slate-400"
        />
      </div>
    </button>
  );
}
