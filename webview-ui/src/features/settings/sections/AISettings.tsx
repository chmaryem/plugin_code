import { useEffect, useState } from "react";
import { RotateCcw } from "lucide-react";
import { useSettingsStore } from "../../../store/settingsStore";
import { SettingRow } from "../components/SettingRow";
import { Toggle } from "../components/Toggle";
import { SaveBar } from "../components/SaveBar";
import type { AISettingsOut } from "../../../api/settingsApi";

const AI_MODES = [
  { value: "fast",     label: "Fast",            desc: "Quick responses, lower accuracy" },
  { value: "balanced", label: "Balanced",         desc: "Optimal quality/speed ratio" },
  { value: "deep",     label: "Deep Analysis",    desc: "Thorough, slower responses" },
  { value: "strict",   label: "Strict Evidence",  desc: "Only fact-backed answers" },
];

const STYLES = [
  { value: "concise",       label: "Concise" },
  { value: "detailed",      label: "Detailed" },
  { value: "professional",  label: "Professional Report" },
  { value: "step_by_step",  label: "Step by step" },
];

export function AISettingsSection() {
  const { settings, saving, errors, successMessages, saveAI, resetAI, markDirty, clearSuccess } =
    useSettingsStore();

  const src = settings?.ai;
  const [local, setLocal] = useState<Partial<AISettingsOut>>({});
  const [dirty, setDirty] = useState(false);

  useEffect(() => {
    if (src) setLocal({});
  }, [src]);

  function patch<K extends keyof AISettingsOut>(key: K, val: AISettingsOut[K]) {
    setLocal((p) => ({ ...p, [key]: val }));
    setDirty(true);
    markDirty(`ai.${key}`);
    clearSuccess("ai");
  }

  function val<K extends keyof AISettingsOut>(key: K): AISettingsOut[K] {
    return (local[key] ?? src?.[key]) as AISettingsOut[K];
  }

  async function save() {
    await saveAI(local);
    setDirty(false);
    setLocal({});
  }

  return (
    <div className="space-y-6">
      <div className="flex items-start justify-between">
        <div>
          <h2 className="text-base font-semibold text-white mb-1">AI Behavior</h2>
          <p className="text-xs text-slate-400">
            Control how the ChatAgent reasons, responds, and uses context.
          </p>
        </div>
        <button
          onClick={resetAI}
          className="flex items-center gap-1.5 text-xs text-slate-500 hover:text-white transition px-2 py-1.5 rounded-lg hover:bg-caSurface2"
        >
          <RotateCcw size={12} />
          Reset defaults
        </button>
      </div>

      <div>
        <p className="text-xs font-semibold text-slate-400 uppercase tracking-wider mb-3">
          Analysis Mode
        </p>
        <div className="grid grid-cols-2 gap-2">
          {AI_MODES.map((m) => (
            <button
              key={m.value}
              onClick={() => patch("ai_mode", m.value as AISettingsOut["ai_mode"])}
              className={[
                "rounded-xl border px-4 py-3 text-left transition",
                val("ai_mode") === m.value
                  ? "border-caPrimary bg-caPrimary/10 text-white"
                  : "border-caBorder bg-caBg text-slate-400 hover:border-slate-500 hover:text-white",
              ].join(" ")}
            >
              <p className="text-sm font-medium">{m.label}</p>
              <p className="text-xs opacity-70 mt-0.5">{m.desc}</p>
            </button>
          ))}
        </div>
      </div>

      <div>
        <p className="text-xs font-semibold text-slate-400 uppercase tracking-wider mb-3">
          Response Style
        </p>
        <div className="flex flex-wrap gap-2">
          {STYLES.map((s) => (
            <button
              key={s.value}
              onClick={() => patch("response_style", s.value as AISettingsOut["response_style"])}
              className={[
                "rounded-lg border px-3 py-1.5 text-xs font-medium transition",
                val("response_style") === s.value
                  ? "border-caPrimary bg-caPrimary/10 text-white"
                  : "border-caBorder text-slate-400 hover:border-slate-500 hover:text-white",
              ].join(" ")}
            >
              {s.label}
            </button>
          ))}
        </div>
      </div>

      <div className="rounded-xl border border-caBorder bg-caBg">
        <div className="px-4 py-1">
          <p className="text-xs font-semibold text-slate-400 uppercase tracking-wider py-3">
            Context Sources
          </p>

          <SettingRow
            label="Repository context"
            description="Include active repository structure in every prompt."
          >
            <Toggle
              checked={val("use_repository_context") ?? true}
              onChange={(v) => patch("use_repository_context", v)}
            />
          </SettingRow>

          <SettingRow
            label="Conversation memory"
            description="Remember past messages within the current session."
          >
            <Toggle
              checked={val("use_conversation_memory") ?? true}
              onChange={(v) => patch("use_conversation_memory", v)}
            />
          </SettingRow>

          <SettingRow
            label="RAG knowledge base"
            description="Augment answers with indexed codebase knowledge."
          >
            <Toggle
              checked={val("use_rag") ?? true}
              onChange={(v) => patch("use_rag", v)}
            />
          </SettingRow>

          <SettingRow
            label="CI/CD context"
            description="Include last pipeline status and failures."
          >
            <Toggle
              checked={val("use_cicd_context") ?? false}
              onChange={(v) => patch("use_cicd_context", v)}
            />
          </SettingRow>

          <SettingRow
            label="Smart Git context"
            description="Include active branch, recent commits, open PRs."
          >
            <Toggle
              checked={val("use_smart_git_context") ?? false}
              onChange={(v) => patch("use_smart_git_context", v)}
            />
          </SettingRow>
        </div>
      </div>

      <div className="rounded-xl border border-caBorder bg-caBg px-4 py-1">
        <p className="text-xs font-semibold text-slate-400 uppercase tracking-wider py-3">
          Response Options
        </p>

        <SettingRow
          label="Streaming responses"
          description="Stream tokens in real time instead of waiting for the full answer."
        >
          <Toggle
            checked={val("streaming_enabled") ?? true}
            onChange={(v) => patch("streaming_enabled", v)}
          />
        </SettingRow>

        <SettingRow
          label="Proactive suggestions"
          description="Automatically suggest code improvements without being asked."
        >
          <Toggle
            checked={val("proactive_enabled") ?? false}
            onChange={(v) => patch("proactive_enabled", v)}
          />
        </SettingRow>
      </div>

      <div className="rounded-xl border border-caBorder bg-caBg px-4 py-4 space-y-4">
        <p className="text-xs font-semibold text-slate-400 uppercase tracking-wider">
          Parameters
        </p>

        <div>
          <div className="flex items-center justify-between mb-1.5">
            <label className="text-sm font-medium text-white">Temperature</label>
            <span className="text-sm font-mono text-caPrimary">
              {(val("temperature") ?? 0.3).toFixed(2)}
            </span>
          </div>
          <input
            type="range"
            min="0"
            max="1"
            step="0.05"
            value={val("temperature") ?? 0.3}
            onChange={(e) => patch("temperature", parseFloat(e.target.value))}
            className="w-full accent-caPrimary"
          />
          <div className="flex justify-between text-xs text-slate-500 mt-1">
            <span>Focused</span>
            <span>Creative</span>
          </div>
        </div>

        <div>
          <div className="flex items-center justify-between mb-1.5">
            <label className="text-sm font-medium text-white">Max context size</label>
            <span className="text-sm font-mono text-caPrimary">
              {(val("max_context_size") ?? 8000).toLocaleString()} tokens
            </span>
          </div>
          <input
            type="range"
            min="1000"
            max="32000"
            step="1000"
            value={val("max_context_size") ?? 8000}
            onChange={(e) => patch("max_context_size", parseInt(e.target.value))}
            className="w-full accent-caPrimary"
          />
          <div className="flex justify-between text-xs text-slate-500 mt-1">
            <span>1k</span>
            <span>32k</span>
          </div>
        </div>
      </div>

      <SaveBar
        dirty={dirty}
        saving={saving["ai"] ?? false}
        error={errors["ai"]}
        success={successMessages["ai"]}
        onSave={save}
        onDiscard={() => { setLocal({}); setDirty(false); }}
      />
    </div>
  );
}
