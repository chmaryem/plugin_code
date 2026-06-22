import { useEffect, useState } from "react";
import { useSettingsStore } from "../../../store/settingsStore";
import { SettingRow } from "../components/SettingRow";
import { Toggle } from "../components/Toggle";
import { SaveBar } from "../components/SaveBar";
import type { UserSettingsOut } from "../../../api/settingsApi";

const THEMES = [
  { value: "dark",   label: "Dark",   preview: "bg-gray-900 border-gray-700" },
  { value: "light",  label: "Light",  preview: "bg-white border-gray-200" },
  { value: "system", label: "System", preview: "bg-gradient-to-r from-gray-900 to-white border-gray-400" },
];

const LANDING_PAGES = [
  { value: "assistant", label: "ChatAgent" },
  { value: "cicd",      label: "CI/CD" },
  { value: "git",       label: "Smart Git" },
  { value: "history",   label: "History" },
];

export function UIPreferencesSettings() {
  const { settings, saving, errors, successMessages, saveUser, resetUser, markDirty, clearSuccess } =
    useSettingsStore();

  const src = settings?.user;
  const [local, setLocal] = useState<Partial<UserSettingsOut>>({});
  const [dirty, setDirty] = useState(false);

  useEffect(() => {
    if (src) setLocal({});
  }, [src]);

  function patch<K extends keyof UserSettingsOut>(key: K, v: UserSettingsOut[K]) {
    setLocal((p) => ({ ...p, [key]: v }));
    setDirty(true);
    markDirty(`user.${key}`);
    clearSuccess("user");
  }

  function val<K extends keyof UserSettingsOut>(key: K): UserSettingsOut[K] {
    return (local[key] ?? src?.[key]) as UserSettingsOut[K];
  }

  async function save() {
    await saveUser(local);
    setDirty(false);
    setLocal({});
  }

  return (
    <div className="space-y-6">
      <div className="flex items-start justify-between">
        <div>
          <h2 className="text-base font-semibold text-white mb-1">UI Preferences</h2>
          <p className="text-xs text-slate-400">
            Customize the dashboard appearance and default behavior.
          </p>
        </div>
      </div>

      <div>
        <p className="text-xs font-semibold text-slate-400 uppercase tracking-wider mb-3">
          Theme
        </p>
        <div className="flex gap-3">
          {THEMES.map((t) => (
            <button
              key={t.value}
              onClick={() => patch("theme", t.value as UserSettingsOut["theme"])}
              className={[
                "flex flex-col items-center gap-2 rounded-xl p-3 transition border",
                val("theme") === t.value
                  ? "border-caPrimary bg-caPrimary/10"
                  : "border-caBorder hover:border-slate-500",
              ].join(" ")}
            >
              <div className={["h-12 w-20 rounded-lg border", t.preview].join(" ")} />
              <span className={["text-xs font-medium", val("theme") === t.value ? "text-white" : "text-slate-400"].join(" ")}>
                {t.label}
              </span>
            </button>
          ))}
        </div>
      </div>

      <div className="rounded-xl border border-caBorder bg-caBg px-4 py-1">
        <p className="text-xs font-semibold text-slate-400 uppercase tracking-wider py-3">
          Layout
        </p>

        <SettingRow
          label="Density"
          description="Comfortable uses more whitespace. Compact fits more content."
        >
          <div className="flex gap-1 rounded-lg bg-caBg border border-caBorder p-0.5">
            {["comfortable", "compact"].map((d) => (
              <button
                key={d}
                onClick={() => patch("density", d as UserSettingsOut["density"])}
                className={[
                  "px-3 py-1 rounded-md text-xs font-medium capitalize transition",
                  val("density") === d ? "bg-caPrimary text-white" : "text-slate-400 hover:text-white",
                ].join(" ")}
              >
                {d}
              </button>
            ))}
          </div>
        </SettingRow>

        <SettingRow
          label="Show AI context panel"
          description="Display the AI context sidebar when chatting."
        >
          <Toggle
            checked={val("show_ai_context_panel") ?? true}
            onChange={(v) => patch("show_ai_context_panel", v)}
          />
        </SettingRow>

        <SettingRow
          label="Show sidebar labels"
          description="Display text labels next to navigation icons."
        >
          <Toggle
            checked={val("show_sidebar_labels") ?? true}
            onChange={(v) => patch("show_sidebar_labels", v)}
          />
        </SettingRow>

        <SettingRow
          label="Show CI/CD status in sidebar"
          description="Display last pipeline verdict in the navigation."
        >
          <Toggle
            checked={val("show_cicd_in_sidebar") ?? true}
            onChange={(v) => patch("show_cicd_in_sidebar", v)}
          />
        </SettingRow>
      </div>

      <div className="rounded-xl border border-caBorder bg-caBg px-4 py-1">
        <p className="text-xs font-semibold text-slate-400 uppercase tracking-wider py-3">
          Defaults
        </p>

        <SettingRow
          label="Default landing page"
          description="Page shown when the dashboard first opens."
        >
          <select
            value={val("default_landing_page") ?? "assistant"}
            onChange={(e) => patch("default_landing_page", e.target.value as UserSettingsOut["default_landing_page"])}
            className="rounded-lg bg-caBg border border-caBorder px-3 py-1.5 text-sm text-white focus:outline-none focus:ring-1 focus:ring-caPrimary"
          >
            {LANDING_PAGES.map((p) => (
              <option key={p.value} value={p.value}>{p.label}</option>
            ))}
          </select>
        </SettingRow>

        <SettingRow
          label="Language"
          description="Interface language for labels and messages."
        >
          <select
            value={val("language") ?? "en"}
            onChange={(e) => patch("language", e.target.value as UserSettingsOut["language"])}
            className="rounded-lg bg-caBg border border-caBorder px-3 py-1.5 text-sm text-white focus:outline-none focus:ring-1 focus:ring-caPrimary"
          >
            <option value="en">English</option>
            <option value="fr">Français</option>
          </select>
        </SettingRow>
      </div>

      <div className="rounded-xl border border-caBorder bg-caBg px-4 py-1">
        <p className="text-xs font-semibold text-slate-400 uppercase tracking-wider py-3">
          Notifications
        </p>

        <SettingRow
          label="Enable notifications"
          description="Show system notifications for analysis results and events."
        >
          <Toggle
            checked={val("notifications")?.enabled ?? true}
            onChange={(v) =>
              patch("notifications", {
                ...(val("notifications") ?? { enabled: true, analysis: true, cicd: true, git: true }),
                enabled: v,
              })
            }
          />
        </SettingRow>

        {(val("notifications")?.enabled ?? true) && (
          <>
            <SettingRow label="Analysis notifications" description="Watch mode analysis results.">
              <Toggle
                checked={val("notifications")?.analysis ?? true}
                onChange={(v) =>
                  patch("notifications", { ...val("notifications") ?? {}, analysis: v })
                }
              />
            </SettingRow>
            <SettingRow label="CI/CD notifications" description="Pipeline status updates.">
              <Toggle
                checked={val("notifications")?.cicd ?? true}
                onChange={(v) =>
                  patch("notifications", { ...val("notifications") ?? {}, cicd: v })
                }
              />
            </SettingRow>
            <SettingRow label="Git notifications" description="PR reviews and branch events.">
              <Toggle
                checked={val("notifications")?.git ?? true}
                onChange={(v) =>
                  patch("notifications", { ...val("notifications") ?? {}, git: v })
                }
              />
            </SettingRow>
          </>
        )}
      </div>

      <div className="flex gap-2">
        <button
          onClick={() => resetUser()}
          className="px-3 py-1.5 rounded-lg text-xs font-medium border border-caBorder text-slate-400 hover:text-white hover:border-slate-500 transition"
        >
          Reset to defaults
        </button>
      </div>

      <SaveBar
        dirty={dirty}
        saving={saving["user"] ?? false}
        error={errors["user"]}
        success={successMessages["user"]}
        onSave={save}
        onDiscard={() => { setLocal({}); setDirty(false); }}
      />
    </div>
  );
}
