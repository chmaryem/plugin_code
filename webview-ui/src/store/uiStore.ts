import { create } from "zustand";

export type AppPage =
  | "assistant"
  | "watch"
  | "git"
  | "cicd"
  | "tests"
  | "proactive"
  | "history"
  | "settings";

interface UiState {
  activePage: AppPage;
  sidebarCollapsed: boolean;
  setActivePage: (page: AppPage) => void;
  toggleSidebar: () => void;
}

export const useUiStore = create<UiState>((set) => ({
  activePage: "assistant",
  sidebarCollapsed: false,
  setActivePage: (page) => set({ activePage: page }),
  toggleSidebar: () =>
    set((state) => ({ sidebarCollapsed: !state.sidebarCollapsed })),
}));