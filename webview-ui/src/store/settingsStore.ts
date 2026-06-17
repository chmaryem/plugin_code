import { create } from "zustand";

interface SettingsState {
  backendUrl: string;
  authToken: string;
  setBackendUrl: (url: string) => void;
  setAuthToken: (token: string) => void;
}

export const useSettingsStore = create<SettingsState>((set) => ({
  backendUrl: "http://127.0.0.1:8765",
  authToken: "",

  setBackendUrl: (url) => set({ backendUrl: url }),
  setAuthToken: (token) => set({ authToken: token }),
}));