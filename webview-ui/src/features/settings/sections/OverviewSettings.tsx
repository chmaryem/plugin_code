import { useEffect } from "react";
import {
  Bot,
  Database,
  GitBranch,
  Loader2,
  RefreshCw,
  Rocket,
  Server,
  Trash2,
  Zap,
} from "lucide-react";
import { useSettingsStore } from "../../../store/settingsStore";
import { StatusBadge, statusVariant } from "../components/StatusBadge";
import { TestConnectionButton } from "../components/TestConnectionButton";

export function OverviewSettings() {
  const { status, statusLoading, loadStatus, testConnection, clearCache } = useSettingsStore();

  useEffect(() => {
    loadStatus();
  }, []);

  const items = status
    ? [
        { icon: Server,    label: "Backend API", comp: status.backend  },
        { icon: Database,  label: "PostgreSQL",  comp: status.postgres },
        { icon: Zap,       label: "Redis",       comp: status.redis    },
        { icon: GitBranch, label: "GitHub",      comp: status.github   },
        { icon: Bot,       label: "AI Service",  comp: status.ai       },
        { icon: Rocket,    label: "CI/CD",       comp: status.cicd     },
      ]
    : [];

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-base font-semibold text-white mb-1">System Status</h2>
        <p className="text-xs text-slate-400">
          Live health of all connected services. Refresh to get current state.
        </p>
      </div>

      {statusLoading && !status && (
        <div className="flex items-center gap-2 text-slate-400 text-sm">
          <Loader2 size={14} className="animate-spin" />
          Checking system status…
        </div>
      )}

      {status && (
        <div className="grid gap-3 sm:grid-cols-2">
          {items.map(({ icon: Icon, label, comp }) => (
            <div
              key={label}
              className="flex items-center justify-between rounded-xl bg-caBg border border-caBorder px-4 py-3"
            >
              <div className="flex items-center gap-3">
                <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-caSurface2">
                  <Icon size={15} className="text-slate-400" />
                </div>
                <div>
                  <p className="text-sm font-medium text-white">{label}</p>
                  {comp.detail && (
                    <p className="text-xs text-slate-500 truncate max-w-[140px]">{comp.detail}</p>
                  )}
                </div>
              </div>
              <StatusBadge
                variant={statusVariant(comp.ok)}
                label={comp.label}
                latency={comp.latency_ms}
                compact
              />
            </div>
          ))}
        </div>
      )}

      {status?.active_repo && (
        <div className="rounded-xl bg-caBg border border-caBorder px-4 py-3">
          <div className="flex items-center gap-2">
            <GitBranch size={14} className="text-caPrimary" />
            <span className="text-sm text-white font-medium">Active Repository</span>
          </div>
          <p className="mt-1 text-xs text-slate-300 font-mono">{status.active_repo}</p>
        </div>
      )}

      <div>
        <h3 className="text-sm font-semibold text-white mb-3">Quick Actions</h3>
        <div className="flex flex-wrap gap-2">
          <TestConnectionButton
            label="Test Backend"
            onTest={() => testConnection("backend")}
          />
          <TestConnectionButton
            label="Test PostgreSQL"
            onTest={() => testConnection("postgres")}
          />
          <TestConnectionButton
            label="Test Redis"
            onTest={() => testConnection("redis")}
          />
          <TestConnectionButton
            label="Test GitHub"
            onTest={() => testConnection("github")}
          />

          <button
            onClick={() => clearCache()}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-caSurface2 text-slate-300 hover:text-white hover:bg-slate-600 transition"
          >
            <Trash2 size={12} />
            Clear Cache
          </button>

          <button
            onClick={() => loadStatus()}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-caSurface2 text-slate-300 hover:text-white hover:bg-slate-600 transition"
          >
            <RefreshCw size={12} />
            Refresh Status
          </button>
        </div>
      </div>

      <div className="rounded-xl bg-caPrimary/5 border border-caPrimary/10 px-4 py-3">
        <p className="text-xs text-slate-400 leading-relaxed">
          <span className="font-medium text-slate-300">PostgreSQL</span> stores durable data
          (users, conversations, history, settings).{" "}
          <span className="font-medium text-slate-300">Redis</span> is used for cache, sessions,
          and temporary runtime state. Neither stores secrets in plaintext.
        </p>
      </div>
    </div>
  );
}
