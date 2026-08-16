import { useEffect, useState } from "react";
import { ExternalLink, GitBranch, LogOut, Loader2 } from "lucide-react";
import { useSettingsStore } from "../../../store/settingsStore";
import { SettingRow } from "../components/SettingRow";
import { SaveBar } from "../components/SaveBar";
import { StatusBadge } from "../components/StatusBadge";
import { TestConnectionButton } from "../components/TestConnectionButton";
import type { GitSettingsOut } from "../../../api/settingsApi";
import { apiFetch } from "../../../api/client";

export function GitHubGitSettings() {
  const {
    settings, status, saving, errors, successMessages,
    saveGit, markDirty, clearSuccess, testConnection,
    disconnectGitHub, disconnectingGitHub,
  } = useSettingsStore();

  const src = settings?.git;
  const [local, setLocal] = useState<Partial<GitSettingsOut>>({});
  const [dirty, setDirty] = useState(false);
  const [confirmingDisconnect, setConfirmingDisconnect] = useState(false);

  useEffect(() => {
    if (src) setLocal({});
  }, [src]);

  function patch<K extends keyof GitSettingsOut>(key: K, val: GitSettingsOut[K]) {
    setLocal((p) => ({ ...p, [key]: val }));
    setDirty(true);
    markDirty(`git.${key}`);
    clearSuccess("git");
  }

  function val<K extends keyof GitSettingsOut>(key: K): GitSettingsOut[K] {
    return (local[key] ?? src?.[key]) as GitSettingsOut[K];
  }

  async function save() {
    await saveGit(local);
    setDirty(false);
    setLocal({});
  }

  const githubConnected = status?.github.ok ?? false;
  const activeRepo = status?.active_repo ?? src?.active_repo;

  async function connectGitHub() {
    try {
      const { url } = await apiFetch<{ url: string }>("/api/auth/github/start");
      window.open(url, "_blank", "noopener,noreferrer,width=600,height=700");
    } catch {
      window.open("/api/auth/github/start", "_blank", "noopener,noreferrer");
    }
  }

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-base font-semibold text-white mb-1">GitHub & Git</h2>
        <p className="text-xs text-slate-400">
          Configure repository context used by ChatAgent, CI/CD, and Smart Git.
        </p>
      </div>

      <div className="rounded-xl border border-caBorder bg-caBg px-4 py-4 space-y-1">
        <p className="text-xs font-semibold text-slate-400 uppercase tracking-wider pb-2">
          GitHub Connection
        </p>

        <SettingRow label="Git provider" description="Source code hosting platform.">
          <span className="flex items-center gap-1.5 text-sm text-white">
            <GitBranch size={14} />
            GitHub
          </span>
        </SettingRow>

        <SettingRow label="Connection status" description="Your personal GitHub OAuth token.">
          <div className="flex items-center gap-2">
            <StatusBadge
              variant={githubConnected ? "success" : "neutral"}
              label={githubConnected ? "Connected" : "Not connected"}
              compact
            />
            {!githubConnected && (
              <button
                onClick={connectGitHub}
                className="flex items-center gap-1 text-xs text-caPrimary hover:underline"
              >
                Connect <ExternalLink size={10} />
              </button>
            )}
            {githubConnected && !confirmingDisconnect && (
              <button
                onClick={() => setConfirmingDisconnect(true)}
                className="flex items-center gap-1 text-xs text-slate-400 hover:text-caDanger"
              >
                <LogOut size={10} />
                Disconnect
              </button>
            )}
            {githubConnected && confirmingDisconnect && (
              <div className="flex items-center gap-2">
                <span className="text-xs text-slate-400">Disconnect this account?</span>
                <button
                  onClick={() => setConfirmingDisconnect(false)}
                  className="text-xs text-slate-400 hover:underline"
                >
                  Cancel
                </button>
                <button
                  onClick={async () => {
                    await disconnectGitHub();
                    setConfirmingDisconnect(false);
                  }}
                  disabled={disconnectingGitHub}
                  className="flex items-center gap-1 text-xs font-semibold text-caDanger hover:underline disabled:opacity-60"
                >
                  {disconnectingGitHub && <Loader2 size={10} className="animate-spin" />}
                  Confirm
                </button>
              </div>
            )}
          </div>
        </SettingRow>

        <SettingRow label="Active repository" description="Used by all dashboard modules.">
          <span className="text-sm font-mono text-slate-300">
            {activeRepo ?? <span className="text-slate-600">None selected</span>}
          </span>
        </SettingRow>

        {activeRepo && (
          <>
            <SettingRow label="Owner" description="">
              <span className="text-sm text-slate-300">{activeRepo.split("/")[0]}</span>
            </SettingRow>
            <SettingRow label="Repository" description="">
              <span className="text-sm text-slate-300">{activeRepo.split("/")[1]}</span>
            </SettingRow>
          </>
        )}
      </div>

      <div className="rounded-xl border border-caBorder bg-caBg px-4 py-1">
        <p className="text-xs font-semibold text-slate-400 uppercase tracking-wider py-3">
          Git Preferences
        </p>

        <SettingRow
          label="Default branch"
          description="Fallback branch when no branch is active."
        >
          <input
            value={val("default_branch") ?? "main"}
            onChange={(e) => patch("default_branch", e.target.value)}
            className="w-32 rounded-lg bg-caBg border border-caBorder px-3 py-1.5 text-sm text-white focus:outline-none focus:ring-1 focus:ring-caPrimary"
          />
        </SettingRow>
      </div>

      <div className="flex flex-wrap gap-2">
        <TestConnectionButton
          label="Test GitHub access"
          onTest={() => testConnection("github")}
        />
      </div>

      <SaveBar
        dirty={dirty}
        saving={saving["git"] ?? false}
        error={errors["git"]}
        success={successMessages["git"]}
        onSave={save}
        onDiscard={() => { setLocal({}); setDirty(false); }}
      />
    </div>
  );
}
