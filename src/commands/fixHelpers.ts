/**
 * fixHelpers.ts — Logique d'application des fixes (fonctions pures, sans enregistrement de commandes).
 *
 * Stratégies d'application (smartApplyFix) :
 *   1. diff_hunks   — toujours préféré (hunks ligne par ligne)
 *   2. exact match  — indexOf(current_code)
 *   3. normalized   — match insensible aux espaces
 *   4. line-number  — remplacement ligne ciblée (fallback mono-ligne sûr)
 *   5. full_file    — dernier recours, avec garde de sécurité
 */

import * as vscode from "vscode";
import {
  WatchFix, WatchIssue, WSDiffHunk,
  NormalizedWatchEvent, findFixForIssue, fixHasReplacement,
} from "../watch/WatchEventTypes";
import { WatchInlineManager } from "../watch/WatchInlineManager";
import { flash } from "./shared";

// ─── Helpers d'inspection ─────────────────────────────────────────────────────

export function looksTruncated(code: string): boolean {
  return code.includes("use diff_hunks for details") || /\.\.\.\s*\[/.test(code);
}

/**
 * Retourne le fix correspondant à une issue dans un événement.
 * Préfère un lien explicite (fix_id / issue_id / line), puis l'index positionnel.
 */
export function getFixForEvent(
  event?: NormalizedWatchEvent,
  issueIndex = 0,
): WatchFix | undefined {
  if (!event) return undefined;
  const issue = event.issues[issueIndex];
  return findFixForIssue(issue, event.fixes) ?? event.fixes[issueIndex];
}

// ─── Algorithme de match normalisé ───────────────────────────────────────────

/**
 * Recherche `currentCode` dans `originalText` en normalisant les espaces.
 * Retourne les offsets en octets { start, end } dans le texte original, ou undefined.
 */
export function findNormalizedMatch(
  originalText: string,
  currentCode: string,
): { start: number; end: number } | undefined {
  const normalize = (s: string) =>
    s.replace(/[ \t]+/g, " ").replace(/\r\n/g, "\n").trim();
  const normOrig    = normalize(originalText);
  const normCurrent = normalize(currentCode);
  if (!normCurrent) return undefined;

  const normIdx = normOrig.indexOf(normCurrent);
  if (normIdx < 0) return undefined;

  let origPos   = 0;
  let normPos   = 0;
  let startOrig = -1;

  while (origPos < originalText.length) {
    if (normPos === normIdx) { startOrig = origPos; break; }
    const ch   = originalText[origPos];
    const isWS = /[ \t]/.test(ch);
    if (isWS && normPos > 0 && normOrig[normPos - 1] === " ") { origPos++; continue; }
    normPos++;
    origPos++;
  }

  if (startOrig < 0) return undefined;

  let endOrig       = startOrig;
  let normConsumed  = 0;
  const normLen     = normCurrent.length;

  while (endOrig < originalText.length && normConsumed < normLen) {
    const ch   = originalText[endOrig];
    const isWS = /[ \t]/.test(ch);
    if (isWS && normConsumed > 0 && normCurrent[normConsumed - 1] === " ") {
      endOrig++;
      continue;
    }
    normConsumed++;
    endOrig++;
  }

  return { start: startOrig, end: endOrig };
}

// ─── Application de diff hunks ────────────────────────────────────────────────

/**
 * Applique les diff hunks dans l'ordre inverse (bas → haut) pour préserver
 * les positions de lignes.
 */
export async function applyDiffHunks(
  editor: vscode.TextEditor,
  hunks: WSDiffHunk[],
): Promise<boolean> {
  const sorted = [...hunks].sort((a, b) => b.start_line - a.start_line);
  if (sorted.length === 0) return false;

  return editor.edit((builder) => {
    const doc = editor.document;
    for (const hunk of sorted) {
      const startLine  = Math.max(0, Number(hunk.start_line || 1) - 1);
      const endLine    = Math.max(startLine, Number(hunk.end_line || hunk.start_line || 1) - 1);
      const replacement = Array.isArray(hunk.new_lines) ? hunk.new_lines.join("\n") : "";
      const hasOriginal = Array.isArray(hunk.original_lines) && hunk.original_lines.length > 0;

      if (!hasOriginal && replacement) {
        const insertAt = new vscode.Position(Math.min(startLine, doc.lineCount), 0);
        builder.insert(insertAt, replacement + "\n");
        continue;
      }
      const safeStart = Math.min(startLine, Math.max(0, doc.lineCount - 1));
      const safeEnd   = Math.min(endLine,   Math.max(0, doc.lineCount - 1));
      const start     = new vscode.Position(safeStart, 0);

      if (replacement.length === 0) {
        const end = safeEnd + 1 < doc.lineCount
          ? new vscode.Position(safeEnd + 1, 0)
          : doc.lineAt(safeEnd).range.end;
        builder.replace(new vscode.Range(start, end), "");
      } else {
        const end = doc.lineAt(safeEnd).range.end;
        builder.replace(new vscode.Range(start, end), replacement);
      }
    }
  });
}

// ─── Détection des lignes modifiées ──────────────────────────────────────────

/** Détecte quels indices de lignes (base 0) ont changé entre deux versions du texte. */
export function detectChangedLines(
  originalText: string,
  newText: string,
  issueLine?: number | null,
): number[] {
  const orig    = originalText.split("\n");
  const next    = newText.split("\n");
  const changed: number[] = [];

  const maxLen = Math.max(orig.length, next.length);
  for (let i = 0; i < maxLen && changed.length < 20; i++) {
    if (orig[i] !== next[i]) changed.push(i);
  }

  if (changed.length === 0 && issueLine != null) {
    changed.push(Math.max(0, issueLine - 1));
  }
  return changed;
}

// ─── Post-fix : surbrillance verte ───────────────────────────────────────────

/**
 * Appelée après chaque fix réussi :
 *  1. Surligne les lignes modifiées en vert (diff inline — le dev révise ici)
 *  2. Supprime l'issue spécifique des décorations/CodeLens immédiatement
 *
 * NOTE : Pas de sauvegarde automatique. Le dev doit cliquer "Keep & Save" (CodeLens)
 * pour écrire le fix sur disque — évite les mauvais fixes sauvegardés silencieusement.
 */
export async function handleFixSuccess(
  doc: vscode.TextDocument,
  issue: WatchIssue | undefined,
  watchInlineManager: WatchInlineManager | undefined,
  originalText: string,
): Promise<void> {
  const filePath    = doc.uri.fsPath;
  const changedLines = detectChangedLines(originalText, doc.getText(), issue?.line);

  if (changedLines.length > 0) {
    watchInlineManager?.setPendingFix(filePath, changedLines);
  }
  if (issue?.line != null) {
    watchInlineManager?.clearIssueAtLine(filePath, issue.line);
  }
}

// ─── Application intelligente (5 stratégies) ─────────────────────────────────

/**
 * Applique un fix via 5 stratégies de repli (plus précise → plus sûre) :
 *   1. diff_hunks   — toujours préféré
 *   2. exact match  — indexOf(current_code)
 *   3. normalized   — insensible aux espaces
 *   4. line-number  — remplacement ligne ciblée (fallback mono-ligne sûr)
 *   5. full_file    — dernier recours, avec garde de sécurité
 */
export async function smartApplyFix(
  editor: vscode.TextEditor,
  fix: WatchFix,
  issue: WatchIssue | undefined,
  watchInlineManager: WatchInlineManager | undefined,
): Promise<boolean> {
  const doc          = editor.document;
  const originalText = doc.getText();

  // ── Stratégie 1 : diff_hunks ──────────────────────────────────────────────
  if ((fix.diff_hunks?.length ?? 0) > 0) {
    const ok = await applyDiffHunks(editor, fix.diff_hunks!);
    if (ok) await handleFixSuccess(doc, issue, watchInlineManager, originalText);
    return ok;
  }

  const currentCode = String(fix.current_code || "");
  const fixedCode   = String(fix.fixed_code   ?? "");

  // ── Stratégie 2 : exact snippet match ────────────────────────────────────
  if (currentCode.trim()) {
    const idx = originalText.indexOf(currentCode);
    if (idx >= 0) {
      const start = doc.positionAt(idx);
      const end   = doc.positionAt(idx + currentCode.length);
      const ok = await editor.edit((b) => b.replace(new vscode.Range(start, end), fixedCode));
      if (ok) await handleFixSuccess(doc, issue, watchInlineManager, originalText);
      return ok;
    }

    // ── Stratégie 3 : normalized snippet match ────────────────────────────
    const match = findNormalizedMatch(originalText, currentCode);
    if (match) {
      const start = doc.positionAt(match.start);
      const end   = doc.positionAt(match.end);
      const ok = await editor.edit((b) => b.replace(new vscode.Range(start, end), fixedCode));
      if (ok) await handleFixSuccess(doc, issue, watchInlineManager, originalText);
      return ok;
    }
  }

  // ── Stratégie 4 : remplacement ligne ciblée (fallback mono-ligne sûr) ────
  if (currentCode.trim() && fixedCode.trim() && !fixedCode.includes("\n") && issue?.line != null) {
    const lineIdx  = Math.max(0, issue.line - 1);
    const safeLine = Math.min(lineIdx, doc.lineCount - 1);
    const lineText = doc.lineAt(safeLine).text.trim();
    const anchor   = currentCode.split("\n")[0].trim().slice(0, 16);
    if (anchor && lineText.includes(anchor)) {
      const lineRange = doc.lineAt(safeLine).range;
      const ok = await editor.edit((b) => b.replace(lineRange, fixedCode));
      if (ok) await handleFixSuccess(doc, issue, watchInlineManager, originalText);
      return ok;
    }
  }

  // ── Stratégie 5 : remplacement full-file (dernier recours avec garde) ────
  const isFullFile = fix.apply_mode === "full_file";
  if (isFullFile && fixedCode.trim()) {
    if (looksTruncated(fixedCode)) {
      flash("$(warning) Fix looks truncated — re-run analysis to regenerate it.");
      return false;
    }

    const origLineCount  = originalText.split("\n").length;
    const fixedLineCount = fixedCode.split("\n").length;

    if (origLineCount > 10 && fixedLineCount < origLineCount * 0.5) {
      const choice = await vscode.window.showWarningMessage(
        `⚠️ This "full-file" fix only has ${fixedLineCount} lines but the file has ${origLineCount}.\n` +
        "Applying it will delete the rest of the file — it may be a partial fix.",
        { modal: true },
        "Apply Anyway",
        "Cancel",
      );
      if (choice !== "Apply Anyway") return false;
    }

    const fullRange = new vscode.Range(
      doc.positionAt(0),
      doc.positionAt(originalText.length),
    );
    const ok = await editor.edit((b) => b.replace(fullRange, fixedCode));
    if (ok) await handleFixSuccess(doc, issue, watchInlineManager, originalText);
    return ok;
  }

  flash("$(warning) Couldn't anchor this fix — try 'Ask AI' from Browse issues.", 5000);
  return false;
}

// ─── Application de tous les fixes d'un fichier ──────────────────────────────

/**
 * Applique TOUS les fixes disponibles d'un fichier en une seule opération texte.
 * Traite de bas en haut (par numéro de ligne) pour éviter les décalages de position.
 */
export async function applyAllFixesInFile(
  event: NormalizedWatchEvent,
  filePath: string,
  watchInlineManager: WatchInlineManager | undefined,
): Promise<void> {
  const uri    = vscode.Uri.file(filePath);
  const doc    = await vscode.workspace.openTextDocument(uri);
  const editor = await vscode.window.showTextDocument(doc);

  const pairs = event.issues
    .map((issue, i) => ({ issue, fix: getFixForEvent(event, i) }))
    .filter((p) => fixHasReplacement(p.fix))
    .sort((a, b) => (b.issue.line ?? 0) - (a.issue.line ?? 0));

  if (pairs.length === 0) {
    flash("$(info) No fixable issues in this file.");
    return;
  }

  let text  = doc.getText();
  let count = 0;

  for (const { fix } of pairs) {
    if (!fix) continue;
    const current = String(fix.current_code || "");
    const fixed   = String(fix.fixed_code   ?? "");

    if (current.trim() && text.includes(current)) {
      text = text.replace(current, fixed);
      count++;
      continue;
    }
    const match = findNormalizedMatch(text, current);
    if (match) {
      text = text.slice(0, match.start) + fixed + text.slice(match.end);
      count++;
    }
  }

  if (count === 0) {
    flash("$(warning) Couldn't auto-apply fixes — code may have changed since analysis.", 5000);
    return;
  }

  const fullRange = new vscode.Range(
    doc.positionAt(0),
    doc.positionAt(doc.getText().length),
  );
  const ok = await editor.edit((b) => b.replace(fullRange, text));

  if (ok) {
    watchInlineManager?.clearFile(filePath);
    await doc.save();
    const skipped = pairs.length - count;
    const msg = `$(check) Applied ${count} fix${count > 1 ? "es" : ""}` +
      (skipped > 0 ? ` · ${skipped} left for manual review` : "");
    flash(msg);
  }
}

// ─── Preview helper ───────────────────────────────────────────────────────────

/**
 * Construit le texte prévisualisé après application du fix, sans modifier l'éditeur.
 * Retourne undefined si la prévisualisation est impossible (fix tronqué, ancre non trouvée).
 */
export function buildPreviewText(
  originalText: string,
  fix: WatchFix,
): string | undefined {
  // Stratégie 1 : diff_hunks
  if ((fix.diff_hunks?.length ?? 0) > 0) {
    const lines = originalText.split(/\r?\n/);
    const hunks = [...(fix.diff_hunks ?? [])].sort((a, b) => b.start_line - a.start_line);
    for (const hunk of hunks) {
      const start      = Math.max(0, Number(hunk.start_line || 1) - 1);
      const end        = Math.max(start, Number(hunk.end_line || hunk.start_line || 1) - 1);
      const newLines   = Array.isArray(hunk.new_lines) ? hunk.new_lines : [];
      const hasOrig    = Array.isArray(hunk.original_lines) && hunk.original_lines.length > 0;
      if (!hasOrig && newLines.length > 0) {
        lines.splice(start, 0, ...newLines);
      } else {
        lines.splice(start, Math.max(1, end - start + 1), ...newLines);
      }
    }
    return lines.join("\n");
  }

  // Stratégie 2 : snippet
  const currentCode = String(fix.current_code || "");
  const fixedCode   = String(fix.fixed_code   ?? "");
  if (currentCode.trim() && fixedCode !== undefined) {
    const idx = originalText.indexOf(currentCode);
    if (idx >= 0) {
      return originalText.slice(0, idx) + fixedCode + originalText.slice(idx + currentCode.length);
    }
    const match = findNormalizedMatch(originalText, currentCode);
    if (match) {
      return originalText.slice(0, match.start) + fixedCode + originalText.slice(match.end);
    }
  }

  // Stratégie 3 : full file (dernier recours avec garde)
  if (fix.apply_mode === "full_file" && fixedCode.trim() && !looksTruncated(fixedCode)) {
    const origLines  = originalText.split("\n").length;
    const fixedLines = fixedCode.split("\n").length;
    if (origLines > 10 && fixedLines < origLines * 0.5) return undefined;
    return fixedCode;
  }

  return undefined;
}
