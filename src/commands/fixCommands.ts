/**
 * fixCommands.ts — Commandes d'application, prévisualisation et navigation des fixes.
 *
 * Commandes enregistrées :
 *   codeAuditor.applyWatchFix          (alias legacy)
 *   codeAuditor.previewWatchFix
 *   codeAuditor.previewIssueFix
 *   codeAuditor.applyInlineFix
 *   codeAuditor.browseFileIssues
 *   codeAuditor.showAllIssuesQuickPick (alias legacy)
 *   codeAuditor.showIssueQuickPick     (alias legacy)
 *   codeAuditor.keepInlineFix
 *   codeAuditor.undoInlineFix
 *   codeAuditor.navigateImpactedFiles
 */

import * as vscode from "vscode";

import { BackendClient, type FixSuggestion } from "../backendClient";
import { WatchInlineManager } from "../watch/WatchInlineManager";
import { NormalizedWatchEvent, fixHasReplacement } from "../watch/WatchEventTypes";
import { ChatSidebarProvider } from "../webview/ChatSidebarProvider";
import {
  smartApplyFix, buildPreviewText, getFixForEvent,
  findNormalizedMatch, detectChangedLines,
} from "./fixHelpers";
import { buildFixPrompt } from "./chatCommands";
import { flash, openIssueFile } from "./shared";

export function registerFixCommands(
  context:             vscode.ExtensionContext,
  client:              BackendClient,
  watchInlineManager:  WatchInlineManager | undefined,
): void {

  // ── applyWatchFix (alias legacy) ────────────────────────────────────────────
  context.subscriptions.push(
    vscode.commands.registerCommand(
      "codeAuditor.applyWatchFix",
      async (event?: NormalizedWatchEvent) => {
        const fix = getFixForEvent(event, 0);
        if (!event?.filePath || !fix) {
          flash("$(info) No suggested fix available.");
          return;
        }
        if (!fixHasReplacement(fix)) {
          flash("$(info) This fix has no replacement code.");
          return;
        }
        await vscode.commands.executeCommand(
          "codeAuditor.applyInlineFix",
          event,
          0,
        );
      },
    ),
  );

  // ── previewWatchFix ─────────────────────────────────────────────────────────
  context.subscriptions.push(
    vscode.commands.registerCommand(
      "codeAuditor.previewWatchFix",
      async (event?: NormalizedWatchEvent, issueIndex: number = 0) => {
        const fix   = getFixForEvent(event, issueIndex);
        const issue = event?.issues[issueIndex];
        if (!event?.filePath || !fix) { flash("$(info) No fix available."); return; }
        if (!fixHasReplacement(fix))  { flash("$(info) No previewable code for this fix."); return; }

        const originalDoc = await vscode.workspace.openTextDocument(
          vscode.Uri.file(event.filePath),
        );
        const previewText = buildPreviewText(originalDoc.getText(), fix);

        if (previewText === undefined) {
          flash("$(warning) Can't preview: fix may be truncated or code not found.");
          return;
        }

        const previewDoc = await vscode.workspace.openTextDocument({
          content:  previewText,
          language: originalDoc.languageId,
        });

        const issueLabel = issue?.title
          ? `${issue.title.slice(0, 50)} — ${event.fileName ?? "file"}`
          : event.fileName ?? "file";

        await vscode.commands.executeCommand(
          "vscode.diff",
          originalDoc.uri,
          previewDoc.uri,
          `Fix Preview: ${issueLabel}`,
          { preview: true },
        );

        const choice = await vscode.window.showQuickPick(
          [
            { label: "$(check) Apply this fix",         value: "apply"  },
            { label: "$(close) Cancel — keep original", value: "cancel" },
          ],
          {
            title:       `Fix: ${event.fileName ?? "file"} — review the diff above`,
            placeHolder: "Apply the change shown in the diff?",
          },
        );
        if (choice?.value === "apply") {
          await vscode.commands.executeCommand(
            "codeAuditor.applyInlineFix",
            event,
            issueIndex,
          );
        }
      },
    ),
  );

  // ── previewIssueFix ─────────────────────────────────────────────────────────
  context.subscriptions.push(
    vscode.commands.registerCommand(
      "codeAuditor.previewIssueFix",
      async (
        filePath:   string,
        fix:        FixSuggestion,
        issueLabel: string,
        _line:      number,
      ) => {
        if (!filePath || !fix?.fixed_code?.trim()) {
          flash("$(info) No fix available for this issue.");
          return;
        }

        const uri          = vscode.Uri.file(filePath);
        const originalDoc  = await vscode.workspace.openTextDocument(uri);
        const originalText = originalDoc.getText();
        const current      = fix.current_code ?? "";
        const fixed        = fix.fixed_code;

        // ── Build preview in memory (B4: always operate on originalText) ─────
        // findNormalizedMatch returns offsets mapped into originalText, so the
        // content outside the replaced snippet is never normalised/trimmed.
        let previewText: string | undefined;

        if (current.trim() && originalText.includes(current)) {
          previewText = originalText.replace(current, fixed);
        } else if (current.trim()) {
          const match = findNormalizedMatch(originalText, current);
          if (match) {
            previewText =
              originalText.slice(0, match.start) + fixed + originalText.slice(match.end);
          }
        }

        // ── Anchor not found — offer manual fallback ──────────────────────────
        if (!previewText) {
          const fileName = filePath.replace(/\\/g, "/").split("/").pop() ?? filePath;

          if (_line > 0) {
            const ed = await vscode.window.showTextDocument(originalDoc, { preview: false });
            const lp = new vscode.Position(Math.max(0, _line - 1), 0);
            ed.revealRange(new vscode.Range(lp, lp), vscode.TextEditorRevealType.InCenter);
            ed.selection = new vscode.Selection(lp, lp);
          }

          const action = await vscode.window.showQuickPick(
            [
              { label: "$(copy) Copy suggested fix code",         value: "copy"    },
              { label: "$(refresh) Re-run analysis on this file", value: "rerun"   },
              { label: "$(close) Dismiss",                        value: "dismiss" },
            ],
            {
              title:       `Fix anchor not found · ${fileName} · line ${_line}`,
              placeHolder: "Cursor is at the issue line — copy the fix and apply manually, or re-run.",
            },
          );
          if (action?.value === "copy") {
            await vscode.env.clipboard.writeText(fixed);
            flash("$(copy) Fix code copied to clipboard — paste it at the highlighted line.");
          } else if (action?.value === "rerun") {
            await vscode.commands.executeCommand("codeAuditor.analyzeFile");
          }
          return;
        }

        // ── B1: show diff BEFORE any change — apply only on explicit confirm ──
        const previewDoc = await vscode.workspace.openTextDocument({
          content:  previewText,
          language: originalDoc.languageId,
        });

        await vscode.commands.executeCommand(
          "vscode.diff",
          uri,
          previewDoc.uri,
          `Fix Preview: ${issueLabel}`,
          { preview: true },
        );

        const choice = await vscode.window.showQuickPick(
          [
            { label: "$(check) Apply this fix",         value: "apply"  },
            { label: "$(close) Cancel — keep original", value: "cancel" },
          ],
          {
            title:       `Fix Preview · ${issueLabel}`,
            placeHolder: "Review the diff above — apply the change?",
          },
        );

        if (choice?.value !== "apply") return; // Escape / Cancel: document untouched

        // ── Apply after explicit confirmation ─────────────────────────────────
        const applyEdit = new vscode.WorkspaceEdit();
        const matchIdx  = current.trim() ? originalText.indexOf(current) : -1;

        if (matchIdx >= 0) {
          const start = originalDoc.positionAt(matchIdx);
          const end   = originalDoc.positionAt(matchIdx + current.length);
          applyEdit.replace(uri, new vscode.Range(start, end), fixed);
        } else {
          const full = new vscode.Range(
            originalDoc.positionAt(0),
            originalDoc.positionAt(originalText.length),
          );
          applyEdit.replace(uri, full, previewText);
        }

        const applied = await vscode.workspace.applyEdit(applyEdit);
        if (!applied) { flash("$(error) Failed to apply fix."); return; }

        // Snapshot + green highlight → Keep & Save / Undo via top-of-file CodeLens
        const changedLines = detectChangedLines(originalText, previewText, _line);
        watchInlineManager?.setPendingFix(filePath, changedLines, originalText);
        flash("$(check) Fix applied — Keep & Save or Undo via the CodeLens buttons.", 5000);
      },
    ),
  );

  // ── applyInlineFix ──────────────────────────────────────────────────────────
  context.subscriptions.push(
    vscode.commands.registerCommand(
      "codeAuditor.applyInlineFix",
      async (event?: NormalizedWatchEvent, issueIndex: number = 0) => {
        if (!event?.filePath) return;

        const fix   = getFixForEvent(event, issueIndex);
        const issue = event.issues[issueIndex];

        if (!fixHasReplacement(fix)) {
          flash("$(info) No AI fix available — use 'Ask AI' from Browse issues.");
          return;
        }

        const uri    = vscode.Uri.file(event.filePath);
        const doc    = await vscode.workspace.openTextDocument(uri);
        const editor = await vscode.window.showTextDocument(doc);

        if (issue?.line) {
          await openIssueFile(event.filePath, issue);
        }

        await smartApplyFix(editor, fix!, issue, watchInlineManager);
      },
    ),
  );

  // ── browseFileIssues ────────────────────────────────────────────────────────
  context.subscriptions.push(
    vscode.commands.registerCommand(
      "codeAuditor.browseFileIssues",
      async (event?: NormalizedWatchEvent, filePath?: string) => {
        const targetPath  = filePath ??
          vscode.window.activeTextEditor?.document.uri.fsPath;
        let   targetEvent = event;

        if (!targetEvent && targetPath) {
          const data = watchInlineManager?.getDataForFile(targetPath);
          if (data) targetEvent = data.event;
        }

        if (!targetEvent || targetEvent.issues.length === 0) {
          flash("$(check) No Code Auditor issues for this file.");
          return;
        }

        const sevIcon: Record<string, string> = {
          critical: "🔴", error: "🔴", warning: "🟠", medium: "🟡", info: "🔵",
        };

        interface ActionItem extends vscode.QuickPickItem {
          action?:     string;
          issueIndex?: number;
          issueEvent?: NormalizedWatchEvent;
        }

        const items: ActionItem[] = [];

        for (let i = 0; i < targetEvent.issues.length; i++) {
          const issue  = targetEvent.issues[i];
          const fix    = getFixForEvent(targetEvent, i);
          const hasFix = fixHasReplacement(fix);
          const lineLabel = issue.line != null ? `Line ${issue.line}` : "";

          const fixBadge  = hasFix ? "  ✅" : "";
          const linePart  = lineLabel ? `  —  ${lineLabel}` : "";
          items.push({
            kind:  vscode.QuickPickItemKind.Separator,
            label: `${sevIcon[issue.severity] ?? "⚪"} ${issue.severity.toUpperCase()}  ·  ${issue.title}${linePart}${fixBadge}`,
          });

          if (hasFix) {
            const fixDescription = fix?.explanation
              ? `✅ Verified · ${fix.explanation.slice(0, 70)}`
              : "✅ Verified · review diff then confirm";
            items.push({
              label:       "$(diff) Preview & apply fix",
              description: fixDescription,
              detail:      issue.suggestion ? `💡 ${issue.suggestion}` : undefined,
              action:      "apply",
              issueIndex:  i,
              issueEvent:  targetEvent,
            });
          } else {
            items.push({
              label:       "$(wand) Request AI fix",
              description: "Ask the AI to generate a fix for this issue",
              detail:      issue.suggestion ? `💡 ${issue.suggestion}` : undefined,
              action:      "request_fix",
              issueIndex:  i,
              issueEvent:  targetEvent,
            });
          }

          items.push({
            label:       "$(comment-discussion) Ask AI to explain",
            description: issue.message ? issue.message.slice(0, 80) : "",
            action:      "explain",
            issueIndex:  i,
            issueEvent:  targetEvent,
          });

          items.push({
            label:       "$(go-to-file) Go to line",
            description: issue.line != null
              ? `Line ${issue.line}  ·  ${targetEvent.fileName ?? ""}`
              : `Open file  ·  ${targetEvent.fileName ?? ""}`,
            action:      "goto",
            issueIndex:  i,
            issueEvent:  targetEvent,
          });
        }

        items.push({
          kind:  vscode.QuickPickItemKind.Separator,
          label: "File actions",
        });
        items.push({
          label:       "$(beaker) Generate unit tests for this file",
          description: targetEvent.fileName ?? "",
          action:      "test",
          issueIndex:  0,
          issueEvent:  targetEvent,
        });
        items.push({ kind: vscode.QuickPickItemKind.Separator, label: "" });

        const picked = await vscode.window.showQuickPick(
          items as vscode.QuickPickItem[],
          {
            title:              `Code Auditor — ${targetEvent.fileName ?? "File"} · ${targetEvent.issues.length} issue${targetEvent.issues.length > 1 ? "s" : ""}`,
            placeHolder:        "Select an action…",
            matchOnDescription: true,
          },
        ) as ActionItem | undefined;

        if (!picked?.action || !picked.issueEvent) return;

        const pickedIssue = picked.issueEvent.issues[picked.issueIndex ?? 0];

        switch (picked.action) {
          case "apply":
            await vscode.commands.executeCommand(
              "codeAuditor.previewWatchFix",
              picked.issueEvent,
              picked.issueIndex ?? 0,
            );
            break;
          case "explain":
            await vscode.commands.executeCommand(
              "codeAuditor.explainWatchIssue",
              picked.issueEvent,
              picked.issueIndex ?? 0,
            );
            break;
          case "request_fix":
            if (pickedIssue) {
              const displayText = `🔧 Request fix: ${pickedIssue.title}`;
              ChatSidebarProvider.show(
                context.extensionUri,
                client,
                buildFixPrompt(picked.issueEvent, pickedIssue),
                displayText,
              );
            }
            break;
          case "test":
            await vscode.commands.executeCommand(
              "codeAuditor.generateTestsForWatchIssue",
              picked.issueEvent,
            );
            break;
          case "goto":
            if (picked.issueEvent.filePath) {
              await openIssueFile(picked.issueEvent.filePath, pickedIssue);
            }
            break;
        }
      },
    ),
  );

  // ── showAllIssuesQuickPick (alias legacy) ────────────────────────────────────
  context.subscriptions.push(
    vscode.commands.registerCommand(
      "codeAuditor.showAllIssuesQuickPick",
      async (event?: NormalizedWatchEvent) => {
        await vscode.commands.executeCommand(
          "codeAuditor.browseFileIssues",
          event,
        );
      },
    ),
  );

  // ── showIssueQuickPick (alias legacy) ────────────────────────────────────────
  context.subscriptions.push(
    vscode.commands.registerCommand(
      "codeAuditor.showIssueQuickPick",
      async (event?: NormalizedWatchEvent) => {
        await vscode.commands.executeCommand(
          "codeAuditor.browseFileIssues",
          event,
        );
      },
    ),
  );

  // ── keepInlineFix ───────────────────────────────────────────────────────────
  context.subscriptions.push(
    vscode.commands.registerCommand(
      "codeAuditor.keepInlineFix",
      async (filePath?: string) => {
        const targetPath = filePath ??
          vscode.window.activeTextEditor?.document.uri.fsPath;
        if (!targetPath) return;
        watchInlineManager?.clearPendingFix(targetPath);
        const doc = vscode.workspace.textDocuments.find(
          (d) => d.uri.fsPath === targetPath,
        );
        if (doc && doc.isDirty) await doc.save();
        flash("$(check) Fix confirmed and saved.");
      },
    ),
  );

  // ── undoInlineFix ───────────────────────────────────────────────────────────
  context.subscriptions.push(
    vscode.commands.registerCommand(
      "codeAuditor.undoInlineFix",
      async (filePath?: string) => {
        const targetPath = filePath ??
          vscode.window.activeTextEditor?.document.uri.fsPath;
        if (!targetPath) return;

        // Read the snapshot before clearPendingFix discards it
        const snapshot = watchInlineManager?.getFixSnapshot(targetPath);
        watchInlineManager?.clearPendingFix(targetPath);
        watchInlineManager?.restoreFileIssues(targetPath);

        if (snapshot !== undefined) {
          // Targeted rollback: restore exact pre-fix content without disturbing
          // any unrelated edits the developer made after applying the fix.
          const uri  = vscode.Uri.file(targetPath);
          const doc  = await vscode.workspace.openTextDocument(uri);
          const edit = new vscode.WorkspaceEdit();
          edit.replace(
            uri,
            new vscode.Range(doc.positionAt(0), doc.positionAt(doc.getText().length)),
            snapshot,
          );
          await vscode.workspace.applyEdit(edit);
        } else {
          // Legacy fallback: no snapshot stored (e.g. fix applied before this version)
          await vscode.commands.executeCommand("undo");
        }

        flash("$(discard) Fix reverted.");
      },
    ),
  );

  // ── navigateImpactedFiles ───────────────────────────────────────────────────
  context.subscriptions.push(
    vscode.commands.registerCommand(
      "codeAuditor.navigateImpactedFiles",
      async (impactedFiles?: string[]) => {
        if (!impactedFiles || impactedFiles.length === 0) return;

        if (impactedFiles.length === 1) {
          await vscode.window.showTextDocument(
            vscode.Uri.file(impactedFiles[0]),
          );
          return;
        }

        interface FileItem extends vscode.QuickPickItem { path: string; }
        const items: FileItem[] = impactedFiles.map((f) => ({
          label:  "$(file-code) " + (f.split(/[/\\]/).pop() ?? f),
          detail: f,
          path:   f,
        }));

        const picked = await vscode.window.showQuickPick(items, {
          title:       `Impacted Files (${impactedFiles.length})`,
          placeHolder: "Select a file to open…",
        });

        if (picked) {
          try {
            await vscode.window.showTextDocument(
              vscode.Uri.file((picked as FileItem).path),
            );
          } catch {
            flash(`$(warning) Cannot open: ${(picked as FileItem).path}`);
          }
        }
      },
    ),
  );
}
