/**
 * statusBar.ts — Indicateur live dans la barre de statut VS Code.
 */

import * as vscode from "vscode";
import { AnalysisResult } from "./backendClient";

export class StatusBarManager {
  private readonly item: vscode.StatusBarItem;

  /**
   * Monotonic token used by flashMessage() to know whether a transient message
   * is still the most recent write. Every setter bumps it, so a real state
   * update during a flash cancels the pending restore (no stale revert).
   */
  private flashToken = 0;

  constructor() {
    this.item = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, 100);
    this.item.command = "codeAuditor.openDashboard";
    this.item.tooltip = "Code Auditor — Click to open dashboard";
    this.setIdle();
    this.item.show();
  }

  /**
   * Show a transient message in the status bar for `durationMs`, then revert to
   * whatever state was showing before. This is the inline replacement for the
   * old result toasts (e.g. "Applied 3 fixes", "Could not apply…"). If any real
   * state update happens during the flash, the revert is cancelled.
   */
  flashMessage(text: string, durationMs = 4000): void {
    const prevText = this.item.text;
    const prevTooltip = this.item.tooltip;
    const prevBg = this.item.backgroundColor;
    const token = ++this.flashToken;

    this.item.text = text;
    this.item.backgroundColor = undefined;

    setTimeout(() => {
      if (this.flashToken === token) {
        this.item.text = prevText;
        this.item.tooltip = prevTooltip;
        this.item.backgroundColor = prevBg;
      }
    }, durationMs);
  }

  setIdle(): void {
    this.flashToken++;
    this.item.text = "$(shield) Code Auditor";
    this.item.tooltip = "Code Auditor is idle";
    this.item.backgroundColor = undefined;
  }

  setStarting(): void {
    this.flashToken++;
    this.item.text = "$(loading~spin) Code Auditor starting...";
    this.item.tooltip = "Starting Code Auditor backend";
    this.item.backgroundColor = undefined;
  }

  setAnalyzing(fileName: string): void {
    this.flashToken++;
    this.item.text = `$(loading~spin) Analyzing ${fileName}...`;
    this.item.tooltip = `Analyzing ${fileName}`;
    this.item.backgroundColor = undefined;
  }

  setWatching(): void {
    this.flashToken++;
    this.item.text = "$(eye) Code Auditor: Watching";
    this.item.tooltip = "Watch Mode is active";
    this.item.backgroundColor = undefined;
  }

  setWatchingWithCount(totalIssues: number, hasCritical: boolean): void {
    this.flashToken++;
    if (totalIssues === 0) {
      this.item.text = "$(shield-check) Code Auditor: Watching — Clean";
      this.item.tooltip = "Watch Mode active — no issues detected";
      this.item.backgroundColor = undefined;
    } else {
      const icon = hasCritical ? "$(error)" : "$(warning)";
      this.item.text = `${icon} Code Auditor: Watching — ${totalIssues} issue${totalIssues > 1 ? "s" : ""}`;
      this.item.tooltip = `Watch Mode active — ${totalIssues} issue${totalIssues > 1 ? "s" : ""} across watched files`;
      this.item.backgroundColor = hasCritical
        ? new vscode.ThemeColor("statusBarItem.errorBackground")
        : new vscode.ThemeColor("statusBarItem.warningBackground");
    }
  }

  setWarning(message: string): void {
    this.flashToken++;
    this.item.text = `$(warning) Code Auditor: ${message}`;
    this.item.tooltip = message;
    this.item.backgroundColor = new vscode.ThemeColor("statusBarItem.warningBackground");
  }

  setResult(result: AnalysisResult): void {
    this.flashToken++;
    const issues = result.issues || [];

    if (issues.length === 0) {
      this.item.text = "$(check) Code Auditor: Clean";
      this.item.tooltip = `${result.file_path}\nNo issue found`;
      this.item.backgroundColor = undefined;
      return;
    }

    const severities = issues.map((i) => String(i.severity || "").toUpperCase());

    const hasCritical = severities.includes("CRITICAL") || severities.includes("ERROR");
    const hasHigh = severities.includes("HIGH");
    const hasWarning = severities.includes("WARNING") || severities.includes("MEDIUM");

    const icon = hasCritical
      ? "$(error)"
      : hasHigh || hasWarning
        ? "$(warning)"
        : "$(info)";

    this.item.text = `${icon} Code Auditor: ${issues.length} issue${issues.length > 1 ? "s" : ""}`;
    this.item.tooltip = [
      result.file_path,
      `Strategy: ${result.strategy}`,
      `Issues: ${issues.length}`,
    ].join("\n");

    if (hasCritical) {
      this.item.backgroundColor = new vscode.ThemeColor("statusBarItem.errorBackground");
    } else if (hasHigh || hasWarning) {
      this.item.backgroundColor = new vscode.ThemeColor("statusBarItem.warningBackground");
    } else {
      this.item.backgroundColor = undefined;
    }
  }

  setError(message: string): void {
    this.flashToken++;
    this.item.text = `$(error) Code Auditor: ${message}`;
    this.item.tooltip = message;
    this.item.backgroundColor = new vscode.ThemeColor("statusBarItem.errorBackground");
  }

  setOffline(): void {
    this.flashToken++;
    this.item.text = "$(circle-slash) Code Auditor: Offline";
    this.item.tooltip = "Backend is offline";
    this.item.backgroundColor = new vscode.ThemeColor("statusBarItem.errorBackground");
  }

  dispose(): void {
    this.item.dispose();
  }
}