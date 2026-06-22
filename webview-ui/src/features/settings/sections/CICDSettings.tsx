import { useEffect, useRef, useState } from "react";
import { CheckCircle, Loader2, Trash2, XCircle } from "lucide-react";
import { useSettingsStore } from "../../../store/settingsStore";
import { SettingRow } from "../components/SettingRow";
import { Toggle } from "../components/Toggle";
import { SaveBar } from "../components/SaveBar";
import { settingsApi } from "../../../api/settingsApi";
import type { CICDSettingsOut, SecretStatus } from "../../../api/settingsApi";

const PROVIDERS = [
  { value: "github_actions", label: "GitHub Actions" },
  { value: "gitlab_ci",      label: "GitLab CI" },
  { value: "jenkins",        label: "Jenkins" },
];

const TEMPLATES = [
  { value: "minimal",  label: "Minimal",  desc: "lint + test" },
  { value: "standard", label: "Standard", desc: "+ build + scan" },
  { value: "full",     label: "Full",     desc: "+ docker + deploy" },
];

const SECRETS_META: Array<{ key: string; desc: string }> = [
  { key: "SONAR_TOKEN",     desc: "SonarCloud analysis token" },
  { key: "DOCKER_USERNAME", desc: "Docker Hub or GHCR username" },
  { key: "DOCKER_PASSWORD", desc: "Container registry password" },
  { key: "GHCR_TOKEN",      desc: "GitHub Container Registry PAT" },
  { key: "DEPLOY_TOKEN",    desc: "Deployment provider token" },
  { key: "CODECOV_TOKEN",   desc: "Code coverage reporting token" },
];

type SecretRowState = "idle" | "typing" | "setting" | "set" | "deleting" | "error";

interface SecretRowProps {
  meta: { key: string; desc: string };
  status: SecretStatus | undefined;
  onUpdated: (updated: SecretStatus) => void;
}

function SecretRow({ meta, status, onUpdated }: SecretRowProps) {
  const [value, setValue] = useState("");
  const [rowState, setRowState] = useState<SecretRowState>("idle");
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const isSet = status?.status === "set";
  const updatedAt = status?.updated_at
    ? new Date(status.updated_at).toLocaleDateString()
    : null;

  async function handleSet() {
    if (!value.trim()) return;
    setRowState("setting");
    setErrorMsg(null);
    try {
      const result = await settingsApi.setSecret(meta.key, value.trim());
      setValue("");
      setRowState("set");
      onUpdated(result);
      setTimeout(() => setRowState("idle"), 3000);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "Failed to push secret.";
      setErrorMsg(msg);
      setRowState("error");
    }
  }

  async function handleDelete() {
    setRowState("deleting");
    setErrorMsg(null);
    try {
      const result = await settingsApi.deleteSecret(meta.key);
      setRowState("idle");
      onUpdated(result);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "Failed to delete secret.";
      setErrorMsg(msg);
      setRowState("error");
    }
  }

  return (
    <div className="py-3 border-b border-caBorder/30 last:border-0">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-sm font-mono font-semibold text-white">{meta.key}</p>
          <p className="text-xs text-slate-500 mt-0.5">{meta.desc}</p>
          {isSet && updatedAt && rowState === "idle" && (
            <p className="mt-1 flex items-center gap-1 text-xs text-caSuccess">
              <CheckCircle size={11} />
              Set · {updatedAt}
            </p>
          )}
          {rowState === "set" && (
            <p className="mt-1 flex items-center gap-1 text-xs text-caSuccess">
              <CheckCircle size={11} />
              Pushed to GitHub · just now
            </p>
          )}
          {rowState === "error" && errorMsg && (
            <p className="mt-1 flex items-center gap-1 text-xs text-caDanger">
              <XCircle size={11} />
              {errorMsg}
            </p>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-2">
          {/* Input + Set button */}
          <div className="flex items-center gap-1.5">
            <input
              ref={inputRef}
              type="password"
              value={value}
              onChange={(e) => {
                setValue(e.target.value);
                setRowState(e.target.value ? "typing" : "idle");
              }}
              onKeyDown={(e) => e.key === "Enter" && handleSet()}
              placeholder={isSet ? "Update value…" : "Enter value…"}
              className="w-44 rounded-lg border border-caBorder bg-caBg px-3 py-1.5 text-xs font-mono text-white placeholder:text-slate-600 focus:outline-none focus:ring-1 focus:ring-caPrimary"
              disabled={rowState === "setting" || rowState === "deleting"}
              autoComplete="off"
            />
            <button
              onClick={handleSet}
              disabled={!value.trim() || rowState === "setting" || rowState === "deleting"}
              className="flex items-center gap-1.5 rounded-lg bg-caPrimary/10 border border-caPrimary/30 px-3 py-1.5 text-xs font-semibold text-caPrimary transition hover:bg-caPrimary/20 disabled:opacity-40 disabled:cursor-not-allowed"
            >
              {rowState === "setting" ? (
                <Loader2 size={11} className="animate-spin" />
              ) : null}
              {rowState === "setting" ? "Pushing…" : isSet ? "Update" : "Set"}
            </button>
          </div>

          {/* Delete button — only if secret is already set */}
          {isSet && (
            <button
              onClick={handleDelete}
              disabled={rowState === "deleting" || rowState === "setting"}
              title="Remove from GitHub secrets"
              className="flex items-center justify-center rounded-lg border border-caBorder/50 p-1.5 text-slate-500 transition hover:border-caDanger/40 hover:text-caDanger disabled:opacity-30"
            >
              {rowState === "deleting" ? (
                <Loader2 size={12} className="animate-spin" />
              ) : (
                <Trash2 size={12} />
              )}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

export function CICDSettingsSection() {
  const { settings, saving, errors, successMessages, saveCICD, markDirty, clearSuccess } =
    useSettingsStore();

  const src = settings?.cicd;
  const [local, setLocal] = useState<Partial<CICDSettingsOut>>({});
  const [dirty, setDirty] = useState(false);
  const [secrets, setSecrets] = useState<SecretStatus[]>([]);

  useEffect(() => {
    if (src) setLocal({});
  }, [src]);

  useEffect(() => {
    settingsApi.getSecrets().then(setSecrets).catch(() => {});
  }, []);

  function patch<K extends keyof CICDSettingsOut>(key: K, v: CICDSettingsOut[K]) {
    setLocal((p) => ({ ...p, [key]: v }));
    setDirty(true);
    markDirty(`cicd.${key}`);
    clearSuccess("cicd");
  }

  function val<K extends keyof CICDSettingsOut>(key: K): CICDSettingsOut[K] {
    return (local[key] ?? src?.[key]) as CICDSettingsOut[K];
  }

  async function save() {
    await saveCICD(local);
    setDirty(false);
    setLocal({});
  }

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-base font-semibold text-white mb-1">CI/CD Configuration</h2>
        <p className="text-xs text-slate-400">
          Configure pipeline generation, quality gates, and deployment targets.
        </p>
      </div>

      <div>
        <p className="text-xs font-semibold text-slate-400 uppercase tracking-wider mb-3">
          CI Provider
        </p>
        <div className="flex gap-2">
          {PROVIDERS.map((p) => (
            <button
              key={p.value}
              onClick={() => patch("provider", p.value as CICDSettingsOut["provider"])}
              className={[
                "rounded-lg border px-4 py-2 text-sm font-medium transition",
                val("provider") === p.value
                  ? "border-caPrimary bg-caPrimary/10 text-white"
                  : "border-caBorder text-slate-400 hover:border-slate-500 hover:text-white",
              ].join(" ")}
            >
              {p.label}
            </button>
          ))}
        </div>
      </div>

      <div>
        <p className="text-xs font-semibold text-slate-400 uppercase tracking-wider mb-3">
          Pipeline Template
        </p>
        <div className="grid grid-cols-3 gap-2">
          {TEMPLATES.map((t) => (
            <button
              key={t.value}
              onClick={() => patch("pipeline_template", t.value as CICDSettingsOut["pipeline_template"])}
              className={[
                "rounded-xl border px-4 py-3 text-left transition",
                val("pipeline_template") === t.value
                  ? "border-caPrimary bg-caPrimary/10 text-white"
                  : "border-caBorder bg-caBg text-slate-400 hover:border-slate-500 hover:text-white",
              ].join(" ")}
            >
              <p className="text-sm font-medium">{t.label}</p>
              <p className="text-xs opacity-60 mt-0.5">{t.desc}</p>
            </button>
          ))}
        </div>
      </div>

      <div className="rounded-xl border border-caBorder bg-caBg px-4 py-1">
        <p className="text-xs font-semibold text-slate-400 uppercase tracking-wider py-3">
          Pipeline Behavior
        </p>

        <SettingRow
          label="Auto-generate pipeline"
          description="Automatically create pipeline when a repository is connected."
        >
          <Toggle
            checked={val("auto_generate_pipeline") ?? false}
            onChange={(v) => patch("auto_generate_pipeline", v)}
          />
        </SettingRow>

        <SettingRow
          label="Open PR after generation"
          description="Create a pull request when the pipeline file is generated."
        >
          <Toggle
            checked={val("open_pr_after_generation") ?? false}
            onChange={(v) => patch("open_pr_after_generation", v)}
          />
        </SettingRow>

        <SettingRow
          label="Quality gate threshold"
          description={`Minimum score to pass CI/CD analysis. Currently: ${val("quality_gate_threshold") ?? 80}%`}
        >
          <div className="flex items-center gap-2">
            <input
              type="range"
              min="0"
              max="100"
              step="5"
              value={val("quality_gate_threshold") ?? 80}
              onChange={(e) => patch("quality_gate_threshold", parseInt(e.target.value))}
              className="w-24 accent-caPrimary"
            />
            <span className="text-sm font-mono text-caPrimary w-10 text-right">
              {val("quality_gate_threshold") ?? 80}%
            </span>
          </div>
        </SettingRow>
      </div>

      <div className="rounded-xl border border-caBorder bg-caBg px-4 py-4 space-y-3">
        <p className="text-xs font-semibold text-slate-400 uppercase tracking-wider mb-1">
          SonarCloud
        </p>

        <SettingRow label="Organization" description="Your SonarCloud organization slug.">
          <input
            value={val("sonar_organization") ?? ""}
            onChange={(e) => patch("sonar_organization", e.target.value || null)}
            placeholder="my-org"
            className="w-48 rounded-lg bg-caBg border border-caBorder px-3 py-1.5 text-sm text-white focus:outline-none focus:ring-1 focus:ring-caPrimary placeholder:text-slate-600"
          />
        </SettingRow>

        <SettingRow label="Project key" description="SonarCloud project identifier.">
          <input
            value={val("sonar_project_key") ?? ""}
            onChange={(e) => patch("sonar_project_key", e.target.value || null)}
            placeholder="my-org_project"
            className="w-48 rounded-lg bg-caBg border border-caBorder px-3 py-1.5 text-sm text-white focus:outline-none focus:ring-1 focus:ring-caPrimary placeholder:text-slate-600"
          />
        </SettingRow>
      </div>

      <div className="rounded-xl border border-caBorder bg-caBg px-4 py-4">
        <div className="mb-3">
          <p className="text-xs font-semibold text-slate-400 uppercase tracking-wider">
            Required Secrets
          </p>
          <p className="text-xs text-slate-500 mt-0.5">
            Values are pushed directly to GitHub repository secrets via the GitHub API.
            They are never stored in this dashboard.
          </p>
        </div>

        <div>
          {SECRETS_META.map((meta) => (
            <SecretRow
              key={meta.key}
              meta={meta}
              status={secrets.find((s) => s.name === meta.key)}
              onUpdated={(updated) =>
                setSecrets((prev) =>
                  prev.some((s) => s.name === updated.name)
                    ? prev.map((s) => (s.name === updated.name ? updated : s))
                    : [...prev, updated]
                )
              }
            />
          ))}
        </div>
      </div>

      <div className="rounded-xl border border-caBorder bg-caBg px-4 py-1">
        <p className="text-xs font-semibold text-slate-400 uppercase tracking-wider py-3">
          Deploy & Registry
        </p>

        <SettingRow label="Docker registry" description="Container image registry for build artifacts.">
          <select
            value={val("docker_registry") ?? "dockerhub"}
            onChange={(e) => patch("docker_registry", e.target.value as CICDSettingsOut["docker_registry"])}
            className="rounded-lg bg-caBg border border-caBorder px-3 py-1.5 text-sm text-white focus:outline-none focus:ring-1 focus:ring-caPrimary"
          >
            <option value="dockerhub">Docker Hub</option>
            <option value="ghcr">GHCR</option>
          </select>
        </SettingRow>

        <SettingRow label="Deploy provider" description="Target platform for automated deployments.">
          <select
            value={val("deploy_provider") ?? "none"}
            onChange={(e) => patch("deploy_provider", e.target.value as CICDSettingsOut["deploy_provider"])}
            className="rounded-lg bg-caBg border border-caBorder px-3 py-1.5 text-sm text-white focus:outline-none focus:ring-1 focus:ring-caPrimary"
          >
            <option value="none">None</option>
            <option value="render">Render</option>
            <option value="railway">Railway</option>
            <option value="vercel">Vercel</option>
            <option value="custom">Custom</option>
          </select>
        </SettingRow>
      </div>

      <SaveBar
        dirty={dirty}
        saving={saving["cicd"] ?? false}
        error={errors["cicd"]}
        success={successMessages["cicd"]}
        onSave={save}
        onDiscard={() => { setLocal({}); setDirty(false); }}
      />
    </div>
  );
}
