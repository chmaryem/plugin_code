import { useState } from "react";
import { Download, RefreshCw, Trash2, Upload } from "lucide-react";
import { useSettingsStore } from "../../../store/settingsStore";
import { DangerZone } from "../components/DangerZone";
import { Toggle } from "../components/Toggle";
import { SettingRow } from "../components/SettingRow";
import { settingsApi } from "../../../api/settingsApi";
import { useAuthStore } from "../../../store/authStore";

export function AdvancedSettings() {
  const { clearCache, loadSettings, loadStatus } = useSettingsStore();
  const { clearSession } = useAuthStore();

  const [debugLogs, setDebugLogs] = useState(false);
  const [showLatency, setShowLatency] = useState(false);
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
        <h2 className="text-base font-semibold text-white mb-1">Advanced</h2>
        <p className="text-xs text-slate-400">
          Diagnostics, maintenance tools, and destructive operations.
        </p>
      </div>

      <div className="rounded-xl border border-caBorder bg-caBg px-4 py-1">
        <p className="text-xs font-semibold text-slate-400 uppercase tracking-wider py-3">
          Diagnostics
        </p>

        <SettingRow
          label="Debug logs"
          description="Output verbose logs to browser console."
        >
          <Toggle checked={debugLogs} onChange={setDebugLogs} />
        </SettingRow>

        <SettingRow
          label="Show API latency"
          description="Display request duration next to each API call."
        >
          <Toggle checked={showLatency} onChange={setShowLatency} />
        </SettingRow>
      </div>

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
        </div>

        {cacheMsg && (
          <p className="text-xs text-caSuccess">{cacheMsg}</p>
        )}
      </div>

      <div className="rounded-xl border border-caBorder bg-caBg px-4 py-4 space-y-3">
        <p className="text-xs font-semibold text-slate-400 uppercase tracking-wider">
          Import / Export
        </p>
        <p className="text-xs text-slate-500">
          Exported files never contain secrets or tokens — only configuration values.
        </p>

        <div className="flex gap-2">
          <button
            onClick={exportSettings}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-caSurface2 text-slate-300 hover:text-white hover:bg-slate-600 transition"
          >
            <Download size={12} />
            Export Settings JSON
          </button>
        </div>
      </div>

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
            description: "Resets theme, density, and display settings to factory defaults.",
            confirmText: "reset ui",
            onConfirm: async () => {
              const { resetUser } = useSettingsStore.getState();
              await resetUser();
            },
          },
          {
            label: "Reset AI settings",
            description: "Resets all AI behavior settings to factory defaults.",
            confirmText: "reset ai",
            onConfirm: async () => {
              const { resetAI } = useSettingsStore.getState();
              await resetAI();
            },
          },
        ]}
      />
    </div>
  );
}
