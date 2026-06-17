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

// ─── Public types ──────────────────────────────────────────────────────────────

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
}

// ─── HardeningManager ─────────────────────────────────────────────────────────

export class HardeningManager implements vscode.Disposable {

  // Fires on any state change → CodeLens + TreeView refresh
  private readonly _onChange = new vscode.EventEmitter<void>();
  public readonly onDidChange = this._onChange.event;

  // Fires when a patch arrives and needs a diff shown to the developer
  private readonly _onAwaiting = new vscode.EventEmitter<HardeningSession>();
  public readonly onAwaiting = this._onAwaiting.event;

  /** One session per normalized file path. */
  private readonly sessions = new Map<string, HardeningSession>();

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
    const s = this.sessions.get(this.norm(filePath));
    if (s) {
      s.status = "error";
      s.errorMsg = msg;
      s.cancelFn = null;
      this._onChange.fire();
    }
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
        s.currentIssue = `Analyzing (${(event.issues as unknown[])?.length ?? 0} issues found)`;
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
        break;
      }

      case "hardening_fix":
        s.status = "running";
        s.currentIssue = event.has_fix
          ? `Fix generated · ${s.currentIssue}`
          : `No fix produced · ${s.currentIssue}`;
        break;

      case "hardening_verify":
        s.status = "running";
        break;

      case "hardening_decide": {
        const verdict = String(event.verdict ?? "");
        if (verdict === "accepted") {
          s.patchesStaged += 1;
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
        break;
      }

      case "error": {
        s.status   = "error";
        s.errorMsg = String(event.content ?? "Unknown error");
        s.cancelFn = null;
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
    this.clearAll();
    this._onChange.dispose();
    this._onAwaiting.dispose();
  }
}
