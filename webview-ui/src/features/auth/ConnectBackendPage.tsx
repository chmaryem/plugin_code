import { useState } from "react";
import { useHealth } from "../../hooks/useHealth";
import { useBackendStore } from "../../store/backendStore";
import { useSettingsStore } from "../../store/settingsStore";
import { useUiStore } from "../../store/uiStore";

export function ConnectBackendPage() {
  const backendUrl = useSettingsStore((state) => state.backendUrl);
  const authToken = useSettingsStore((state) => state.authToken);
  const setBackendUrl = useSettingsStore((state) => state.setBackendUrl);
  const setAuthToken = useSettingsStore((state) => state.setAuthToken);

  const backendStatus = useBackendStore((state) => state.status);
  const health = useBackendStore((state) => state.health);
  const lastError = useBackendStore((state) => state.lastError);

  const setActivePage = useUiStore((state) => state.setActivePage);

  const { checkHealth } = useHealth();
  const [saving, setSaving] = useState(false);

  async function handleTestConnection() {
    await checkHealth();
  }

  async function handleSaveConnection() {
    setSaving(true);
    try {
      await checkHealth();
      setActivePage("assistant");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="flex h-full items-center justify-center p-6">
      <div className="w-full max-w-2xl rounded-3xl border border-caBorder bg-caSurface p-8 shadow-2xl">
        <div className="mb-6">
          <p className="text-sm font-medium text-caPrimary">Security & Connection</p>
          <h1 className="mt-2 text-3xl font-bold text-white">
            Connect to Code Auditor Backend
          </h1>
          <p className="mt-3 text-sm leading-6 text-slate-400">
            Connect the VS Code extension to your local or remote Code Auditor API.
            In local mode, authentication is optional. In remote mode, a bearer token
            will be stored securely by the extension.
          </p>
        </div>

        <div className="space-y-4">
          <label className="block">
            <span className="mb-2 block text-sm font-medium text-slate-300">
              Backend URL
            </span>
            <input
              className="w-full rounded-xl border border-caBorder bg-caBg px-4 py-3 text-sm text-white outline-none focus:border-caPrimary"
              value={backendUrl}
              onChange={(event) => setBackendUrl(event.target.value)}
            />
          </label>

          <label className="block">
            <span className="mb-2 block text-sm font-medium text-slate-300">
              Auth Token
            </span>
            <input
              type="password"
              className="w-full rounded-xl border border-caBorder bg-caBg px-4 py-3 text-sm text-white outline-none focus:border-caPrimary"
              placeholder="Optional for local mode"
              value={authToken}
              onChange={(event) => setAuthToken(event.target.value)}
            />
          </label>

          <div className="rounded-xl border border-caBorder bg-caBg p-4 text-sm">
            <div className="flex items-center justify-between">
              <span className="text-slate-300">Connection status</span>
              <span
                className={
                  backendStatus === "ready"
                    ? "text-caSuccess"
                    : backendStatus === "offline"
                      ? "text-caDanger"
                      : "text-caWarning"
                }
              >
                {backendStatus}
              </span>
            </div>

            {health?.version ? (
              <div className="mt-2 text-xs text-slate-500">
                Backend version: {health.version}
              </div>
            ) : null}

            {lastError ? (
              <div className="mt-2 text-xs text-caDanger">
                Error: {lastError}
              </div>
            ) : null}
          </div>

          <div className="flex flex-wrap gap-3 pt-2">
            <button
              className="rounded-xl bg-caPrimary px-5 py-2.5 text-sm font-semibold text-white hover:brightness-110 disabled:opacity-50"
              onClick={() => void handleTestConnection()}
              disabled={backendStatus === "checking"}
            >
              Test Connection
            </button>

            <button
              className="rounded-xl border border-caBorder px-5 py-2.5 text-sm font-semibold text-slate-300 hover:bg-caSurface2 hover:text-white disabled:opacity-50"
              onClick={() => void handleSaveConnection()}
              disabled={backendStatus === "checking" || saving}
            >
              Save Connection
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}