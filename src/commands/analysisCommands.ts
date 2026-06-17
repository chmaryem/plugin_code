/**
 * analysisCommands.ts — Commandes d'analyse et de navigation principale.
 *
 * Commandes enregistrées :
 *   codeAuditor.analyzeFile
 *   codeAuditor.analyzeProject
 *   codeAuditor.startWatch
 *   codeAuditor.stopWatch
 *   codeAuditor.openDashboard
 *   codeAuditor.restartServer
 *   codeAuditor.openWatchPanel
 *   codeAuditor.openConsole
 */

import * as vscode from "vscode";

import { BackendClient } from "../backendClient";
import { DiagnosticsManager } from "../diagnostics";
import { CodeAuditorActionProvider } from "../codeActions";
import { StatusBarManager } from "../statusBar";
import { IssuesTreeProvider } from "../treeView";
import { WatchController } from "../watch/WatchController";
import { WatchInlineManager } from "../watch/WatchInlineManager";
import { DashboardPanel } from "../webview/DashboardPanel";
import { AuthManager } from "../auth/AuthManager";
import { handleAnalysisResult } from "./watchEventHandler";
import {
  flash, getFileName, getWorkspacePath, getWorkspacePathOrWarn, getErrorMessage,
} from "./shared";

export function registerAnalysisCommands(
  context:            vscode.ExtensionContext,
  client:             BackendClient,
  diagnostics:        DiagnosticsManager,
  codeActions:        CodeAuditorActionProvider,
  statusBar:          StatusBarManager,
  treeProvider:       IssuesTreeProvider,
  watchController:    WatchController,
  watchInlineManager?: WatchInlineManager,
  authManager?:        AuthManager,
): void {

  // ── analyzeFile ────────────────────────────────────────────────────────────
  context.subscriptions.push(
    vscode.commands.registerCommand("codeAuditor.analyzeFile", async () => {
      const editor = vscode.window.activeTextEditor;
      if (!editor) { flash("$(info) Open a file to analyze."); return; }

      const filePath    = editor.document.uri.fsPath;
      const fileName    = getFileName(filePath);
      const projectPath = getWorkspacePath();
      statusBar.setAnalyzing(fileName);

      try {
        const result = await client.analyzeFile(filePath, projectPath);
        handleAnalysisResult(result, diagnostics, codeActions, statusBar, treeProvider);
        const n = result.issues.length;
        flash(
          n === 0
            ? `$(check) ${fileName}: no issues`
            : `$(warning) ${fileName}: ${n} issue${n > 1 ? "s" : ""} — see Problems / gutter`,
        );
      } catch (error: unknown) {
        statusBar.setError("Analysis failed");
        flash(`$(error) Analysis failed: ${getErrorMessage(error)}`, 6000);
      }
    }),
  );

  // ── analyzeProject ──────────────────────────────────────────────────────────
  context.subscriptions.push(
    vscode.commands.registerCommand("codeAuditor.analyzeProject", async () => {
      const projectPath = getWorkspacePathOrWarn();
      if (!projectPath) return;

      statusBar.setAnalyzing("project");
      await vscode.window.withProgress(
        {
          location:    vscode.ProgressLocation.Notification,
          title:       "Code Auditor: Analyzing project…",
          cancellable: false,
        },
        async () => {
          try {
            await client.analyzeProject(projectPath);
            statusBar.setIdle();
            flash("$(check) Project analysis complete");
            DashboardPanel.createOrShow(context.extensionUri, client);
          } catch (error: unknown) {
            statusBar.setError("Project analysis failed");
            flash(`$(error) Project analysis failed: ${getErrorMessage(error)}`, 6000);
          }
        },
      );
    }),
  );

  // ── startWatch ──────────────────────────────────────────────────────────────
  context.subscriptions.push(
    vscode.commands.registerCommand("codeAuditor.startWatch", async () => {
      const projectPath = getWorkspacePathOrWarn();
      if (!projectPath) return;

      if (authManager && !authManager.isAuthenticated()) {
        const pick = await vscode.window.showWarningMessage(
          "Code Auditor: sign in to start Watch mode.",
          "Sign in",
        );
        if (pick === "Sign in") {
          await vscode.commands.executeCommand("codeAuditor.signIn");
        }
        return;
      }

      try {
        statusBar.setWatching();
        await watchController.start(projectPath);
      } catch (error: unknown) {
        statusBar.setError("Watch failed");
        flash(`$(error) Watch failed: ${getErrorMessage(error)}`, 6000);
      }
    }),
  );

  // ── stopWatch ───────────────────────────────────────────────────────────────
  context.subscriptions.push(
    vscode.commands.registerCommand("codeAuditor.stopWatch", async () => {
      try {
        await watchController.stop();
        statusBar.setIdle();
      } catch (error: unknown) {
        flash(`$(error) Watch stop failed: ${getErrorMessage(error)}`, 6000);
      }
    }),
  );

  // ── openDashboard ───────────────────────────────────────────────────────────
  context.subscriptions.push(
    vscode.commands.registerCommand("codeAuditor.openDashboard", () =>
      DashboardPanel.createOrShow(context.extensionUri, client),
    ),
  );

  // ── restartServer ───────────────────────────────────────────────────────────
  context.subscriptions.push(
    vscode.commands.registerCommand("codeAuditor.restartServer", () =>
      flash(
        "$(debug-restart) Restart backend: python -m api.server --port 8765",
        7000,
      ),
    ),
  );

  // ── openWatchPanel / openConsole ────────────────────────────────────────────
  context.subscriptions.push(
    vscode.commands.registerCommand("codeAuditor.openWatchPanel", () =>
      vscode.commands.executeCommand("workbench.actions.view.problems"),
    ),
    vscode.commands.registerCommand("codeAuditor.openConsole", () =>
      vscode.commands.executeCommand("workbench.actions.view.problems"),
    ),
  );
}
