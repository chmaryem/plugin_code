import { useState } from "react";
import { Download, Lock, RefreshCw, Shield, Trash2 } from "lucide-react";
import { useSettingsStore } from "../../../store/settingsStore";
import { StatusBadge } from "../components/StatusBadge";
import { DangerZone } from "../components/DangerZone";
import { settingsApi } from "../../../api/settingsApi";
import { useAuthStore } from "../../../store/authStore";

export function SecuritySettingsSection() {
  const { clearCache, loadSettings, loadStatus, resetUser, resetAI } = useSettingsStore();
  const { user, clearSession } = useAuthStore();

  const [cacheMsg, setCacheMsg] = useState<string | null>(null);

  async function handleClearCache() {
    const result = await clearCache();
    setCacheMsg(result.message);
    setTimeout(() => setCacheMsg(null), 4000);
  }

  async function exportSettings() {
    const data = await settingsApi.export();
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "code_auditor_settings.json";
    a.click();
    URL.revokeObjectURL(url);
  }

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-base font-semibold text-white mb-1">Security &amp; Maintenance</h2>
        <p className="text-xs text-slate-400">
          Session information, data-protection rules, and maintenance tools.
        </p>
      </div>

      {/* ── Current session ─────────────────────────────────────────────── */}
      <div className="rounded-xl border border-caBorder bg-caBg px-4 py-4 space-y-2.5">
        <p className="text-xs font-semibold text-slate-400 uppercase tracking-wider mb-2">
          Current Session
        </p>

        <div className="flex items-center justify-between text-sm">
          <span className="text-slate-400">Authenticated as</span>
          <span className="text-white font-medium">{user?.email ?? "—"}</span>
        </div>
        <div className="flex items-center justify-between text-sm">
          <span className="text-slate-400">Role</span>
          <span className="text-slate-300">{user?.role ?? "Developer"}</span>
        </div>
        <div className="flex items-center justify-between text-sm">
          <span className="text-slate-400">Authentication mode</span>
          <StatusBadge variant="success" label="JWT + Email OTP" compact />
        </div>
        <div className="flex items-center justify-between text-sm">
          <span className="text-slate-400">Session status</span>
          <StatusBadge variant="success" label="Active" compact />
        </div>
      </div>

      {/* ── Data-protection rules (informational, always true) ──────────── */}
      <div className="rounded-xl border border-caBorder bg-caBg px-4 py-4">
        <p className="text-xs font-semibold text-slate-400 uppercase tracking-wider mb-3">
          Data Protection
        </p>
        <div className="space-y-2">
          {[
            { icon: Shield, label: "user_id always resolved from JWT token server-side." },
            { icon: Lock,   label: "Secrets are never returned in API responses." },
            { icon: Lock,   label: "localStorage only stores non-sensitive UI preferences." },
            { icon: Shield, label: "Settings changes are written to an immutable audit log." },
          ].map(({ icon: Icon, label }) => (
            <div key={label} className="flex items-start gap-2 text-xs text-slate-400">
              <Icon size={12} className="text-caSuccess mt-0.5 shrink-0" />
              {label}
            </div>
          ))}
        </div>
      </div>

      {/* ── Maintenance ─────────────────────────────────────────────────── */}
      <div className="rounded-xl border border-caBorder bg-caBg px-4 py-4 space-y-3">
        <p className="text-xs font-semibold text-slate-400 uppercase tracking-wider">
          Maintenance
        </p>

        <div className="flex flex-wrap gap-2">
          <button
            onClick={() => loadStatus()}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-caSurface2 text-slate-300 hover:text-white hover:bg-slate-600 transition"
          >
            <RefreshCw size={12} />
            Refresh Status
          </button>

          <button
            onClick={handleClearCache}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-caSurface2 text-slate-300 hover:text-white hover:bg-slate-600 transition"
          >
            <Trash2 size={12} />
            Clear Redis Cache
          </button>

          <button
            onClick={() => loadSettings()}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-caSurface2 text-slate-300 hover:text-white hover:bg-slate-600 transition"
          >
            <RefreshCw size={12} />
            Reload Settings
          </button>

          <button
            onClick={exportSettings}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-caSurface2 text-slate-300 hover:text-white hover:bg-slate-600 transition"
          >
            <Download size={12} />
            Export Settings JSON
          </button>
        </div>

        <p className="text-xs text-slate-500">
          Exported files never contain secrets or tokens — only configuration values.
        </p>

        {cacheMsg && <p className="text-xs text-caSuccess">{cacheMsg}</p>}
      </div>

      {/* ── Danger zone ─────────────────────────────────────────────────── */}
      <DangerZone
        actions={[
          {
            label: "Clear local session",
            description: "Signs you out and clears the local auth token.",
            confirmText: "clear session",
            onConfirm: async () => clearSession(),
          },
          {
            label: "Clear Redis cache",
            description: "Deletes all cached data for your account (session, repo context, status).",
            confirmText: "clear cache",
            onConfirm: async () => { await clearCache(); },
          },
          {
            label: "Reset UI preferences",
            description: "Resets theme and density to factory defaults.",
            confirmText: "reset ui",
            onConfirm: async () => { await resetUser(); },
          },
          {
            label: "Reset AI settings",
            description: "Resets all AI behavior settings to factory defaults.",
            confirmText: "reset ai",
            onConfirm: async () => { await resetAI(); },
          },
        ]}
      />
    </div>
  );
}
