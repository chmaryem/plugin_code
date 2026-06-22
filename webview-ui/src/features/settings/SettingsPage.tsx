import { useEffect } from "react";
import { GitBranch, Globe } from "lucide-react";
import { useSettingsStore } from "../../store/settingsStore";
import type { SettingsSection } from "../../store/settingsStore";
import { SkeletonSettings } from "./components/SkeletonSettings";
import { SettingsSideNav } from "./components/SettingsSideNav";
import { SettingsStatusBadges } from "./components/SettingsStatusBadges";
import { SettingsSearch } from "./components/SettingsSearch";
import { OverviewSettings } from "./sections/OverviewSettings";
import { AISettingsSection } from "./sections/AISettings";
import { GitHubGitSettings } from "./sections/GitHubGitSettings";
import { CICDSettingsSection } from "./sections/CICDSettings";
import { StorageSettings } from "./sections/StorageSettings";
import { SecuritySettingsSection } from "./sections/SecuritySettings";
import { UIPreferencesSettings } from "./sections/UIPreferencesSettings";
import { AdvancedSettings } from "./sections/AdvancedSettings";

const SECTION_COMPONENTS: Record<SettingsSection, React.ComponentType> = {
  overview: OverviewSettings,
  ai:       AISettingsSection,
  git:      GitHubGitSettings,
  cicd:     CICDSettingsSection,
  storage:  StorageSettings,
  security: SecuritySettingsSection,
  ui:       UIPreferencesSettings,
  advanced: AdvancedSettings,
};

const SECTION_LABELS: Record<SettingsSection, string> = {
  overview: "Overview",
  ai:       "AI Behavior",
  git:      "GitHub & Git",
  cicd:     "CI/CD",
  storage:  "Storage",
  security: "Security",
  ui:       "UI Preferences",
  advanced: "Advanced",
};

export function SettingsPage() {
  const {
    loading,
    settings,
    status,
    activeSection,
    searchQuery,
    setActiveSection,
    loadSettings,
    loadStatus,
  } = useSettingsStore();

  useEffect(() => {
    loadSettings();
    loadStatus();
  }, []);

  const ActiveSection = SECTION_COMPONENTS[activeSection];
  const activeRepo = status?.active_repo ?? settings?.git?.active_repo;

  return (
    <div className="flex h-full flex-col overflow-hidden bg-caBg">
      {/* ── Header ─────────────────────────────────────────────────────────── */}
      <div className="shrink-0 border-b border-caBorder bg-caSurface px-6 py-4">
        <div className="flex items-start justify-between gap-4 mb-3">
          <div>
            <p className="text-xs font-semibold text-caPrimary uppercase tracking-wider">
              Configuration
            </p>
            <h1 className="mt-0.5 text-xl font-bold text-white">Settings Center</h1>
            <p className="mt-0.5 text-xs text-slate-400">
              Manage system configuration, integrations, AI behavior, storage, and dashboard preferences.
            </p>
          </div>

          <div className="flex flex-col items-end gap-1.5 shrink-0">
            <div className="flex items-center gap-3 text-xs text-slate-500">
              {activeRepo && (
                <span className="flex items-center gap-1">
                  <GitBranch size={11} />
                  <span className="font-mono">{activeRepo}</span>
                </span>
              )}
              <span className="flex items-center gap-1">
                <Globe size={11} />
                Local
              </span>
            </div>
            {settings?.user?.updated_at && (
              <p className="text-xs text-slate-600">
                Last saved{" "}
                {new Date(settings.user.updated_at).toLocaleTimeString([], {
                  hour: "2-digit",
                  minute: "2-digit",
                })}
              </p>
            )}
          </div>
        </div>

        <SettingsStatusBadges />
      </div>

      {/* ── Search ─────────────────────────────────────────────────────────── */}
      <div className="shrink-0 border-b border-caBorder bg-caSurface px-6 py-3">
        <SettingsSearch />
      </div>

      {/* ── Body ───────────────────────────────────────────────────────────── */}
      {loading && !settings ? (
        <SkeletonSettings />
      ) : (
        <div className="flex flex-1 overflow-hidden">
          {/* Sidebar */}
          <div className="w-64 shrink-0 overflow-auto border-r border-caBorder bg-caSurface p-4">
            <SettingsSideNav
              active={activeSection}
              searchQuery={searchQuery}
              onChange={(section) => {
                setActiveSection(section);
              }}
            />
          </div>

          {/* Content */}
          <div className="flex-1 overflow-auto p-6">
            <div className="max-w-2xl">
              {searchQuery && (
                <div className="mb-4 rounded-xl bg-caPrimary/5 border border-caPrimary/10 px-4 py-2">
                  <p className="text-xs text-slate-400">
                    Showing section:{" "}
                    <span className="text-white font-medium">
                      {SECTION_LABELS[activeSection]}
                    </span>{" "}
                    matching &quot;{searchQuery}&quot;
                  </p>
                </div>
              )}
              <ActiveSection />
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
