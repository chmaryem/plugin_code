import { useEffect, useState } from "react";
import { ExternalLink, GitBranch } from "lucide-react";
import { useSettingsStore } from "../../../store/settingsStore";
import { SettingRow } from "../components/SettingRow";
import { Toggle } from "../components/Toggle";
import { SaveBar } from "../components/SaveBar";
import { StatusBadge } from "../components/StatusBadge";
import { TestConnectionButton } from "../components/TestConnectionButton";
import type { GitSettingsOut } from "../../../api/settingsApi";
import { settingsApi } from "../../../api/settingsApi";
import { apiFetch } from "../../../api/client";

export function GitHubGitSettings() {
  const { settings, status, saving, errors, successMessages, saveGit, markDirty, clearSuccess, testConnection } =
    useSettingsStore();

  const src = settings?.git;
  const [local, setLocal] = useState<Partial<GitSettingsOut>>({});
  const [dirty, setDirty] = useState(false);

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

        <SettingRow
          label="Safe mode"
          description="Block destructive Git operations (force push, branch delete)."
        >
          <Toggle
            checked={val("safe_mode") ?? true}
            onChange={(v) => patch("safe_mode", v)}
          />
        </SettingRow>

        <SettingRow
          label="PR analysis mode"
          description="Speed vs. depth trade-off for pull request reviews."
        >
          <select
            value={val("pr_analysis_mode") ?? "fast"}
            onChange={(e) => patch("pr_analysis_mode", e.target.value as GitSettingsOut["pr_analysis_mode"])}
            className="rounded-lg bg-caBg border border-caBorder px-3 py-1.5 text-sm text-white focus:outline-none focus:ring-1 focus:ring-caPrimary"
          >
            <option value="fast">Fast</option>
            <option value="deep">Deep</option>
          </select>
        </SettingRow>

        <SettingRow
          label="Auto-refresh PRs"
          description="Automatically poll for new pull requests every 5 minutes."
        >
          <Toggle
            checked={val("auto_refresh_prs") ?? false}
            onChange={(v) => patch("auto_refresh_prs", v)}
          />
        </SettingRow>
      </div>

      {githubConnected && (
        <div className="rounded-xl border border-caBorder bg-caBg px-4 py-4">
          <p className="text-xs font-semibold text-slate-400 uppercase tracking-wider mb-3">
            Token Permissions
          </p>
          <div className="grid grid-cols-2 gap-2">
            {[
              { label: "Read repository", ok: true },
              { label: "Read pull requests", ok: true },
              { label: "Create branch", ok: true },
              { label: "Open PR", ok: true },
              { label: "Write workflow files", ok: false },
            ].map(({ label, ok }) => (
              <div key={label} className="flex items-center gap-2 text-xs">
                <span className={ok ? "text-caSuccess" : "text-slate-600"}>
                  {ok ? "✓" : "✗"}
                </span>
                <span className={ok ? "text-slate-300" : "text-slate-500"}>{label}</span>
              </div>
            ))}
          </div>
        </div>
      )}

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
