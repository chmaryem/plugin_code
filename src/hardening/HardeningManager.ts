/**
 * HardeningManager.ts
 *
 * Central state manager for the agentic hardening loop.
 * Receives SSE events from /api/harden/start and /api/harden/continue,
 * maintains per-file session state, and fires change events so the
 * CodeLens provider and sidebar view can react.
 *
 * Zero-popup: no showInformationMessage / showWarningMessage ever called here.
 * All feedback surfaces inline: CodeLens, status bar, sidebar TreeView.
 */

import * as vscode from "vscode";
import type { IssueDiagnostic, FixSuggestion } from "../backendClient";

// ─── Public types ──────────────────────────────────────────────────────────────

/** Emitted when hardening_analyze produces a fresh issue list for a file. */
export interface HardeningAnalysisResult {
  filePath:  string;
  language:  string;
  score:     number;
  issues:    IssueDiagnostic[];
  fixes:     FixSuggestion[];
  iteration: number;
}

/** Emitted when a fix is accepted (verdict=accepted) for an issue. */
export interface HardeningFixAccepted {
  filePath:     string;
  issueId:      string;      // same key as _issue_id() in hardening_graph.py
  issueSummary: string;
  currentCode:  string;
  patchedCode:  string;
  approach:     string;
}

export interface HardeningPatch {
  issue_id:      string;
  issue_summary: string;   // "ERROR: SQL injection · line 12"
  approach:      string;
  original_code: string;
  patched_code:  string;   // full patched file content (set by node_verify)
  static_ok:     boolean;
  tests_ok:      boolean | null;
  test_summary:  string;
}

export type HardeningStatus =
  | "idle"
  | "running"
  | "awaiting"
  | "done"
  | "error";

export type AttemptResult = "kept" | "rejected" | "skipped" | "no_fix" | "pending";

export interface AttemptEntry {
  summary: string;       // e.g. "[CRITICAL] SQL injection · line 42"
  result:  AttemptResult;
}

export interface HardeningSession {
  sessionId:     string;
  filePath:      string;
  language:      string;
  status:        HardeningStatus;
  iteration:     number;
  maxIterations: number;
  scoreBefore:   number;
  scoreCurrent:  number;
  patchesStaged: number;
  currentIssue:  string;               // short label for display
  currentPatch:  HardeningPatch | null; // set when status === "awaiting"
  doneReason:    string;
  errorMsg:      string;
  cancelFn:      (() => void) | null;  // abort the SSE stream
  attemptLog:    AttemptEntry[];       // chronological history of what the agent tried
  // Staleness tracking
  fileHash:      string;               // content hash at scan start — used to detect stale results
  isStale:       boolean;              // true when file changed after scan
  scannedAt:     Date | null;          // timestamp of last completed scan
}

// ─── HardeningManager ─────────────────────────────────────────────────────────

export class HardeningManager implements vscode.Disposable {

  // Fires on any state change → CodeLens + TreeView refresh
  private readonly _onChange = new vscode.EventEmitter<void>();
  public readonly onDidChange = this._onChange.event;

  // Fires when a patch arrives and needs a diff shown to the developer
  private readonly _onAwaiting = new vscode.EventEmitter<HardeningSession>();
  public readonly onAwaiting = this._onAwaiting.event;

  // ── Issues Panel bridge events ─────────────────────────────────────────────

  /**
   * Fires when hardening_analyze completes — carries the full issue+fix list
   * so the Issues Panel can refresh without waiting for the hardening loop to end.
   */
  private readonly _onAnalysisResult = new vscode.EventEmitter<HardeningAnalysisResult>();
  public readonly onDidProduceResult = this._onAnalysisResult.event;

  /**
   * Fires when hardening_decide emits verdict=accepted.
   * The Issues Panel uses this to inject the fix into the matching issue row
   * and mark it "fix ✓ (hardening)" — dev can still Preview & Apply or ignore.
   */
  private readonly _onFixAccepted = new vscode.EventEmitter<HardeningFixAccepted>();
  public readonly onDidAcceptFix = this._onFixAccepted.event;

  /** One session per normalized file path. */
  private readonly sessions = new Map<string, HardeningSession>();

  /** Auto-purge timers: done/error sessions removed after 90s. */
  private readonly _purgeTimers = new Map<string, ReturnType<typeof setTimeout>>();

  // ── Session lifecycle ──────────────────────────────────────────────────────

  public initSession(filePath: string, language = "python", maxIterations = 6): HardeningSession {
    const path = this.norm(filePath);
    // Cancel any running session for this file
    const existing = this.sessions.get(path);
    existing?.cancelFn?.();

    const session: HardeningSession = {
      sessionId:     "",
      filePath:      path,
      language,
      status:        "running",
      iteration:     0,
      maxIterations,
      scoreBefore:   0,
      scoreCurrent:  0,
      patchesStaged: 0,
      currentIssue:  "Analyzing…",
      currentPatch:  null,
      doneReason:    "",
      errorMsg:      "",
      cancelFn:      null,
      attemptLog:    [],
      fileHash:      "",
      isStale:       false,
      scannedAt:     null,
    };

    this.sessions.set(path, session);
    this._onChange.fire();
    return session;
  }

  public getSession(filePath: string): HardeningSession | undefined {
    return this.sessions.get(this.norm(filePath));
  }

  public getAllSessions(): HardeningSession[] {
    return [...this.sessions.values()];
  }

  public endSession(filePath: string): void {
    const session = this.sessions.get(this.norm(filePath));
    if (session) {
      session.cancelFn?.();
      this.sessions.delete(this.norm(filePath));
      this._onChange.fire();
    }
  }

  public clearAll(): void {
    for (const s of this.sessions.values()) {
      s.cancelFn?.();
    }
    this.sessions.clear();
    this._onChange.fire();
  }

  // ── Setters (called from command handlers) ─────────────────────────────────

  public setSessionId(filePath: string, sessionId: string): void {
    const s = this.sessions.get(this.norm(filePath));
    if (s) { s.sessionId = sessionId; }
  }

  public setCancelFn(filePath: string, fn: () => void): void {
    const s = this.sessions.get(this.norm(filePath));
    if (s) { s.cancelFn = fn; }
  }

  public setRunning(filePath: string): void {
    const s = this.sessions.get(this.norm(filePath));
    if (s) {
      s.status = "running";
      s.currentPatch = null;
      this._onChange.fire();
    }
  }

  public setError(filePath: string, msg: string): void {
    const path = this.norm(filePath);
    const s = this.sessions.get(path);
    if (s) {
      s.status = "error";
      s.errorMsg = msg;
      s.cancelFn = null;
      this._onChange.fire();
      this._scheduleAutoPurge(path);
    }
  }

  /** Record the file content hash at scan start — used to detect stale results. */
  public setFileHash(filePath: string, hash: string): void {
    const s = this.sessions.get(this.norm(filePath));
    if (s) { s.fileHash = hash; s.isStale = false; }
  }

  /** Mark session results as stale (called when the file changes after a scan). */
  public markStale(filePath: string): void {
    const s = this.sessions.get(this.norm(filePath));
    if (s && (s.status === "done" || s.scannedAt !== null)) {
      s.isStale = true;
      this._onChange.fire();
    }
  }

  /** Schedule auto-removal of a done/error session after 90 s. */
  private _scheduleAutoPurge(normPath: string): void {
    const existing = this._purgeTimers.get(normPath);
    if (existing) { clearTimeout(existing); }
    const t = setTimeout(() => {
      this.sessions.delete(normPath);
      this._purgeTimers.delete(normPath);
      this._onChange.fire();
    }, 90_000);
    this._purgeTimers.set(normPath, t);
  }

  // ── SSE event processing ────────────────────────────────────────────────────

  /**
   * Main entry point for SSE events from the backend.
   * Maps event types → session state mutations.
   */
  public handleEvent(filePath: string, event: Record<string, unknown>): void {
    const s = this.sessions.get(this.norm(filePath));
    if (!s) return;

    const type = String(event.type ?? "");

    // Capture session_id from any event that carries it
    if (event.session_id && !s.sessionId) {
      s.sessionId = String(event.session_id);
    }

    switch (type) {

      case "hardening_analyze": {
        const iter  = Number(event.iteration ?? s.iteration);
        const score = Number(event.score ?? s.scoreCurrent);
        if (iter === 0 && s.scoreBefore === 0) {
          s.scoreBefore = score;
        }
        s.scoreCurrent = score;
        s.iteration    = iter;
        s.status       = "running";
        const rawIssues = (event.issues as unknown[]) ?? [];
        s.currentIssue = `Analyzing (${rawIssues.length} issues found)`;

        // Bridge → Issues Panel: push fresh issue+fix list as an AnalysisResult.
        // Only on iteration 0 (first scan) — avoids re-flooding the panel on
        // every re-analyze. Subsequent accepted fixes update the panel via
        // onDidAcceptFix instead.
        if (iter === 0 && rawIssues.length > 0) {
          const issues = rawIssues as IssueDiagnostic[];
          const fixes  = ((event.fixes as unknown[]) ?? []) as FixSuggestion[];
          this._onAnalysisResult.fire({
            filePath:  s.filePath,
            language:  s.language,
            score,
            issues,
            fixes,
            iteration: iter,
          });
        }
        break;
      }

      case "hardening_plan": {
        const issue = (event.issue ?? {}) as Record<string, unknown>;
        const sev   = String(issue.severity ?? "");
        const msg   = String(issue.message  ?? "").slice(0, 60);
        const tryN  = Number(event.try_num ?? 1);
        s.iteration    = Number(event.iteration ?? s.iteration);
        s.status       = "running";
        s.currentIssue = `[${sev.toUpperCase()}] ${msg}${tryN > 1 ? ` (try ${tryN})` : ""}`;
        // Log each attempt so the sidebar can show what the agent tried
        s.attemptLog.push({ summary: s.currentIssue, result: "pending" });
        break;
      }

      case "hardening_fix": {
        // Show a status prefix on the CURRENT issue label without accumulating it.
        // s.currentIssue is always set fresh by hardening_plan; here we only
        // prepend a one-word status so successive fix events don't snowball.
        const baseLabel = s.currentIssue
          .replace(/^(?:Fix generated|No fix produced) · /, "");
        s.status       = "running";
        s.currentIssue = event.has_fix
          ? `Fix generated · ${baseLabel}`
          : `No fix produced · ${baseLabel}`;
        break;
      }

      case "hardening_verify":
        s.status = "running";
        break;

      case "hardening_decide": {
        const verdict = String(event.verdict ?? "");
        if (verdict === "accepted") {
          s.patchesStaged += 1;

          // Bridge → Issues Panel: signal the fix so the panel can inject
          // before/after inline and offer Preview & Apply to the developer.
          const patch = (event.patch ?? {}) as Record<string, unknown>;
          this._onFixAccepted.fire({
            filePath:     s.filePath,
            issueId:      String(patch.issue_id      ?? ""),
            issueSummary: String(patch.issue_summary ?? ""),
            currentCode:  String(patch.original_code ?? ""),
            patchedCode:  String(patch.patched_code  ?? ""),
            approach:     String(patch.approach      ?? ""),
          });
        }
        // Resolve the most recent pending log entry
        const logResult: AttemptResult =
          verdict === "accepted" ? "kept"     :
          verdict === "rejected" ? "rejected" :
          verdict === "skipped"  ? "skipped"  : "no_fix";
        const last = s.attemptLog[s.attemptLog.length - 1];
        if (last && last.result === "pending") {
          last.result = logResult;
        }
        break;
      }

      case "hardening_awaiting": {
        s.status       = "awaiting";
        const patch    = (event.patch ?? {}) as Record<string, unknown>;
        s.currentPatch = {
          issue_id:      String(patch.issue_id      ?? ""),
          issue_summary: String(patch.issue_summary ?? ""),
          approach:      String(patch.approach      ?? ""),
          original_code: String(patch.original_code ?? ""),
          patched_code:  String(patch.patched_code  ?? ""),
          static_ok:     Boolean(patch.static_ok),
          tests_ok:      patch.tests_ok == null ? null : Boolean(patch.tests_ok),
          test_summary:  String(patch.test_summary  ?? ""),
        };
        if (event.session_id) {
          s.sessionId = String(event.session_id);
        }
        this._onChange.fire();
        this._onAwaiting.fire({ ...s });
        return; // already fired onChange above
      }

      case "hardening_done": {
        s.status        = "done";
        s.scoreCurrent  = Number(event.score_after  ?? s.scoreCurrent);
        s.scoreBefore   = Number(event.score_before ?? s.scoreBefore);
        s.patchesStaged = Number(event.patches_staged ?? s.patchesStaged);
        s.iteration     = Number(event.iterations     ?? s.iteration);
        s.doneReason    = String(event.done_reason    ?? "");
        s.cancelFn      = null;
        s.scannedAt     = new Date();
        this._scheduleAutoPurge(this.norm(filePath));
        break;
      }

      case "error": {
        s.status   = "error";
        s.errorMsg = String(event.content ?? "Unknown error");
        s.cancelFn = null;
        this._scheduleAutoPurge(this.norm(filePath));
        break;
      }

      default:
        return; // unknown event type — no state change needed
    }

    this._onChange.fire();
  }

  // ── Helpers ────────────────────────────────────────────────────────────────

  private norm(filePath: string): string {
    try {
      return vscode.Uri.file(filePath).fsPath;
    } catch {
      return filePath;
    }
  }

  public dispose(): void {
    for (const t of this._purgeTimers.values()) { clearTimeout(t); }
    this._purgeTimers.clear();
    this.clearAll();
    this._onChange.dispose();
    this._onAwaiting.dispose();
  }
}
