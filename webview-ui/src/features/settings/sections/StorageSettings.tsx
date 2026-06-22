import { useEffect } from "react";
import { Database, RefreshCw, Trash2, Zap } from "lucide-react";
import { useSettingsStore } from "../../../store/settingsStore";
import { StatusBadge, statusVariant } from "../components/StatusBadge";
import { TestConnectionButton } from "../components/TestConnectionButton";

export function StorageSettings() {
  const { status, statusLoading, loadStatus, testConnection, clearCache } = useSettingsStore();

  useEffect(() => {
    loadStatus();
  }, []);

  const pg = status?.postgres;
  const redis = status?.redis;

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-base font-semibold text-white mb-1">Storage</h2>
        <p className="text-xs text-slate-400">
          Monitor your persistent storage and cache layers.
        </p>
      </div>

      <div className="rounded-xl bg-caPrimary/5 border border-caPrimary/10 px-4 py-3">
        <p className="text-xs text-slate-300 leading-relaxed">
          <span className="font-semibold text-white">PostgreSQL</span> is the source of truth for
          all durable data: users, conversations, messages, history, settings, CI/CD reports, and
          Git reviews.{" "}
          <span className="font-semibold text-white">Redis</span> is used for short-lived data:
          sessions, streaming buffers, response cache, rate limits, and background job locks.
        </p>
      </div>

      <div className="rounded-xl border border-caBorder bg-caBg overflow-hidden">
        <div className="flex items-center gap-3 px-4 py-4 border-b border-caBorder">
          <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-blue-500/10">
            <Database size={16} className="text-blue-400" />
          </div>
          <div className="flex-1">
            <p className="text-sm font-semibold text-white">PostgreSQL</p>
            <p className="text-xs text-slate-400">Primary relational database</p>
          </div>
          {pg && (
            <StatusBadge
              variant={statusVariant(pg.ok)}
              label={pg.ok ? "Connected" : "Error"}
              latency={pg.latency_ms}
              compact
            />
          )}
        </div>

        <div className="px-4 py-3 space-y-2.5">
          {[
            { label: "Database",              value: pg?.ok ? "ca_prod (masked)" : "—" },
            { label: "Migration status",      value: pg?.ok ? "Up to date" : "Unknown" },
            { label: "Response time",         value: pg ? `${pg.latency_ms ?? "—"}ms` : "—" },
            { label: "Conversation storage",  value: pg?.ok ? "Active" : "Unavailable" },
            { label: "History persistence",   value: pg?.ok ? "Active" : "Unavailable" },
            { label: "Settings storage",      value: pg?.ok ? "Active" : "Unavailable" },
          ].map(({ label, value }) => (
            <div key={label} className="flex items-center justify-between text-sm">
              <span className="text-slate-400">{label}</span>
              <span className="text-slate-200 font-mono text-xs">{value}</span>
            </div>
          ))}
        </div>

        <div className="flex gap-2 px-4 py-3 border-t border-caBorder bg-caSurface">
          <TestConnectionButton
            label="Test PostgreSQL"
            onTest={() => testConnection("postgres")}
          />
        </div>
      </div>

      <div className="rounded-xl border border-caBorder bg-caBg overflow-hidden">
        <div className="flex items-center gap-3 px-4 py-4 border-b border-caBorder">
          <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-red-500/10">
            <Zap size={16} className="text-red-400" />
          </div>
          <div className="flex-1">
            <p className="text-sm font-semibold text-white">Redis</p>
            <p className="text-xs text-slate-400">Cache, sessions &amp; streaming</p>
          </div>
          {redis && (
            <StatusBadge
              variant={statusVariant(redis.ok)}
              label={redis.ok ? "Connected" : "Error"}
              latency={redis.latency_ms}
              compact
            />
          )}
        </div>

        <div className="px-4 py-3 space-y-2.5">
          {[
            { label: "Key namespace",    value: "ca:*" },
            { label: "Session TTL",      value: "1440 min" },
            { label: "Cache TTL",        value: "5 min (settings)" },
            { label: "Rate limit TTL",   value: "60s" },
            { label: "Status",           value: redis?.ok ? "Active" : "Unavailable" },
          ].map(({ label, value }) => (
            <div key={label} className="flex items-center justify-between text-sm">
              <span className="text-slate-400">{label}</span>
              <span className="text-slate-200 font-mono text-xs">{value}</span>
            </div>
          ))}
        </div>

        <div className="flex gap-2 px-4 py-3 border-t border-caBorder bg-caSurface">
          <TestConnectionButton
            label="Test Redis"
            onTest={() => testConnection("redis")}
          />
          <button
            onClick={() => clearCache()}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-caSurface2 text-slate-300 hover:text-white hover:bg-slate-600 transition"
          >
            <Trash2 size={12} />
            Clear Cache
          </button>
        </div>
      </div>

      <div className="rounded-xl border border-caBorder bg-caBg px-4 py-3">
        <p className="text-xs font-semibold text-slate-400 uppercase tracking-wider mb-3">
          Data Tables (PostgreSQL)
        </p>
        <div className="grid grid-cols-2 gap-1.5">
          {[
            "users", "projects", "conversations", "messages",
            "analysis_runs", "cicd_reports", "git_reports", "test_generation_runs",
            "history_events", "dashboard_fixes", "project_memory_facts", "kb_entries",
            "audit_logs", "notifications", "user_settings", "ai_settings",
            "git_settings", "cicd_settings", "security_settings", "settings_audit_log",
          ].map((table) => (
            <div key={table} className="flex items-center gap-1.5 text-xs">
              <span className="h-1.5 w-1.5 rounded-full bg-caSuccess/60" />
              <span className="font-mono text-slate-400">{table}</span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
