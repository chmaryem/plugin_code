import { create } from "zustand";
import { persist } from "zustand/middleware";
import type {
  AllSettings,
  SystemStatus,
  AISettingsOut,
  UserSettingsOut,
  GitSettingsOut,
  CICDSettingsOut,
  SecuritySettingsOut,
  WorkspaceSettingsOut,
  TestResult,
  SavedResult,
} from "../api/settingsApi";
import { settingsApi } from "../api/settingsApi";

// ── Section identifiers ───────────────────────────────────────────────────────

export type SettingsSection =
  | "overview"
  | "ai"
  | "git"
  | "security"
  | "ui";

// ── Store state interface ─────────────────────────────────────────────────────

interface SettingsState {
  // Backend URL (persisted for reconnection)
  backendUrl: string;

  // Loaded settings data
  settings: AllSettings | null;
  status: SystemStatus | null;

  // Navigation
  activeSection: SettingsSection;

  // Search
  searchQuery: string;

  // Dirty tracking (keys that were changed but not saved)
  dirtyFields: Set<string>;

  // Loading states
  loading: boolean;
  statusLoading: boolean;

  // Saving per section
  saving: Record<string, boolean>;

  // Test states per connection type
  testing: Record<string, boolean>;
  testResults: Record<string, TestResult>;

  // GitHub disconnect in progress
  disconnectingGitHub: boolean;

  // Error per section (key = section name)
  errors: Record<string, string>;

  // Success message per section
  successMessages: Record<string, string>;

  // Actions
  setBackendUrl: (url: string) => void;
  setActiveSection: (section: SettingsSection) => void;
  setSearchQuery: (q: string) => void;

  loadSettings: () => Promise<void>;
  loadStatus: () => Promise<void>;

  saveUser: (data: Partial<UserSettingsOut>) => Promise<void>;
  saveWorkspace: (data: Partial<WorkspaceSettingsOut>) => Promise<void>;
  saveAI: (data: Partial<AISettingsOut>) => Promise<void>;
  saveGit: (data: Partial<GitSettingsOut>) => Promise<void>;
  saveCICD: (data: Partial<CICDSettingsOut>) => Promise<void>;
  saveSecurity: (data: Partial<SecuritySettingsOut>) => Promise<void>;

  resetUser: () => Promise<void>;
  resetAI: () => Promise<void>;

  testConnection: (type: "backend" | "postgres" | "redis" | "github") => Promise<TestResult>;
  clearCache: () => Promise<{ cleared: number; message: string }>;
  disconnectGitHub: () => Promise<void>;

  markDirty: (field: string) => void;
  clearDirty: (section: string) => void;
  clearError: (section: string) => void;
  clearSuccess: (section: string) => void;
}

// ── Store implementation ──────────────────────────────────────────────────────

export const useSettingsStore = create<SettingsState>()(
  persist(
    (set, get) => ({
      backendUrl: "http://127.0.0.1:8765",

      settings: null,
      status: null,
      activeSection: "overview",
      searchQuery: "",
      dirtyFields: new Set<string>(),
      loading: false,
      statusLoading: false,
      saving: {},
      testing: {},
      testResults: {},
      disconnectingGitHub: false,
      errors: {},
      successMessages: {},

      setBackendUrl: (url) => set({ backendUrl: url }),
      setActiveSection: (section) => set({ activeSection: section }),
      setSearchQuery: (q) => set({ searchQuery: q }),

      loadSettings: async () => {
        set({ loading: true, errors: {} });
        try {
          const data = await settingsApi.getAll();
          set({ settings: data, loading: false });
        } catch (err: unknown) {
          const msg = err instanceof Error ? err.message : "Failed to load settings.";
          set({ loading: false, errors: { global: msg } });
        }
      },

      loadStatus: async () => {
        set({ statusLoading: true });
        try {
          const data = await settingsApi.getStatus();
          set({ status: data, statusLoading: false });
        } catch {
          set({ statusLoading: false });
        }
      },

      saveUser: async (data) => {
        set((s) => ({ saving: { ...s.saving, user: true }, errors: { ...s.errors, user: "" } }));
        try {
          const result: SavedResult = await settingsApi.patchUser(data);
          set((s) => ({
            saving: { ...s.saving, user: false },
            successMessages: { ...s.successMessages, user: "UI preferences saved." },
            settings: s.settings
              ? { ...s.settings, user: { ...s.settings.user, ...data, updated_at: result.updated_at } }
              : s.settings,
          }));
          get().clearDirty("user");
        } catch (err: unknown) {
          const msg = err instanceof Error ? err.message : "Failed to save user settings.";
          set((s) => ({ saving: { ...s.saving, user: false }, errors: { ...s.errors, user: msg } }));
        }
      },

      saveWorkspace: async (data) => {
        set((s) => ({ saving: { ...s.saving, workspace: true }, errors: { ...s.errors, workspace: "" } }));
        try {
          const result: SavedResult = await settingsApi.patchWorkspace(data);
          if (data.backend_url) set({ backendUrl: data.backend_url });
          set((s) => ({
            saving: { ...s.saving, workspace: false },
            successMessages: { ...s.successMessages, workspace: "Workspace settings saved." },
            settings: s.settings
              ? { ...s.settings, workspace: { ...s.settings.workspace, ...data, updated_at: result.updated_at } }
              : s.settings,
          }));
          get().clearDirty("workspace");
        } catch (err: unknown) {
          const msg = err instanceof Error ? err.message : "Failed to save workspace settings.";
          set((s) => ({ saving: { ...s.saving, workspace: false }, errors: { ...s.errors, workspace: msg } }));
        }
      },

      saveAI: async (data) => {
        set((s) => ({ saving: { ...s.saving, ai: true }, errors: { ...s.errors, ai: "" } }));
        try {
          const result: SavedResult = await settingsApi.patchAI(data);
          set((s) => ({
            saving: { ...s.saving, ai: false },
            successMessages: { ...s.successMessages, ai: "AI behavior settings saved." },
            settings: s.settings
              ? { ...s.settings, ai: { ...s.settings.ai, ...data, updated_at: result.updated_at } }
              : s.settings,
          }));
          get().clearDirty("ai");
        } catch (err: unknown) {
          const msg = err instanceof Error ? err.message : "Failed to save AI settings.";
          set((s) => ({ saving: { ...s.saving, ai: false }, errors: { ...s.errors, ai: msg } }));
        }
      },

      saveGit: async (data) => {
        set((s) => ({ saving: { ...s.saving, git: true }, errors: { ...s.errors, git: "" } }));
        try {
          const result: SavedResult = await settingsApi.patchGit(data);
          set((s) => ({
            saving: { ...s.saving, git: false },
            successMessages: { ...s.successMessages, git: "Git settings saved." },
            settings: s.settings
              ? { ...s.settings, git: { ...s.settings.git, ...data, updated_at: result.updated_at } }
              : s.settings,
          }));
          get().clearDirty("git");
        } catch (err: unknown) {
          const msg = err instanceof Error ? err.message : "Failed to save Git settings.";
          set((s) => ({ saving: { ...s.saving, git: false }, errors: { ...s.errors, git: msg } }));
        }
      },

      saveCICD: async (data) => {
        set((s) => ({ saving: { ...s.saving, cicd: true }, errors: { ...s.errors, cicd: "" } }));
        try {
          const result: SavedResult = await settingsApi.patchCICD(data);
          set((s) => ({
            saving: { ...s.saving, cicd: false },
            successMessages: { ...s.successMessages, cicd: "CI/CD settings saved." },
            settings: s.settings
              ? { ...s.settings, cicd: { ...s.settings.cicd, ...data, updated_at: result.updated_at } }
              : s.settings,
          }));
          get().clearDirty("cicd");
        } catch (err: unknown) {
          const msg = err instanceof Error ? err.message : "Failed to save CI/CD settings.";
          set((s) => ({ saving: { ...s.saving, cicd: false }, errors: { ...s.errors, cicd: msg } }));
        }
      },

      saveSecurity: async (data) => {
        set((s) => ({ saving: { ...s.saving, security: true }, errors: { ...s.errors, security: "" } }));
        try {
          const result: SavedResult = await settingsApi.patchSecurity(data);
          set((s) => ({
            saving: { ...s.saving, security: false },
            successMessages: { ...s.successMessages, security: "Security settings saved." },
            settings: s.settings
              ? { ...s.settings, security: { ...s.settings.security, ...data, updated_at: result.updated_at } }
              : s.settings,
          }));
          get().clearDirty("security");
        } catch (err: unknown) {
          const msg = err instanceof Error ? err.message : "Failed to save security settings.";
          set((s) => ({ saving: { ...s.saving, security: false }, errors: { ...s.errors, security: msg } }));
        }
      },

      resetUser: async () => {
        set((s) => ({ saving: { ...s.saving, user: true } }));
        try {
          await settingsApi.resetUser();
          await get().loadSettings();
          set((s) => ({
            saving: { ...s.saving, user: false },
            successMessages: { ...s.successMessages, user: "UI preferences reset to defaults." },
          }));
        } catch (err: unknown) {
          const msg = err instanceof Error ? err.message : "Reset failed.";
          set((s) => ({ saving: { ...s.saving, user: false }, errors: { ...s.errors, user: msg } }));
        }
      },

      resetAI: async () => {
        set((s) => ({ saving: { ...s.saving, ai: true } }));
        try {
          await settingsApi.resetAI();
          await get().loadSettings();
          set((s) => ({
            saving: { ...s.saving, ai: false },
            successMessages: { ...s.successMessages, ai: "AI settings reset to defaults." },
          }));
        } catch (err: unknown) {
          const msg = err instanceof Error ? err.message : "Reset failed.";
          set((s) => ({ saving: { ...s.saving, ai: false }, errors: { ...s.errors, ai: msg } }));
        }
      },

      testConnection: async (type) => {
        set((s) => ({ testing: { ...s.testing, [type]: true } }));
        let result: TestResult;
        try {
          const fn = {
            backend: settingsApi.testBackend,
            postgres: settingsApi.testPostgres,
            redis: settingsApi.testRedis,
            github: settingsApi.testGitHub,
          }[type];
          result = await fn();
        } catch (err: unknown) {
          result = { ok: false, latency_ms: null, detail: err instanceof Error ? err.message : "Connection failed." };
        }
        set((s) => ({
          testing: { ...s.testing, [type]: false },
          testResults: { ...s.testResults, [type]: result },
        }));
        await get().loadStatus();
        return result;
      },

      clearCache: async () => {
        const result = await settingsApi.clearCache();
        await get().loadStatus();
        return result;
      },

      disconnectGitHub: async () => {
        set({ disconnectingGitHub: true });
        try {
          await settingsApi.disconnectGitHub();
          await get().loadStatus();
        } finally {
          set({ disconnectingGitHub: false });
        }
      },

      markDirty: (field) =>
        set((s) => ({ dirtyFields: new Set([...s.dirtyFields, field]) })),

      clearDirty: (section) =>
        set((s) => {
          const next = new Set<string>();
          s.dirtyFields.forEach((f) => { if (!f.startsWith(`${section}.`)) next.add(f); });
          return { dirtyFields: next };
        }),

      clearError: (section) =>
        set((s) => ({ errors: { ...s.errors, [section]: "" } })),

      clearSuccess: (section) =>
        set((s) => ({ successMessages: { ...s.successMessages, [section]: "" } })),
    }),
    {
      name: "ca:settings",
      partialize: (state) => ({
        backendUrl: state.backendUrl,
        activeSection: state.activeSection,
      }),
    }
  )
);
