import { create } from "zustand";

export interface GitRiskSignal {
  label: string;
  value: string;
  tone: "ok" | "warn" | "danger" | "info";
}

export interface GitSmartState {
  branch: string;
  base: string;
  readinessScore: number;
  verdict: "READY_TO_COMMIT" | "COMMIT_WITH_WARNINGS" | "BLOCK_COMMIT";
  suggestedCommitMessage: string;
  riskSignals: GitRiskSignal[];
  changedFiles: Array<{ path: string; risk: string; reason: string }>;
}

export const useGitSmartStore = create<GitSmartState>(() => ({
  branch: "feat/auth-refactor",
  base: "main",
  readinessScore: 72,
  verdict: "COMMIT_WITH_WARNINGS",
  suggestedCommitMessage: "fix(auth): secure SQL query construction and close resources",
  riskSignals: [
    { label: "Uncommitted risk", value: "medium", tone: "warn" },
    { label: "Tests impacted", value: "3 methods", tone: "warn" },
    { label: "Merge conflicts", value: "none", tone: "ok" },
    { label: "Critical watch issues", value: "1", tone: "danger" },
  ],
  changedFiles: [
    { path: "src/main/java/AuthService.java", risk: "high", reason: "Security-sensitive authentication flow changed." },
    { path: "src/main/java/UserController.java", risk: "medium", reason: "Controller contract impacted." },
    { path: "pom.xml", risk: "low", reason: "Build metadata changed." },
  ],
}));