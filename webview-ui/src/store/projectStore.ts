import { create } from "zustand";

/**
 * Workspace context pushed by the VS Code host (see `bridge/vscodeApi.ts`).
 * In browser dev mode no host exists, so `projectPath` stays at the "." fallback,
 * which the backend resolves against its own working directory.
 */
export interface ProjectContext {
  projectPath: string;
  activeFile: string;
  cursorLine: number;
  activeFunction: string;
  selectedText: string;
}

interface ProjectState extends ProjectContext {
  set: (ctx: Partial<ProjectContext>) => void;
}

export const useProjectStore = create<ProjectState>((set) => ({
  projectPath: ".",
  activeFile: "",
  cursorLine: 0,
  activeFunction: "",
  selectedText: "",
  set: (ctx) =>
    set((state) => {
      const next = { ...state };
      for (const [k, v] of Object.entries(ctx)) {
        if (v !== undefined) (next as Record<string, unknown>)[k] = v;
      }
      return next;
    }),
}));
