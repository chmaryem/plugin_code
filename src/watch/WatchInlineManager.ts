/**
 * WatchInlineManager.ts
 *
 * Central manager for all inline watch-mode features.
 * Stores per-file analysis data, applies minimal professional decorations
 * (left border + gutter dot only — no distracting backgrounds or labels),
 * and fires change events to the CodeLens provider.
 *
 * Design inspired by SonarLint / Copilot: minimal visual noise,
 * maximum code readability.
 */

import * as vscode from "vscode";
import { NormalizedWatchEvent, WatchIssue, WatchFix, findFixForIssue } from "./WatchEventTypes";

// ─── Data stored per file ─────────────────────────────────────────────────────

export interface FileWatchData {
  event: NormalizedWatchEvent;
  issues: WatchIssue[];
  fixes: WatchFix[];
  language: string;
  timestamp: number;
}

/** A missing-tests signal for a file (drives the top-of-file "Generate tests" lens). */
export interface TestGapSignal {
  recommendation: string;
}

/** A dependency-impact signal for a file (drives the top-of-file "N impacted" lens). */
export interface ImpactSignal {
  files: string[];
  risk: string;
}

// ─── Decoration factory ───────────────────────────────────────────────────────

/**
 * Creates a minimal decoration: thin left border + gutter dot + overview ruler.
 * No full-line background, no "◀ HIGH" text — keeps the editor clean and readable.
 */
function createIssueDec(color: string): vscode.TextEditorDecorationType {
  return vscode.window.createTextEditorDecorationType({
    isWholeLine: false,
    borderStyle: "none none none solid",
    borderWidth: "0 0 0 2px",
    borderColor: color,
    gutterIconPath: gutterSvg(color),
    gutterIconSize: "60%",
    overviewRulerColor: color + "cc",
    overviewRulerLane: vscode.OverviewRulerLane.Right,
  });
}

const DECORATIONS: Record<string, vscode.TextEditorDecorationType> = {
  critical: createIssueDec("#f44747"),
  error:    createIssueDec("#f44747"),
  warning:  createIssueDec("#f5a623"),
  medium:   createIssueDec("#e5c07b"),
  info:     createIssueDec("#61afef"),
};

/** Applied-fix highlight: brief green flash (or persistent pending-fix indicator). */
const FIX_APPLIED_DEC = vscode.window.createTextEditorDecorationType({
  isWholeLine: true,
  backgroundColor: "rgba(78, 206, 122, 0.18)",
  borderStyle: "none none none solid",
  borderWidth: "0 0 0 3px",
  borderColor: "#4ece7a",
});

// ─── WatchInlineManager ───────────────────────────────────────────────────────

export class WatchInlineManager implements vscode.Disposable {
  /** Fires whenever data changes → triggers CodeLens + Hover refresh. */
  private readonly _onChange = new vscode.EventEmitter<void>();
  public readonly onDidChangeData = this._onChange.event;

  /** Fires after each analysis_result — lets IssuesTreeProvider stay in sync. */
  private readonly _onAnalysisResult = new vscode.EventEmitter<NormalizedWatchEvent>();
  public readonly onDidReceiveAnalysisResult = this._onAnalysisResult.event;

  /** Analysis data keyed by normalized fsPath. */
  private readonly dataByFile = new Map<string, FileWatchData>();

  /** Missing-tests signals keyed by normalized fsPath (inline, no popup). */
  private readonly testGapByFile = new Map<string, TestGapSignal>();

  /** Dependency-impact signals keyed by normalized fsPath (inline, no popup). */
  private readonly impactByFile = new Map<string, ImpactSignal>();

  /** Files currently being analyzed (Phase A spinner). */
  private readonly analyzingFiles = new Set<string>();

  /**
   * Pending fix tracking: after a fix is applied we keep a green highlight
   * on the changed lines until the user saves (Keep) or undos the change.
   * Key: normalized fsPath, Value: 0-based line numbers that changed.
   */
  private readonly pendingFixes = new Map<string, number[]>();

  /**
   * Content snapshots captured just before a fix is applied.
   * Used by undoInlineFix for a targeted rollback that does not disturb the
   * VS Code undo stack or any unrelated edits the developer has made.
   * Key: normalized fsPath, Value: full document text before the fix.
   */
  private readonly _fixSnapshots = new Map<string, string>();

  private readonly disposables: vscode.Disposable[] = [];

  constructor() {
    // Re-apply decorations when the active editor changes
    this.disposables.push(
      vscode.window.onDidChangeActiveTextEditor((editor) => {
        if (editor) {
          this.applyDecorationsToEditor(editor);
          this.applyPendingFixToEditor(editor);
        }
      })
    );

    // Re-apply when new visible editors appear
    this.disposables.push(
      vscode.window.onDidChangeVisibleTextEditors((editors) => {
        for (const editor of editors) {
          this.applyDecorationsToEditor(editor);
          this.applyPendingFixToEditor(editor);
        }
      })
    );

    // Clear issue decorations while re-analysis is in progress
    this.disposables.push(
      vscode.workspace.onDidChangeTextDocument((e) => {
        const path = e.document.uri.fsPath;
        if (this.dataByFile.has(path) && e.contentChanges.length > 0) {
          this.clearFileDecorationsInEditors(path);
        }
      })
    );

    // Auto-clear pending fix highlight when the file is saved
    this.disposables.push(
      vscode.workspace.onDidSaveTextDocument((doc) => {
        const path = doc.uri.fsPath;
        if (this.pendingFixes.has(path)) {
          this.clearPendingFix(path);
        }
      })
    );
  }

  // ── Public API ────────────────────────────────────────────────────────────

  /**
   * Mark a file as being analyzed (Phase A).
   * Immediately clears old decorations so stale issues don't mislead the dev,
   * and fires onChange so the CodeLens shows the spinner.
   */
  public setAnalyzing(filePath: string): void {
    const normalizedPath = this.normalizePath(filePath);
    this.analyzingFiles.add(normalizedPath);
    this.clearFileDecorationsInEditors(normalizedPath);
    this._onChange.fire();
  }

  /** Returns true if the file is currently being analyzed. */
  public isAnalyzing(filePath: string): boolean {
    return this.analyzingFiles.has(this.normalizePath(filePath));
  }

  /** Push a new analysis result for a file. */
  public handleEvent(event: NormalizedWatchEvent): void {
    if (
      !event.filePath ||
      (event.type !== "analysis_result" && event.type !== "diagnostics_update")
    ) {
      return;
    }

    const normalizedPath = this.normalizePath(event.filePath);
    const raw = event.raw as Record<string, unknown>;
    const language = typeof raw.language === "string" ? raw.language : "plaintext";

    // Phase A complete — stop showing spinner
    this.analyzingFiles.delete(normalizedPath);

    this.dataByFile.set(normalizedPath, {
      event,
      issues: event.issues,
      fixes: event.fixes,
      language,
      timestamp: Date.now(),
    });

    // Also clear any stale pending fix (new analysis supersedes it)
    this.pendingFixes.delete(normalizedPath);

    // Fresh analysis supersedes prior test-gap / impact signals. They are
    // re-emitted by the backend right after the analysis_result if still valid.
    this.testGapByFile.delete(normalizedPath);
    this.impactByFile.delete(normalizedPath);

    for (const editor of vscode.window.visibleTextEditors) {
      if (editor.document.uri.fsPath === normalizedPath) {
        this.applyDecorationsToEditor(editor);
      }
    }

    this._onChange.fire();
    this._onAnalysisResult.fire(event);
  }

  /** Get analysis data for a specific file. */
  public getDataForFile(filePath: string): FileWatchData | undefined {
    return this.dataByFile.get(this.normalizePath(filePath));
  }

  /** Get all files with watch data. */
  public getAllFiles(): string[] {
    return [...this.dataByFile.keys()];
  }

  // ── Inline signals (test-gap / dependency-impact) — replace popups ─────────

  /** Record a missing-tests signal so the CodeLens can offer "Generate tests". */
  public setTestGap(filePath: string, recommendation: string): void {
    this.testGapByFile.set(this.normalizePath(filePath), { recommendation });
    this._onChange.fire();
  }

  public getTestGap(filePath: string): TestGapSignal | undefined {
    return this.testGapByFile.get(this.normalizePath(filePath));
  }

  public clearTestGap(filePath: string): void {
    if (this.testGapByFile.delete(this.normalizePath(filePath))) {
      this._onChange.fire();
    }
  }

  /** Record a dependency-impact signal so the CodeLens can show "N impacted". */
  public setImpact(filePath: string, files: string[], risk: string): void {
    this.impactByFile.set(this.normalizePath(filePath), { files, risk });
    this._onChange.fire();
  }

  public getImpact(filePath: string): ImpactSignal | undefined {
    return this.impactByFile.get(this.normalizePath(filePath));
  }

  public clearImpact(filePath: string): void {
    if (this.impactByFile.delete(this.normalizePath(filePath))) {
      this._onChange.fire();
    }
  }

  /**
   * Remove ONE specific issue from a file (called after a successful fix).
   * Does NOT require a full re-analysis to update the UI.
   */
  public clearIssueAtLine(filePath: string, line: number): void {
    const normalizedPath = this.normalizePath(filePath);
    const data = this.dataByFile.get(normalizedPath);
    if (!data) {
      return;
    }

    const newIssues = data.issues.filter((issue) => issue.line !== line);
    if (newIssues.length === data.issues.length) {
      return; // Nothing changed
    }

    this.dataByFile.set(normalizedPath, { ...data, issues: newIssues });

    for (const editor of vscode.window.visibleTextEditors) {
      if (editor.document.uri.fsPath === normalizedPath) {
        this.applyDecorationsToEditor(editor);
      }
    }

    this._onChange.fire();
  }

  /**
   * Restore all issues for a file from the original event data.
   * Called by undoInlineFix to re-show decorations after the user reverts a fix.
   */
  public restoreFileIssues(filePath: string): void {
    const normalizedPath = this.normalizePath(filePath);
    const data = this.dataByFile.get(normalizedPath);
    if (!data) return;

    // Restore from the immutable original event (never mutated)
    const restored = { ...data, issues: [...data.event.issues], fixes: [...data.event.fixes] };
    this.dataByFile.set(normalizedPath, restored);

    for (const editor of vscode.window.visibleTextEditors) {
      if (editor.document.uri.fsPath === normalizedPath) {
        this.applyDecorationsToEditor(editor);
      }
    }

    this._onChange.fire();
  }

  /** Clear a specific file's data completely. */
  public clearFile(filePath: string): void {
    const normalizedPath = this.normalizePath(filePath);
    this.dataByFile.delete(normalizedPath);
    this.pendingFixes.delete(normalizedPath);
    this._fixSnapshots.delete(normalizedPath);
    this.analyzingFiles.delete(normalizedPath);
    this.testGapByFile.delete(normalizedPath);
    this.impactByFile.delete(normalizedPath);
    this.clearFileDecorationsInEditors(normalizedPath);
    this._onChange.fire();
  }

  /** Clear all data (watch stopped). */
  public clearAll(): void {
    this.dataByFile.clear();
    this.pendingFixes.clear();
    this._fixSnapshots.clear();
    this.analyzingFiles.clear();
    this.testGapByFile.clear();
    this.impactByFile.clear();
    this.clearAllDecorations();
    this._onChange.fire();
  }

  // ── Pending fix (inline diff visual) ─────────────────────────────────────

  /**
   * Mark a set of lines as "pending fix" — shows a green highlight to simulate
   * an inline diff view while the developer reviews the applied change.
   * The highlight is removed when the file is saved or undone.
   */
  public setPendingFix(filePath: string, changedLines: number[], snapshot?: string): void {
    const normalizedPath = this.normalizePath(filePath);
    this.pendingFixes.set(normalizedPath, changedLines);
    if (snapshot !== undefined) {
      this._fixSnapshots.set(normalizedPath, snapshot);
    }

    for (const editor of vscode.window.visibleTextEditors) {
      if (editor.document.uri.fsPath === normalizedPath) {
        this.applyPendingFixToEditor(editor);
      }
    }

    this._onChange.fire(); // CodeLens will show "Keep" / "Undo" buttons
  }

  /** Remove the pending fix highlight (after Keep or Undo) and discard the snapshot. */
  public clearPendingFix(filePath: string): void {
    const normalizedPath = this.normalizePath(filePath);
    if (!this.pendingFixes.has(normalizedPath)) {
      return;
    }
    this.pendingFixes.delete(normalizedPath);
    this._fixSnapshots.delete(normalizedPath);

    for (const editor of vscode.window.visibleTextEditors) {
      if (editor.document.uri.fsPath === normalizedPath) {
        editor.setDecorations(FIX_APPLIED_DEC, []);
      }
    }

    this._onChange.fire();
  }

  /** Returns true if there is a pending (unconfirmed) fix for this file. */
  public hasPendingFix(filePath: string): boolean {
    return this.pendingFixes.has(this.normalizePath(filePath));
  }

  /**
   * Returns the document content captured just before the last applied fix.
   * Used by undoInlineFix for a targeted rollback that does not touch any
   * unrelated changes the developer may have made after applying the fix.
   */
  public getFixSnapshot(filePath: string): string | undefined {
    return this._fixSnapshots.get(this.normalizePath(filePath));
  }

  /**
   * Flash a green highlight on a single line after fix is applied.
   * Auto-fades after 2 seconds (no pending state, just visual feedback).
   */
  public flashFixApplied(filePath: string, line: number): void {
    const normalizedPath = this.normalizePath(filePath);
    for (const editor of vscode.window.visibleTextEditors) {
      if (editor.document.uri.fsPath !== normalizedPath) {
        continue;
      }
      const l = Math.max(0, line - 1);
      const range = new vscode.Range(l, 0, l, 0);
      editor.setDecorations(FIX_APPLIED_DEC, [{ range }]);
      setTimeout(() => editor.setDecorations(FIX_APPLIED_DEC, []), 2000);
    }
  }

  // ── Decoration logic ──────────────────────────────────────────────────────

  private applyDecorationsToEditor(editor: vscode.TextEditor): void {
    const data = this.dataByFile.get(this.normalizePath(editor.document.uri.fsPath));

    // Clear all severity decorations first
    for (const dec of Object.values(DECORATIONS)) {
      editor.setDecorations(dec, []);
    }

    if (!data || data.issues.length === 0) {
      return;
    }

    // Group issues by severity → one setDecorations call per severity level
    const groups: Record<string, vscode.DecorationOptions[]> = {
      critical: [], error: [], warning: [], medium: [], info: [],
    };

    for (const issue of data.issues) {
      // Fall back to line 1 (shown at position 0) when the LLM didn't report
      // an exact line — mirrors WatchDiagnostics behaviour.
      const lineNum = Math.max(0, (issue.line ?? 1) - 1);
      const safeLineNum = Math.min(lineNum, editor.document.lineCount - 1);
      const lineText = editor.document.lineAt(safeLineNum);

      // Underline only the non-whitespace part of the line
      const trimmedStart = lineText.text.length - lineText.text.trimStart().length;
      const range = new vscode.Range(
        safeLineNum, trimmedStart,
        safeLineNum, lineText.range.end.character
      );

      const sev = issue.severity in groups ? issue.severity : "info";
      groups[sev].push({
        range,
        hoverMessage: buildHoverMarkdown(
          issue,
          findFixForIssue(issue, data.fixes),
          data.language,
          data.event.ragDocsUsed,
        ),
      });
    }

    for (const [sev, opts] of Object.entries(groups)) {
      if (DECORATIONS[sev] && opts.length > 0) {
        editor.setDecorations(DECORATIONS[sev], opts);
      }
    }
  }

  private applyPendingFixToEditor(editor: vscode.TextEditor): void {
    const lines = this.pendingFixes.get(this.normalizePath(editor.document.uri.fsPath));
    if (!lines || lines.length === 0) {
      return;
    }
    const ranges = lines
      .filter((l) => l >= 0 && l < editor.document.lineCount)
      .map((l) => ({ range: editor.document.lineAt(l).range }));
    editor.setDecorations(FIX_APPLIED_DEC, ranges);
  }

  private clearFileDecorationsInEditors(filePath: string): void {
    for (const editor of vscode.window.visibleTextEditors) {
      if (this.normalizePath(editor.document.uri.fsPath) === filePath) {
        for (const dec of Object.values(DECORATIONS)) {
          editor.setDecorations(dec, []);
        }
      }
    }
  }

  private clearAllDecorations(): void {
    for (const editor of vscode.window.visibleTextEditors) {
      for (const dec of Object.values(DECORATIONS)) {
        editor.setDecorations(dec, []);
      }
      editor.setDecorations(FIX_APPLIED_DEC, []);
    }
  }

  /**
   * Normalize a file path to VS Code's canonical fsPath format.
   * On Windows: lowercase drive letter + backslashes.
   */
  private normalizePath(filePath: string): string {
    try {
      return vscode.Uri.file(filePath).fsPath;
    } catch {
      return filePath;
    }
  }

  public dispose(): void {
    this.clearAll();
    for (const d of this.disposables) {
      d.dispose();
    }
    for (const dec of Object.values(DECORATIONS)) {
      dec.dispose();
    }
    FIX_APPLIED_DEC.dispose();
    this._onChange.dispose();
    this._onAnalysisResult.dispose();
  }
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

function gutterSvg(color: string): vscode.Uri {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 16 16">
    <circle cx="8" cy="8" r="4" fill="${color}"/>
  </svg>`;
  return vscode.Uri.parse(
    `data:image/svg+xml;base64,${Buffer.from(svg).toString("base64")}`
  );
}

export function buildHoverMarkdown(
  issue: WatchIssue,
  fix: WatchFix | undefined,
  language: string,
  ragDocsUsed?: number,
): vscode.MarkdownString {
  const sevIcon: Record<string, string> = {
    critical: "🔴", error: "🔴", warning: "🟠", medium: "🟡", info: "🔵",
  };
  const icon = sevIcon[issue.severity] ?? "⚪";
  const label = issue.severity.toUpperCase();

  const md = new vscode.MarkdownString("", true);
  md.isTrusted = true;
  md.supportHtml = false;

  // Header: severity + title
  md.appendMarkdown(`### ${icon} ${label} — ${issue.title}\n\n`);
  md.appendMarkdown(`${issue.message}\n\n`);

  // Suggestion — concise, actionable
  if (issue.suggestion) {
    md.appendMarkdown(`**💡** ${issue.suggestion}\n\n`);
  }

  // Fix section — quality-aware header tells the dev what to expect
  if (fix?.fixed_code?.trim()) {
    const isVerified = fix.applicable !== false && fix.apply_mode !== "manual";
    const fixHeader  = isVerified
      ? `✅ **Fix ready** · ready to apply`
      : `⚠️ **Advisory** · apply manually`;
    const explanation = fix.explanation?.trim();

    md.appendMarkdown(`---\n\n${fixHeader}`);
    if (explanation) {
      md.appendMarkdown(` · *${explanation}*`);
    }
    md.appendMarkdown(`\n\n`);
    md.appendCodeblock(fix.fixed_code, language || "plaintext");
  }

  // Source quality — one natural-language line, no jargon
  if (ragDocsUsed && ragDocsUsed > 0) {
    const patternWord = ragDocsUsed === 1 ? "pattern" : "patterns";
    md.appendMarkdown(`\n*📚 Verified against ${ragDocsUsed} known ${patternWord}*\n`);
  }

  return md;
}
