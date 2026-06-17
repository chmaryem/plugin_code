import { create } from "zustand";

export type BackendStatus = "unknown" | "checking" | "ready" | "initializing" | "offline";

export interface HealthResponse {
  status: string;
  version: string;
  services: Record<string, unknown>;
}

interface BackendState {
  status: BackendStatus;
  health: HealthResponse | null;
  lastError: string;
  setChecking: () => void;
  setHealth: (health: HealthResponse) => void;
  setOffline: (error: string) => void;
}

export const useBackendStore = create<BackendState>((set) => ({
  status: "unknown",
  health: null,
  lastError: "",

  setChecking: () =>
    set({
      status: "checking",
      lastError: "",
    }),

  setHealth: (health) =>
    set({
      status: health.status === "ready" ? "ready" : "initializing",
      health,
      lastError: "",
    }),

  setOffline: (error) =>
    set({
      status: "offline",
      health: null,
      lastError: error,
    }),
}));