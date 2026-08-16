/**
 * shared.ts — État partagé et helpers utilitaires communs à tous les modules de commandes.
 *
 * setSharedDeps() est appelé UNE SEULE FOIS depuis registerCommands() (index.ts).
 * Les autres modules importent directement les variables et helpers depuis ce fichier.
 * Les bindings `export let` sont des live bindings : toute mise à jour via setSharedDeps()
 * est immédiatement visible dans tous les modules importeurs.
 */

import * as vscode from "vscode";
import { StatusBarManager } from "../statusBar";
import { TestsTreeProvider } from "../testView";
import { SmartGitTreeProvider } from "../smartGitView";
import { NotificationsProvider } from "../notifications/NotificationsProvider";
import { WatchIssue } from "../watch/WatchEventTypes";

// ─── État partagé (live bindings) ────────────────────────────────────────────

export let _statusBar:     StatusBarManager     | undefined;
export let _testTree:      TestsTreeProvider    | undefined;
export let _testStatusBar: vscode.StatusBarItem | undefined;
export let _smartGit:      SmartGitTreeProvider | undefined;
export let _notif:         NotificationsProvider | undefined;

/** Initialise l'état partagé — appelé une seule fois depuis registerCommands(). */
export function setSharedDeps(
  statusBar:     StatusBarManager,
  testTree:      TestsTreeProvider     | undefined,
  testStatusBar: vscode.StatusBarItem  | undefined,
  smartGit:      SmartGitTreeProvider  | undefined,
  notif:         NotificationsProvider | undefined,
): void {
  _statusBar     = statusBar;
  _testTree      = testTree;
  _testStatusBar = testStatusBar;
  _smartGit      = smartGit;
  _notif         = notif;
}

// ─── Helpers utilitaires ─────────────────────────────────────────────────────

/** Feedback inline non-bloquant — remplace les toasts popup. */
export function flash(message: string, durationMs = 4000): void {
  _statusBar?.flashMessage(message, durationMs);
}

/** Déduit le languageId VS Code depuis l'extension du fichier. */
export function resolveLanguage(filePath: string): string {
  const ext = filePath.split(".").pop()?.toLowerCase() ?? "";
  const map: Record<string, string> = {
    py:  "python",
    js:  "javascript",
    ts:  "typescript",
    jsx: "javascriptreact",
    tsx: "typescriptreact",
    java: "java",
    go:   "go",
    rs:   "rust",
    cs:   "csharp",
  };
  // On privilégie l'extension du fichier réellement demandé ; l'éditeur actif
  // ne sert que de dernier recours (sinon un diff/preview focalisé fausse la langue).
  return (
    map[ext] ??
    vscode.window.activeTextEditor?.document.languageId ??
    "plaintext"
  );
}

/**
 * Retourne true si le fichier est un fichier de tests.
 * Les fichiers de tests ne doivent jamais apparaître dans le panneau TESTS
 * comme sources pour lesquelles générer des tests.
 */
export function isTestFile(filePath: string): boolean {
  const name = filePath.replace(/\\/g, "/").split("/").pop() ?? "";
  return (
    /^test_/.test(name)          ||  // Python: test_logic.py
    /_test\.[^.]+$/.test(name)   ||  // Python/Go: logic_test.py
    /\.spec\.[^.]+$/.test(name)  ||  // JS/TS: logic.spec.ts
    /\.test\.[^.]+$/.test(name)  ||  // JS/TS: logic.test.js
    /Test\.[^.]+$/.test(name)        // Java: LogicTest.java
  );
}

/** Retourne le chemin du workspace ouvert, ou "." si aucun. */
export function getWorkspacePath(): string {
  return vscode.workspace.workspaceFolders?.[0]?.uri.fsPath || ".";
}

/** Retourne le chemin du workspace, ou null + flash si aucun dossier ouvert. */
export function getWorkspacePathOrWarn(): string | null {
  const path = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
  if (!path) { flash("$(info) No workspace folder open."); return null; }
  return path;
}

/** Extrait le nom de fichier depuis un chemin absolu. */
export function getFileName(filePath: string): string {
  return filePath.split(/[/\\]/).pop() || filePath;
}

/** Extrait le message d'une erreur inconnue. */
export function getErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

// ─── Navigation helpers ───────────────────────────────────────────────────────

/** Ouvre un fichier dans l'éditeur et navigue vers la ligne de l'issue. */
export async function openIssueFile(filePath: string, issue?: WatchIssue): Promise<void> {
  try {
    const uri    = vscode.Uri.file(filePath);
    const doc    = await vscode.workspace.openTextDocument(uri);
    const editor = await vscode.window.showTextDocument(doc, { preview: false });

    if (issue?.line != null) {
      const line  = Math.max(issue.line - 1, 0);
      const safeL = Math.min(line, Math.max(doc.lineCount - 1, 0));
      const col   = Math.max((issue.column ?? 1) - 1, 0);
      const pos   = new vscode.Position(safeL, col);
      editor.selection = new vscode.Selection(pos, pos);
      editor.revealRange(
        new vscode.Range(safeL, 0, safeL, 0),
        vscode.TextEditorRevealType.InCenterIfOutsideViewport,
      );
    }
  } catch (err) {
    console.warn("[Code Auditor] openIssueFile failed:", filePath, err);
    flash(`$(warning) Cannot open: ${filePath.split(/[/\\]/).pop()}`);
  }
}

/** Ouvre un fichier et place le curseur sur le diagnostic. */
export async function openDiagnosticFile(
  filePath: string,
  diagnostic: vscode.Diagnostic,
): Promise<void> {
  const uri    = vscode.Uri.file(filePath);
  const doc    = await vscode.workspace.openTextDocument(uri);
  const editor = await vscode.window.showTextDocument(doc);
  const pos    = diagnostic.range.start;
  editor.selection = new vscode.Selection(pos, pos);
  editor.revealRange(diagnostic.range, vscode.TextEditorRevealType.InCenter);
}
