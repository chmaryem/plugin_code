import { useEffect, useState } from "react";
import { Lock, Shield } from "lucide-react";
import { useSettingsStore } from "../../../store/settingsStore";
import { SettingRow } from "../components/SettingRow";
import { Toggle } from "../components/Toggle";
import { SaveBar } from "../components/SaveBar";
import { StatusBadge } from "../components/StatusBadge";
import { useAuthStore } from "../../../store/authStore";
import type { SecuritySettingsOut } from "../../../api/settingsApi";

export function SecuritySettingsSection() {
  const { settings, saving, errors, successMessages, saveSecurity, markDirty, clearSuccess } =
    useSettingsStore();
  const { user, clearSession } = useAuthStore();

  const src = settings?.security;
  const [local, setLocal] = useState<Partial<SecuritySettingsOut>>({});
  const [dirty, setDirty] = useState(false);

  useEffect(() => {
    if (src) setLocal({});
  }, [src]);

  function patch<K extends keyof SecuritySettingsOut>(key: K, v: SecuritySettingsOut[K]) {
    setLocal((p) => ({ ...p, [key]: v }));
    setDirty(true);
    markDirty(`security.${key}`);
    clearSuccess("security");
  }

  function val<K extends keyof SecuritySettingsOut>(key: K): SecuritySettingsOut[K] {
    return (local[key] ?? src?.[key]) as SecuritySettingsOut[K];
  }

  async function save() {
    await saveSecurity(local);
    setDirty(false);
    setLocal({});
  }

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-base font-semibold text-white mb-1">Security</h2>
        <p className="text-xs text-slate-400">
          Authentication mode, session management, and data protection settings.
        </p>
      </div>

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

      <div className="rounded-xl border border-caBorder bg-caBg px-4 py-1">
        <p className="text-xs font-semibold text-slate-400 uppercase tracking-wider py-3">
          Session Policy
        </p>

        <SettingRow
          label="Session timeout"
          description={`Automatically expire session after ${val("session_timeout") ?? 1440} minutes of inactivity.`}
        >
          <div className="flex items-center gap-2">
            <input
              type="number"
              min={5}
              max={10080}
              value={val("session_timeout") ?? 1440}
              onChange={(e) => patch("session_timeout", parseInt(e.target.value))}
              className="w-24 rounded-lg bg-caBg border border-caBorder px-3 py-1.5 text-sm text-white text-right focus:outline-none focus:ring-1 focus:ring-caPrimary"
            />
            <span className="text-xs text-slate-500">min</span>
          </div>
        </SettingRow>

        <SettingRow
          label="Auto-logout on inactivity"
          description="Log out automatically when session timeout is reached."
        >
          <Toggle
            checked={val("auto_logout_enabled") ?? false}
            onChange={(v) => patch("auto_logout_enabled", v)}
          />
        </SettingRow>

        <SettingRow
          label="Mask sensitive values"
          description="Hide secrets, tokens, and credentials in the dashboard UI."
        >
          <Toggle
            checked={val("mask_sensitive_values") ?? true}
            onChange={(v) => patch("mask_sensitive_values", v)}
          />
        </SettingRow>
      </div>

      <div className="rounded-xl border border-caBorder bg-caBg px-4 py-4">
        <p className="text-xs font-semibold text-slate-400 uppercase tracking-wider mb-3">
          Security Rules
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

      <div className="flex flex-wrap gap-2">
        <button
          onClick={() => clearSession()}
          className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium border border-caWarning/30 text-caWarning hover:bg-caWarning/10 transition"
        >
          Clear Local Session
        </button>
      </div>

      <SaveBar
        dirty={dirty}
        saving={saving["security"] ?? false}
        error={errors["security"]}
        success={successMessages["security"]}
        onSave={save}
        onDiscard={() => { setLocal({}); setDirty(false); }}
      />
    </div>
  );
}
