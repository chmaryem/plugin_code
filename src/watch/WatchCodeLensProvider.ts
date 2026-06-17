/**
 * WatchCodeLensProvider.ts
 *
 * Professional, minimal CodeLens design inspired by GitHub Copilot:
 *
 *  ONE summary CodeLens at the top of each file:
 *    $(shield) Code Auditor: 4 issues — $(error) 1 · $(warning) 2 · $(info) 1
 *
 *  Optional "Apply all fixable" CodeLens (only when fixes are available):
 *    $(check-all) Apply 2 fixes
 *
 *  When a fix is pending confirmation (inline diff state):
 *    $(check) Fix applied — Keep & Save    $(discard) Undo fix
 *
 * No per-issue CodeLens on every line — issues are accessed via the
 * "Browse issues" QuickPick (command: codeAuditor.browseFileIssues).
 */

import * as vscode from "vscode";
import { WatchInlineManager } from "./WatchInlineManager";
import { WatchIssue, WatchFix, findFixForIssue, fixHasReplacement, NormalizedWatchEvent } from "./WatchEventTypes";

// Minimal interface so we don't create a circular dependency on HardeningManager
interface HardeningAwareManager {
  getSession(filePath: string): { status: string } | undefined;
  onDidChange: vscode.Event<void>;
}

export class WatchCodeLensProvider
  implements vscode.CodeLensProvider, vscode.Disposable
{
  private readonly _onDidChange = new vscode.EventEmitter<void>();
  public readonly onDidChangeCodeLenses = this._onDidChange.event;

  private _hardening?: HardeningAwareManager;
  private readonly _disposables: vscode.Disposable[] = [];

  constructor(private readonly manager: WatchInlineManager) {
    this._disposables.push(
      manager.onDidChangeData(() => this._onDidChange.fire())
    );
  }

  /** Call once from extension.ts after both providers are created. */
  public setHardeningManager(hm: HardeningAwareManager): void {
    this._hardening = hm;
    this._disposables.push(
      hm.onDidChange(() => this._onDidChange.fire())
    );
  }

  provideCodeLenses(document: vscode.TextDocument): vscode.CodeLens[] {
    const filePath  = document.uri.fsPath;
    const data      = this.manager.getDataForFile(filePath);
    const isPending = this.manager.hasPendingFix(filePath);
    const topRange  = new vscode.Range(0, 0, 0, 0);

    // ── Hardening takes full control when awaiting dev decision ───────────
    // The HardeningCodeLensProvider owns the file during review; Watch stays
    // silent to avoid competing "Apply fix" vs "Keep & apply fix" buttons.
    const hardeningStatus = this._hardening?.getSession(filePath)?.status;
    if (hardeningStatus === "awaiting" || hardeningStatus === "running") {
      return [];
    }

    // ── Phase A: analysis in progress — show spinner ───────────────────────
    if (this.manager.isAnalyzing(filePath)) {
      return [
        new vscode.CodeLens(topRange, {
          title: "$(loading~spin) Code Auditor: Analyzing…",
          command: "",
          tooltip: "AI analysis in progress — results will appear shortly",
        }),
      ];
    }

    // ── Pending fix: replace normal CodeLens with Keep / Undo ─────────────
    if (isPending) {
      const topRange = document.lineAt(0).range;
      return [
        new vscode.CodeLens(topRange, {
          title: "$(check) Fix applied — Keep & Save",
          command: "codeAuditor.keepInlineFix",
          arguments: [filePath],
        }),
        new vscode.CodeLens(topRange, {
          title: "$(discard) Undo fix",
          command: "codeAuditor.undoInlineFix",
          arguments: [filePath],
        }),
      ];
    }

    // Inline signals (replace the old test-gap / dependency-impact popups).
    const testGap = this.manager.getTestGap(filePath);
    const impact  = this.manager.getImpact(filePath);

    // Nothing to show at all → no CodeLens.
    if ((!data || data.issues.length === 0) && !testGap && !impact) {
      return [];
    }

    const lenses: vscode.CodeLens[] = [];

    // ── Summary CodeLens (only when there are issues) ──────────────────────
    if (data && data.issues.length > 0) {
      const { issues, fixes, event } = data;
      const summaryTitle = buildSummaryTitle(issues);
      lenses.push(
        new vscode.CodeLens(topRange, {
          title: `$(shield) Code Auditor: ${summaryTitle}`,
          command: "codeAuditor.browseFileIssues",
          arguments: [event, filePath],
          tooltip: "Click to browse all issues and available fixes",
        })
      );

      // ── "Apply all fixable" CodeLens (only when fixes exist) ────────────
      const fixableCount = countFixable(issues, fixes);
      if (fixableCount > 0) {
        lenses.push(
          new vscode.CodeLens(topRange, {
            title: `$(check-all) Apply ${fixableCount} fix${fixableCount > 1 ? "es" : ""}`,
            command: "codeAuditor.applyAllFixes",
            arguments: [event, filePath],
            tooltip: "Apply all available AI fixes in one operation",
          })
        );
      }
    } else {
      // No issues, but a signal exists → still anchor a clean header so the
      // developer knows Code Auditor looked at this file.
      lenses.push(
        new vscode.CodeLens(topRange, {
          title: "$(shield-check) Code Auditor: no issues",
          command: "",
          tooltip: "Code Auditor analyzed this file and found no issues",
        })
      );
    }

    // ── Missing-tests signal (was a popup) ─────────────────────────────────
    if (testGap) {
      lenses.push(
        new vscode.CodeLens(topRange, {
          title: "$(beaker) Generate tests",
          command: "codeAuditor.generateTests",
          arguments: [],
          tooltip: testGap.recommendation || "This file has no detected tests — generate them",
        })
      );
    }

    // ── Dependency-impact signal (was a popup) ─────────────────────────────
    if (impact && impact.files.length > 0) {
      const n    = impact.files.length;
      const icon = impact.risk === "high" ? "$(warning)" : "$(references)";
      const riskSuffix = impact.risk && impact.risk !== "low" ? ` · ${impact.risk} risk` : "";
      lenses.push(
        new vscode.CodeLens(topRange, {
          title: `${icon} ${n} impacted file${n > 1 ? "s" : ""}${riskSuffix}`,
          command: "codeAuditor.navigateImpactedFiles",
          arguments: [impact.files],
          tooltip: "Files that depend on this one — click to navigate",
        })
      );
    }

    return lenses;
  }

  public dispose(): void {
    this._onDidChange.dispose();
    for (const d of this._disposables) d.dispose();
  }
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

function buildSummaryTitle(issues: WatchIssue[]): string {
  const counts: Record<string, number> = {
    critical: 0, error: 0, warning: 0, medium: 0, info: 0,
  };

  for (const issue of issues) {
    const sev = issue.severity in counts ? issue.severity : "info";
    counts[sev]++;
  }

  const total = issues.length;
  const parts: string[] = [];

  const critical = counts.critical + counts.error;
  if (critical > 0) {
    parts.push(`$(error) ${critical}`);
  }

  const warnings = counts.warning + counts.medium;
  if (warnings > 0) {
    parts.push(`$(warning) ${warnings}`);
  }

  if (counts.info > 0) {
    parts.push(`$(info) ${counts.info}`);
  }

  const suffix = parts.length > 0 ? `  ${parts.join("  ")}` : "";
  return `${total} issue${total > 1 ? "s" : ""}${suffix}`;
}

function countFixable(issues: WatchIssue[], fixes: WatchFix[]): number {
  return issues.filter((issue) => {
    const fix = findFixForIssue(issue, fixes);
    return fixHasReplacement(fix);
  }).length;
}

