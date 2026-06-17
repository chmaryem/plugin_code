/**
 * hardeningCommands.ts — Commandes de l'agent de hardening agentique.
 *
 * Commandes enregistrées :
 *   codeAuditor.hardenFile
 *   codeAuditor.hardenShowDiff
 *   codeAuditor.hardenKeep
 *   codeAuditor.hardenReject
 *   codeAuditor.hardenSkip
 *   codeAuditor.stopHardening
 */

import * as vscode from "vscode";

import { BackendClient } from "../backendClient";
import { StatusBarManager } from "../statusBar";
import { WatchInlineManager } from "../watch/WatchInlineManager";
import { HardeningManager } from "../hardening/HardeningManager";
import { HardeningTreeProvider } from "../hardening/HardeningView";
import { detectChangedLines } from "./fixHelpers";
import {
  flash, getFileName, getWorkspacePath, getErrorMessage, resolveLanguage,
} from "./shared";

// ─── Helper interne : continuer après une décision du dev ────────────────────

async function doHardenContinue(
  filePath:           string,
  decision:           "keep" | "reject" | "skip",
  client:             BackendClient,
  statusBar:          StatusBarManager,
  watchInlineManager: WatchInlineManager | undefined,
  hardeningManager:   HardeningManager,
  hardeningView:      HardeningTreeProvider | undefined,
): Promise<void> {
  const session = hardeningManager.getSession(filePath);
  if (!session || session.status !== "awaiting") {
    flash("$(info) No patch awaiting decision for this file.");
    return;
  }
  if (!session.sessionId) {
    flash("$(error) Session ID lost — restart hardening.");
    hardeningManager.setError(filePath, "Session ID missing");
    hardeningView?.refresh();
    return;
  }

  // Appliquer le patch dans l'éditeur quand le dev dit Keep
  if (decision === "keep" && session.currentPatch?.patched_code) {
    const uri  = vscode.Uri.file(filePath);
    const doc  = await vscode.workspace.openTextDocument(uri);
    const edit = new vscode.WorkspaceEdit();
    const full = new vscode.Range(
      doc.positionAt(0),
      doc.positionAt(doc.getText().length),
    );
    edit.replace(uri, full, session.currentPatch.patched_code);
    const ok = await vscode.workspace.applyEdit(edit);
    if (ok) {
      const changedLines = detectChangedLines(
        session.currentPatch.original_code || doc.getText(),
        session.currentPatch.patched_code,
        undefined,
      );
      if (changedLines.length > 0) {
        watchInlineManager?.setPendingFix(filePath, changedLines);
      }
      flash(`$(check) Fix applied — ${session.currentPatch.issue_summary}`, 4000);
    } else {
      flash("$(warning) Could not apply patch to editor.", 5000);
    }
  } else if (decision === "reject") {
    flash("$(close) Fix rejected — agent tries a new approach.", 3000);
  } else if (decision === "skip") {
    flash("$(debug-step-over) Issue skipped.", 3000);
  }

  hardeningManager.setRunning(filePath);
  hardeningView?.refresh();

  try {
    const cancelFn = await client.hardenContinue(
      { session_id: session.sessionId, decision },
      (event) => {
        hardeningManager.handleEvent(filePath, event);
        hardeningView?.refresh();

        const type     = String(event.type ?? "");
        const fileName = getFileName(filePath);

        if (type === "hardening_awaiting") {
          const patch   = (event.patch ?? {}) as Record<string, unknown>;
          const summary = String(patch.issue_summary ?? "").slice(0, 50);
          statusBar.flashMessage(
            `$(eye) ${fileName} — review fix: ${summary}`,
            30000,
          );
          void vscode.commands.executeCommand(
            "codeAuditor.hardenShowDiff",
            filePath,
          );
        }
        if (type === "hardening_done") {
          const sb    = Number(event.score_before ?? 0);
          const sa    = Number(event.score_after  ?? 0);
          const n     = Number(event.patches_staged ?? 0);
          const delta = sa - sb;
          const sign  = delta >= 0 ? "+" : "";
          statusBar.flashMessage(
            `$(shield-check) Hardening done · ${fileName} · score ${sb}→${sa} (${sign}${delta}) · ${n} patch${n !== 1 ? "es" : ""} applied`,
            8000,
          );
        }
        if (type === "error") {
          statusBar.flashMessage(
            `$(error) Hardening error: ${String(event.content ?? "").slice(0, 60)}`,
            8000,
          );
        }
      },
    );
    hardeningManager.setCancelFn(filePath, cancelFn);
  } catch (e) {
    hardeningManager.setError(filePath, getErrorMessage(e));
    hardeningView?.refresh();
    flash(`$(error) Harden continue failed: ${getErrorMessage(e)}`, 8000);
  }
}

// ─── Enregistrement des commandes ────────────────────────────────────────────

export function registerHardeningCommands(
  context:             vscode.ExtensionContext,
  client:              BackendClient,
  statusBar:           StatusBarManager,
  watchInlineManager:  WatchInlineManager | undefined,
  hardeningManager:    HardeningManager | undefined,
  hardeningView:       HardeningTreeProvider | undefined,
): void {

  // ── hardenFile ─────────────────────────────────────────────────────────────
  context.subscriptions.push(
    vscode.commands.registerCommand(
      "codeAuditor.hardenFile",
      async (filePath?: string) => {
        const targetFile = filePath ??
          vscode.window.activeTextEditor?.document.uri.fsPath;
        if (!targetFile) { flash("$(info) Open a file to harden."); return; }
        if (!hardeningManager)  { flash("$(error) Hardening not initialized."); return; }

        const lang        = resolveLanguage(targetFile);
        const projectPath = getWorkspacePath();
        const fileName    = getFileName(targetFile);

        hardeningManager.initSession(targetFile, lang, 6);
        hardeningView?.refresh();
        statusBar.flashMessage(
          `$(loading~spin) Starting hardening agent on ${fileName}…`,
          5000,
        );

        let sessionId = "";

        const onEvent = (event: Record<string, unknown>) => {
          if (event.session_id && !sessionId) {
            sessionId = String(event.session_id);
            hardeningManager.setSessionId(targetFile, sessionId);
          }
          hardeningManager.handleEvent(targetFile, event);
          hardeningView?.refresh();

          const type = String(event.type ?? "");
          if (type === "hardening_analyze") {
            const score = Number(event.score ?? 0);
            const n     = (event.issues as unknown[])?.length ?? 0;
            statusBar.flashMessage(
              `$(loading~spin) Hardening ${fileName} · ${n} issues · score ${score}`,
              3000,
            );
          }
          if (type === "hardening_awaiting") {
            const patch   = (event.patch ?? {}) as Record<string, unknown>;
            const summary = String(patch.issue_summary ?? "").slice(0, 50);
            statusBar.flashMessage(
              `$(eye) ${fileName} — review fix: ${summary}`,
              30000,
            );
            void vscode.commands.executeCommand(
              "codeAuditor.hardenShowDiff",
              targetFile,
            );
          }
          if (type === "hardening_done") {
            const sb    = Number(event.score_before ?? 0);
            const sa    = Number(event.score_after  ?? 0);
            const n     = Number(event.patches_staged ?? 0);
            const delta = sa - sb;
            const sign  = delta >= 0 ? "+" : "";
            statusBar.flashMessage(
              `$(shield-check) Hardening done · ${fileName} · score ${sb}→${sa} (${sign}${delta}) · ${n} patch${n !== 1 ? "es" : ""} applied`,
              8000,
            );
          }
          if (type === "error") {
            statusBar.flashMessage(
              `$(error) Hardening error: ${String(event.content ?? "").slice(0, 60)}`,
              8000,
            );
          }
        };

        try {
          const cancelFn = await client.hardenStart(
            {
              file_path:      targetFile,
              project_path:   projectPath,
              language:       lang,
              goal_score:     90,
              max_iterations: 6,
              mode:           "step_by_step",
            },
            onEvent,
          );
          hardeningManager.setCancelFn(targetFile, cancelFn);
        } catch (e) {
          hardeningManager.setError(targetFile, getErrorMessage(e));
          hardeningView?.refresh();
          flash(`$(error) Hardening failed to start: ${getErrorMessage(e)}`, 8000);
        }
      },
    ),
  );

  // ── hardenShowDiff ─────────────────────────────────────────────────────────
  context.subscriptions.push(
    vscode.commands.registerCommand(
      "codeAuditor.hardenShowDiff",
      async (filePath?: string) => {
        const targetFile = filePath ??
          vscode.window.activeTextEditor?.document.uri.fsPath;
        if (!targetFile || !hardeningManager) return;

        const session = hardeningManager.getSession(targetFile);
        if (!session?.currentPatch?.patched_code?.trim()) return;

        try {
          const uri         = vscode.Uri.file(targetFile);
          const originalDoc = await vscode.workspace.openTextDocument(uri);
          const previewDoc  = await vscode.workspace.openTextDocument({
            content:  session.currentPatch.patched_code,
            language: originalDoc.languageId,
          });
          const issueLabel =
            session.currentPatch.issue_summary || session.currentIssue || "Fix";
          await vscode.commands.executeCommand(
            "vscode.diff",
            uri,
            previewDoc.uri,
            `Hardening: ${issueLabel.slice(0, 60)}`,
            { preview: true },
          );
        } catch (e) {
          flash(`$(warning) Cannot show diff: ${getErrorMessage(e)}`, 5000);
        }
      },
    ),
  );

  // ── hardenKeep ─────────────────────────────────────────────────────────────
  context.subscriptions.push(
    vscode.commands.registerCommand(
      "codeAuditor.hardenKeep",
      async (filePath?: string) => {
        const f = filePath ?? vscode.window.activeTextEditor?.document.uri.fsPath;
        if (f && hardeningManager) {
          await doHardenContinue(
            f, "keep", client, statusBar,
            watchInlineManager, hardeningManager, hardeningView,
          );
        }
      },
    ),
  );

  // ── hardenReject ───────────────────────────────────────────────────────────
  context.subscriptions.push(
    vscode.commands.registerCommand(
      "codeAuditor.hardenReject",
      async (filePath?: string) => {
        const f = filePath ?? vscode.window.activeTextEditor?.document.uri.fsPath;
        if (f && hardeningManager) {
          await doHardenContinue(
            f, "reject", client, statusBar,
            watchInlineManager, hardeningManager, hardeningView,
          );
        }
      },
    ),
  );

  // ── hardenSkip ─────────────────────────────────────────────────────────────
  context.subscriptions.push(
    vscode.commands.registerCommand(
      "codeAuditor.hardenSkip",
      async (filePath?: string) => {
        const f = filePath ?? vscode.window.activeTextEditor?.document.uri.fsPath;
        if (f && hardeningManager) {
          await doHardenContinue(
            f, "skip", client, statusBar,
            watchInlineManager, hardeningManager, hardeningView,
          );
        }
      },
    ),
  );

  // ── stopHardening ──────────────────────────────────────────────────────────
  context.subscriptions.push(
    vscode.commands.registerCommand(
      "codeAuditor.stopHardening",
      async (filePath?: string) => {
        const f = filePath ?? vscode.window.activeTextEditor?.document.uri.fsPath;
        if (!f || !hardeningManager) return;
        hardeningManager.endSession(f);
        hardeningView?.refresh();
        flash(`$(eye-closed) Hardening stopped — ${getFileName(f)}`, 3000);
      },
    ),
  );
}
