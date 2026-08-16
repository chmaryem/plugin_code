/**
 * commands/index.ts — Main orchestrator for all command groups.
 *
 * Responsibilities:
 *   1. Initialize shared dependencies (setSharedDeps).
 *   2. Create the test StatusBarItem.
 *   3. Create and wire the WatchController (createAndWireWatchController).
 *   4. Inject the git_recommendation setter between watchEventHandler ↔ gitCommands.
 *   5. Delegate command registration to each dedicated module.
 *
 * extension.ts imports only registerCommands + RegisterCommandsOptions from "./commands".
 */

import * as vscode from "vscode";

import { BackendClient }             from "../backendClient";
import { DiagnosticsManager }        from "../diagnostics";
import { CodeAuditorActionProvider } from "../codeActions";
import { StatusBarManager }          from "../statusBar";
import { IssuesTreeProvider }        from "../treeView";
import { TestsTreeProvider }         from "../testView";
import { SmartGitTreeProvider }      from "../smartGitView";
import { GitStateVersionTracker }    from "../watch/GitStateVersionTracker";
import { WatchInlineManager }        from "../watch/WatchInlineManager";
import { AuthManager }               from "../auth/AuthManager";
import { HardeningManager }          from "../hardening/HardeningManager";
import { HardeningTreeProvider }     from "../hardening/HardeningView";
import { NotificationsProvider }     from "../notifications/NotificationsProvider";
import { NormalizedWatchEvent }      from "../watch/WatchEventTypes";

import { setSharedDeps }               from "./shared";
import { createAndWireWatchController } from "./watchEventHandler";
import { registerAnalysisCommands }     from "./analysisCommands";
import { registerTestCommands }         from "./testCommands";
import { registerGitCommands }          from "./gitCommands";
import { registerHardeningCommands }    from "./hardeningCommands";
import { registerFixCommands }          from "./fixCommands";
import { registerChatCommands }         from "./chatCommands";

// ─── Public types ─────────────────────────────────────────────────────────────

export interface RegisterCommandsOptions {
  onWatchEvent?:      (event: NormalizedWatchEvent) => void;
  onRawWatchMessage?: (message: unknown) => void;
  authManager?:       AuthManager;
  hardeningManager?:  HardeningManager;
  hardeningView?:     HardeningTreeProvider;
  notifProvider?:     NotificationsProvider;
  gitTracker?:        GitStateVersionTracker;
}

// ─── Entry point ──────────────────────────────────────────────────────────────

export function registerCommands(
  context:              vscode.ExtensionContext,
  client:               BackendClient,
  diagnostics:          DiagnosticsManager,
  codeActions:          CodeAuditorActionProvider,
  statusBar:            StatusBarManager,
  treeProvider:         IssuesTreeProvider,
  watchInlineManager:   WatchInlineManager | undefined,
  testTree:             TestsTreeProvider   | undefined,
  smartGit:             SmartGitTreeProvider | undefined,
  options:              RegisterCommandsOptions = {},
): void {

  // ── 1. Test status bar item ───────────────────────────────────────────────
  const testStatusBar = vscode.window.createStatusBarItem(
    "codeAuditor.testStatus",
    vscode.StatusBarAlignment.Right,
    10,
  );
  testStatusBar.command = "codeAuditor.generateTests";
  context.subscriptions.push(testStatusBar);

  // ── 2. Initialize shared dependencies (live bindings) ────────────────────
  setSharedDeps(statusBar, testTree, testStatusBar, smartGit, options.notifProvider);

  // ── 3. Create and wire the WatchController ───────────────────────────────
  const watchController = createAndWireWatchController({
    context,
    client,
    watchInlineManager,
    diagnostics,
    codeActions,
    statusBar,
    treeProvider,
    options,
  });

  // ── 4. Inject the git_recommendation setter ──────────────────────────────
  // gitCommands exposes (registerGitCommands as any)._setLastGitRec AFTER its call.
  // Register git commands first, then pass the setter to the WatchController.

  // ── 5. Register all command groups ───────────────────────────────────────

  registerAnalysisCommands(
    context,
    client,
    diagnostics,
    codeActions,
    statusBar,
    treeProvider,
    watchController,
    watchInlineManager,
    options.authManager,
  );

  registerTestCommands(context, client, watchInlineManager);

  registerGitCommands(context, client, smartGit, undefined, options.gitTracker);

  // Inject the setter once registerGitCommands has run.
  const setLastGitRec = (registerGitCommands as any)._setLastGitRec as
    | ((rec: Record<string, unknown>) => void)
    | undefined;
  if (setLastGitRec && (watchController as any)._setGitRecSetter) {
    (watchController as any)._setGitRecSetter(setLastGitRec);
  }

  registerHardeningCommands(
    context,
    client,
    statusBar,
    watchInlineManager,
    options.hardeningManager,
    options.hardeningView,
  );

  registerFixCommands(context, client, watchInlineManager);

  registerChatCommands(context, client);

  // ── 6. Optimistic issue resolution ────────────────────────────────────────
  // When a fix is successfully applied, drop the resolved issue from the Issues
  // panel + status-bar total immediately, so an applied fix is reflected as
  // resolved without waiting for the save-triggered re-scan (which reconciles
  // the list authoritatively afterwards). Invoked by handleFixSuccess.
  context.subscriptions.push(
    vscode.commands.registerCommand(
      "codeAuditor.resolveIssueOptimistic",
      (filePath?: string, issue?: { id?: string; line?: number | null; message?: string }) => {
        if (!filePath || !issue) return;

        watchController.getState().resolveIssue(filePath, issue);
        treeProvider.resolveIssue(filePath, issue);

        const state       = watchController.getState();
        const total       = state.getTotalIssueCount();
        const hasCritical = [...state.getIssuesByFile().values()]
          .flat()
          .some((i) => i.severity === "critical" || i.severity === "error");
        statusBar.setWatchingWithCount(total, hasCritical);
      },
    ),
  );
}
