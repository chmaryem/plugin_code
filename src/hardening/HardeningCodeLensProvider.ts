/**
 * HardeningCodeLensProvider.ts
 *
 * Top-of-file CodeLens that transitions through the hardening lifecycle:
 *
 *  IDLE      $(sparkle) Harden this file
 *
 *  RUNNING   $(loading~spin) Hardening · iter 2/6 · score 45  [Stop]
 *
 *  AWAITING  $(check) Keep & apply fix    $(close) Reject    $(debug-step-over) Skip issue
 *            (each button has a tooltip showing the issue being fixed)
 *
 *  DONE      $(shield-check) Hardening done · score 30→60 (+30) · 2 patches applied
 *            (clicking restarts hardening)
 *
 *  ERROR     $(error) Hardening error — <msg>   (clicking retries)
 *
 * Lives at line 0 of the file, stacked with WatchCodeLensProvider.
 * Never shown for unsupported file types.
 */

import * as vscode from "vscode";
import { HardeningManager } from "./HardeningManager";

const SUPPORTED_LANGUAGES = new Set([
  "python", "javascript", "typescript",
  "typescriptreact", "javascriptreact",
  "java", "go", "rust", "csharp",
]);

export class HardeningCodeLensProvider
  implements vscode.CodeLensProvider, vscode.Disposable
{
  private readonly _onChange = new vscode.EventEmitter<void>();
  public readonly onDidChangeCodeLenses = this._onChange.event;

  private readonly disposables: vscode.Disposable[] = [];

  constructor(private readonly manager: HardeningManager) {
    this.disposables.push(
      manager.onDidChange(() => this._onChange.fire())
    );
  }

  provideCodeLenses(document: vscode.TextDocument): vscode.CodeLens[] {
    if (!SUPPORTED_LANGUAGES.has(document.languageId)) {
      return [];
    }

    const filePath = document.uri.fsPath;
    const topRange = new vscode.Range(0, 0, 0, 0);
    const session  = this.manager.getSession(filePath);

    // ── IDLE — no active session ──────────────────────────────────────────────
    if (!session) {
      return [
        new vscode.CodeLens(topRange, {
          title:     "$(sparkle) Harden this file",
          command:   "codeAuditor.hardenFile",
          arguments: [filePath],
          tooltip:   "Start agentic security hardening · RAG + NetworkX + KnowledgeGraph · step-by-step with your approval",
        }),
      ];
    }

    switch (session.status) {

      // ── RUNNING ─────────────────────────────────────────────────────────────
      case "running": {
        const iter  = session.iteration;
        const max   = session.maxIterations;
        const score = session.scoreCurrent;
        const issue = session.currentIssue ? ` · ${session.currentIssue.slice(0, 45)}` : "";
        return [
          new vscode.CodeLens(topRange, {
            title:     `$(loading~spin) Hardening · iter ${iter}/${max} · score ${score}${issue}`,
            command:   "codeAuditor.stopHardening",
            arguments: [filePath],
            tooltip:   "AI agent is working — click to abort",
          }),
        ];
      }

      // ── AWAITING — developer must decide Keep / Reject / Skip ────────────────
      case "awaiting": {
        const patch   = session.currentPatch;
        const summary = patch?.issue_summary ?? session.currentIssue;
        const testsOk = patch?.tests_ok;
        const verifyStr =
          testsOk === true  ? " · tests pass" :
          testsOk === false ? " · tests failed" :
          " · statically verified";

        return [
          new vscode.CodeLens(topRange, {
            title:     "$(check) Keep & apply fix",
            command:   "codeAuditor.hardenKeep",
            arguments: [filePath],
            tooltip:   `Apply to editor: ${summary}${verifyStr}`,
          }),
          new vscode.CodeLens(topRange, {
            title:     "$(diff) Show diff",
            command:   "codeAuditor.hardenShowDiff",
            arguments: [filePath],
            tooltip:   "Open red/green diff view before deciding",
          }),
          new vscode.CodeLens(topRange, {
            title:     "$(close) Reject",
            command:   "codeAuditor.hardenReject",
            arguments: [filePath],
            tooltip:   "Reject this fix — agent tries a different approach",
          }),
          new vscode.CodeLens(topRange, {
            title:     "$(debug-step-over) Skip issue",
            command:   "codeAuditor.hardenSkip",
            arguments: [filePath],
            tooltip:   "Skip this issue and move to the next one",
          }),
        ];
      }

      // ── DONE ─────────────────────────────────────────────────────────────────
      case "done": {
        const delta    = session.scoreCurrent - session.scoreBefore;
        const deltaStr = delta > 0 ? `+${delta}` : `${delta}`;
        const icon     = delta > 0 ? "$(shield-check)" : "$(shield)";
        const patches  = session.patchesStaged;
        const reason   = session.doneReason ? ` · ${session.doneReason}` : "";
        return [
          new vscode.CodeLens(topRange, {
            title: `${icon} Hardening done · score ${session.scoreBefore}→${session.scoreCurrent} (${deltaStr}) · ${patches} patch${patches !== 1 ? "es" : ""} applied${reason}`,
            command:   "codeAuditor.hardenFile",
            arguments: [filePath],
            tooltip:   "Click to run another hardening pass",
          }),
        ];
      }

      // ── ERROR ─────────────────────────────────────────────────────────────────
      case "error":
        return [
          new vscode.CodeLens(topRange, {
            title:     `$(error) Hardening error — ${session.errorMsg.slice(0, 60)}`,
            command:   "codeAuditor.hardenFile",
            arguments: [filePath],
            tooltip:   "Click to retry",
          }),
        ];
    }

    return [];
  }

  public dispose(): void {
    this._onChange.dispose();
    for (const d of this.disposables) d.dispose();
  }
}
