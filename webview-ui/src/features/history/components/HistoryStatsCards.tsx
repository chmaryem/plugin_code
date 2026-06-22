import { Bot, GitPullRequest, Wrench, Zap, AlertTriangle, Clock, TrendingUp } from "lucide-react";
import type { HistorySummary } from "../../../api/historyApi";

interface Props {
  summary: HistorySummary;
  loading: boolean;
}

interface CardProps {
  icon: React.ReactNode;
  label: string;
  value: string | number;
  color: string;
  loading: boolean;
  delta?: number;
}

function DeltaBadge({ delta }: { delta: number }) {
  if (delta === 0) return null;
  return (
    <span className="flex items-center gap-0.5 rounded-md bg-emerald-500/10 px-1.5 py-0.5 text-[10px] font-bold text-emerald-400">
      <TrendingUp size={9} />
      +{delta}
    </span>
  );
}

function Card({ icon, label, value, color, loading, delta }: CardProps) {
  return (
    <div className="flex items-center gap-3 rounded-2xl border border-caBorder bg-caSurface p-4 transition hover:border-caBorder/80">
      <div className={`grid h-9 w-9 shrink-0 place-items-center rounded-xl ${color}`}>
        {icon}
      </div>
      <div className="min-w-0 flex-1">
        <p className="truncate text-[11px] font-medium text-slate-400">{label}</p>
        {loading ? (
          <div className="mt-1 h-5 w-10 animate-pulse rounded bg-caSurface2" />
        ) : (
          <div className="flex items-center gap-2">
            <p className="text-lg font-black leading-tight text-white">{value}</p>
            {delta !== undefined && <DeltaBadge delta={delta} />}
          </div>
        )}
      </div>
    </div>
  );
}

function relativeTime(iso: string | null): string {
  if (!iso) return "—";
  const diff = Date.now() - new Date(iso).getTime();
  const mins = Math.floor(diff / 60000);
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  return `${Math.floor(hours / 24)}d ago`;
}

export function HistoryStatsCards({ summary, loading }: Props) {
  return (
    <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
      <Card
        icon={<Bot size={16} className="text-violet-400" />}
        label="Conversations"
        value={summary.conversations_count}
        color="bg-violet-500/10"
        loading={loading}
        delta={summary.conversations_this_week}
      />
      <Card
        icon={<Zap size={16} className="text-amber-400" />}
        label="CI/CD Analyses"
        value={summary.cicd_analyses_count}
        color="bg-amber-500/10"
        loading={loading}
        delta={summary.cicd_this_week}
      />
      <Card
        icon={<GitPullRequest size={16} className="text-sky-400" />}
        label="Git Reviews"
        value={summary.git_reviews_count}
        color="bg-sky-500/10"
        loading={loading}
        delta={summary.git_reviews_this_week}
      />
      <Card
        icon={<Wrench size={16} className="text-emerald-400" />}
        label="Fixes Applied"
        value={summary.fixes_count}
        color="bg-emerald-500/10"
        loading={loading}
        delta={summary.fixes_this_week}
      />
      <Card
        icon={<AlertTriangle size={16} className="text-rose-400" />}
        label="Open Issues"
        value={summary.open_issues_count}
        color="bg-rose-500/10"
        loading={loading}
      />
      <Card
        icon={<Clock size={16} className="text-slate-400" />}
        label="Last Activity"
        value={relativeTime(summary.last_activity)}
        color="bg-slate-700/40"
        loading={loading}
      />
    </div>
  );
}
