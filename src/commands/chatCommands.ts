/**
 * chatCommands.ts — Commandes du panneau Chat / Ask AI.
 *
 * Commandes enregistrées :
 *   codeAuditor.openChat
 *   codeAuditor.askCurrentFile
 *   codeAuditor.explainWatchIssue
 *   codeAuditor.fixWatchIssue
 *   codeAuditor.explainDiagnostic
 *   codeAuditor.fixDiagnostic
 *
 * Prompt builders exportés :
 *   buildExplainPrompt
 *   buildFixPrompt
 *   buildExplainDiagnosticPrompt
 *   buildFixDiagnosticPrompt
 */

import * as vscode from "vscode";

import { BackendClient } from "../backendClient";
import { ChatSidebarProvider } from "../webview/ChatSidebarProvider";
import { NormalizedWatchEvent, WatchIssue } from "../watch/WatchEventTypes";
import { flash, openIssueFile, openDiagnosticFile } from "./shared";

// ─── Prompt builders ─────────────────────────────────────────────────────────

export function buildExplainPrompt(
  event: NormalizedWatchEvent,
  issue: WatchIssue,
): string {
  const fileName = (event.filePath || "").split(/[/\\]/).pop() || "file";
  return [
    "You are a senior developer reviewing code. Be concise and direct.",
    "",
    `**Issue in \`${fileName}\`${issue.line != null ? ` at line ${issue.line}` : ""}:**`,
    `- Severity: **${issue.severity.toUpperCase()}**`,
    `- Rule: \`${issue.rule || "code-auditor"}\``,
    `- Problem: ${issue.title}`,
    issue.message && issue.message !== issue.title ? `- Detail: ${issue.message}` : "",
    issue.suggestion ? `- Hint: ${issue.suggestion}` : "",
    "",
    "In your response:",
    "1. Explain the problem in 1-2 sentences.",
    "2. Show the corrected code snippet (no lengthy prose, just the fix + brief inline comments).",
    "3. Do NOT use numbered section headers like \"Role\", \"Main flow\", \"Dependencies\".",
  ].filter(Boolean).join("\n");
}

export function buildFixPrompt(
  event: NormalizedWatchEvent,
  issue: WatchIssue,
): string {
  const fileName = (event.filePath || "").split(/[/\\]/).pop() || "file";
  return [
    "Generate a minimal, correct fix. Return the fixed code only.",
    "",
    `**File:** \`${fileName}\`${issue.line != null ? ` — Line ${issue.line}` : ""}`,
    `**Issue:** ${issue.title}`,
    issue.message && issue.message !== issue.title ? `**Detail:** ${issue.message}` : "",
    issue.suggestion ? `**Hint:** ${issue.suggestion}` : "",
    "",
    "Return ONLY the corrected snippet with minimal inline comments. No lengthy explanations.",
  ].filter(Boolean).join("\n");
}

export function buildExplainDiagnosticPrompt(
  filePath:   string,
  diagnostic: vscode.Diagnostic,
): string {
  return [
    "Explain this Code Auditor diagnostic clearly and propose a safe fix.",
    "",
    `File: ${filePath}`,
    `Line: ${diagnostic.range.start.line + 1}`,
    `Severity: ${diagnostic.severity}`,
    `Code: ${String(diagnostic.code || "code-auditor")}`,
    `Message: ${diagnostic.message}`,
  ].join("\n");
}

export function buildFixDiagnosticPrompt(
  filePath:   string,
  diagnostic: vscode.Diagnostic,
): string {
  return [
    "Prepare a safe fix for this Code Auditor diagnostic. Return a minimal patch.",
    "",
    `File: ${filePath}`,
    `Line: ${diagnostic.range.start.line + 1}`,
    `Severity: ${diagnostic.severity}`,
    `Code: ${String(diagnostic.code || "code-auditor")}`,
    `Message: ${diagnostic.message}`,
  ].join("\n");
}

// ─── Enregistrement des commandes ────────────────────────────────────────────

export function registerChatCommands(
  context: vscode.ExtensionContext,
  client:  BackendClient,
): void {

  // ── openChat ────────────────────────────────────────────────────────────────
  context.subscriptions.push(
    vscode.commands.registerCommand("codeAuditor.openChat", () =>
      ChatSidebarProvider.show(context.extensionUri, client),
    ),
  );

  // ── askCurrentFile ──────────────────────────────────────────────────────────
  context.subscriptions.push(
    vscode.commands.registerCommand("codeAuditor.askCurrentFile", () =>
      ChatSidebarProvider.show(context.extensionUri, client),
    ),
  );

  // ── explainWatchIssue ───────────────────────────────────────────────────────
  context.subscriptions.push(
    vscode.commands.registerCommand(
      "codeAuditor.explainWatchIssue",
      async (event?: NormalizedWatchEvent, issueIndex: number = 0) => {
        const issue = event?.issues[issueIndex] ?? event?.issues[0];
        if (!event?.filePath || !issue) {
          flash("$(info) No issue selected.");
          return;
        }
        if (issue.line != null) await openIssueFile(event.filePath, issue);
        const displayText =
          `🔍 Explain: ${issue.title}${issue.line != null ? ` (line ${issue.line})` : ""}`;
        ChatSidebarProvider.show(
          context.extensionUri,
          client,
          buildExplainPrompt(event, issue),
          displayText,
        );
      },
    ),
  );

  // ── fixWatchIssue ───────────────────────────────────────────────────────────
  context.subscriptions.push(
    vscode.commands.registerCommand(
      "codeAuditor.fixWatchIssue",
      async (event?: NormalizedWatchEvent, issueIndex: number = 0) => {
        const issue = event?.issues[issueIndex] ?? event?.issues[0];
        if (!event?.filePath || !issue) {
          flash("$(info) No issue selected.");
          return;
        }
        if (issue.line != null) await openIssueFile(event.filePath, issue);
        const displayText = `🔧 Request fix: ${issue.title}`;
        ChatSidebarProvider.show(
          context.extensionUri,
          client,
          buildFixPrompt(event, issue),
          displayText,
        );
      },
    ),
  );

  // ── explainDiagnostic ───────────────────────────────────────────────────────
  context.subscriptions.push(
    vscode.commands.registerCommand(
      "codeAuditor.explainDiagnostic",
      async (filePath: string, diagnostic: vscode.Diagnostic) => {
        if (!filePath || !diagnostic) {
          flash("$(info) No diagnostic selected.");
          return;
        }
        await openDiagnosticFile(filePath, diagnostic);
        ChatSidebarProvider.show(
          context.extensionUri,
          client,
          buildExplainDiagnosticPrompt(filePath, diagnostic),
          "Explain diagnostic",
        );
      },
    ),
  );

  // ── fixDiagnostic ───────────────────────────────────────────────────────────
  context.subscriptions.push(
    vscode.commands.registerCommand(
      "codeAuditor.fixDiagnostic",
      async (filePath: string, diagnostic: vscode.Diagnostic) => {
        if (!filePath || !diagnostic) {
          flash("$(info) No diagnostic selected.");
          return;
        }
        await openDiagnosticFile(filePath, diagnostic);
        ChatSidebarProvider.show(
          context.extensionUri,
          client,
          buildFixDiagnosticPrompt(filePath, diagnostic),
          "Fix diagnostic",
        );
      },
    ),
  );
}
