/**
 * IssueApplyService — orchestrates the full Apply Fix lifecycle.
 *
 * Lifecycle:
 *   open → applying → pending_verification → fixed | open | failed
 *   fixed / open / failed → (undo) → open
 *
 * All Supabase/PostgreSQL calls are fire-and-forget on error so that a
 * backend outage never blocks the local developer workflow.
 */

import * as vscode from "vscode";
import * as crypto from "crypto";
import * as fs from "fs";
import type { BackendClient } from "../backendClient";
import type { PatchManager } from "../chat/PatchManager";

// ── Types ─────────────────────────────────────────────────────────────────────

export type IssueStatus =
  | "open"
  | "previewed"
  | "applying"
  | "applied_locally"
  | "pending_verification"
  | "fixed"
  | "failed"
  | "still_detected"
  | "stale"
  | "ignored"
  | "false_positive";

export interface IssueStatusMeta {
  status:      IssueStatus;
  patchId?:    string;
  error?:      string;
  message?:    string;
  history?:    Array<Record<string, unknown>>;
  /** "apply" = smartApply threw (file NOT modified); "verify" = re-scan failed (file WAS modified) */
  errorKind?:  "apply" | "verify";
}

export interface ApplyIssuePayload {
  id:          string;
  filePath:    string;
  title:       string;
  line?:       number | null;
  severity?:   string;
}

export interface FixData {
  fixCode:         string;
  currentCode?:    string;
  fixExplanation?: string;
}

type StatusCallback = (issueId: string, meta: IssueStatusMeta) => void;

// ── Service ───────────────────────────────────────────────────────────────────

export class IssueApplyService {
  private readonly _statuses = new Map<string, IssueStatusMeta>();

  // eslint-disable-next-line @typescript-eslint/no-useless-constructor
  constructor(_context: vscode.ExtensionContext) { /* reserved for future context use */ }

  // ── Public getters ────────────────────────────────────────────────────────

  getMeta(issueId: string): IssueStatusMeta {
    return this._statuses.get(issueId) ?? { status: "open" };
  }

  getStatus(issueId: string): IssueStatus {
    return this.getMeta(issueId).status;
  }

  setStatus(issueId: string, meta: IssueStatusMeta, cb?: StatusCallback): void {
    this._statuses.set(issueId, meta);
    cb?.(issueId, meta);
  }

  // ── Apply ─────────────────────────────────────────────────────────────────

  async apply(
    issue:        ApplyIssuePayload,
    fix:          FixData,
    patchMgr:     PatchManager,
    client:       BackendClient,
    projectPath:  string,
    onStatus:     StatusCallback,
  ): Promise<void> {
    const { id: issueId, filePath } = issue;
    const patchId = crypto.randomBytes(8).toString("hex");

    // ── 1. Read file content BEFORE patch (for snapshot + undo) ─────────────
    let contentBefore = "";
    try {
      contentBefore = fs.readFileSync(filePath, "utf-8");
    } catch {
      this.setStatus(issueId, { status: "failed", error: "Cannot read file before patching." }, onStatus);
      return;
    }

    // ── 2. Create snapshot in PG (non-blocking on failure) ──────────────────
    const workspaceId = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
    void client.createPatchSnapshot({
      issue_id:       issueId,
      patch_id:       patchId,
      file_path:      filePath,
      content_before: contentBefore,
      workspace_id:   workspaceId,
    }).catch((e) => console.warn("[IssueApplyService] snapshot create failed:", e));

    // ── 3. Transition → applying ─────────────────────────────────────────────
    this.setStatus(issueId, { status: "applying", patchId }, onStatus);

    // ── 4. Apply patch via WorkspaceEdit ─────────────────────────────────────
    try {
      await patchMgr.smartApply(filePath, fix.fixCode);
    } catch (e) {
      const err = e instanceof Error ? e.message : String(e);
      this.setStatus(issueId, { status: "failed", patchId, error: err, errorKind: "apply" }, onStatus);
      void client.recordIssueAction({
        issue_id:        issueId,
        file_path:       filePath,
        action:          "verification_failed",
        patch_id:        patchId,
        previous_status: "applying",
        next_status:     "failed",
        metadata:        { error: err },
        workspace_id:    workspaceId,
      }).catch(() => {});
      return;
    }

    // ── 5. Fill snapshot content_after (fire-and-forget) ────────────────────
    try {
      const contentAfter = fs.readFileSync(filePath, "utf-8");
      void client.fillSnapshotAfter(patchId, contentAfter).catch(() => {});
    } catch { /* non-critical */ }

    // ── 6. Record "applied" event in PG (fire-and-forget) ───────────────────
    void client.recordIssueAction({
      issue_id:        issueId,
      file_path:       filePath,
      action:          "applied",
      patch_id:        patchId,
      previous_status: "open",
      next_status:     "pending_verification",
      patch_summary:   fix.fixExplanation?.slice(0, 200),
      workspace_id:    workspaceId,
    }).catch(() => {});

    // ── 7. Transition → pending_verification ─────────────────────────────────
    this.setStatus(issueId, {
      status:  "pending_verification",
      patchId,
      message: "Fix applied — verifying…",
    }, onStatus);

    // ── 8. Re-scan and verify (async — result posted back via callback) ───────
    void this._verify(issueId, filePath, patchId, projectPath, workspaceId, client, onStatus);
  }

  // ── Verify (internal, async) ──────────────────────────────────────────────

  private async _verify(
    issueId:     string,
    filePath:    string,
    patchId:     string,
    projectPath: string,
    workspaceId: string | undefined,
    client:      BackendClient,
    onStatus:    StatusCallback,
  ): Promise<void> {
    try {
      const result = await client.verifyIssueFix({
        issue_id:     issueId,
        file_path:    filePath,
        patch_id:     patchId,
        project_path: projectPath,
        workspace_id: workspaceId,
      });

      if (result.status === "fixed") {
        this.setStatus(issueId, {
          status:  "fixed",
          patchId,
          message: "Issue verified as fixed ✓",
        }, onStatus);
      } else if (result.status === "open") {
        this.setStatus(issueId, {
          status:  "open",
          patchId,
          message: "Fix applied but issue still detected. Review required.",
        }, onStatus);
      } else {
        this.setStatus(issueId, {
          status:    "failed",
          patchId,
          error:     result.error ?? "Verification scan failed.",
          errorKind: "verify",
        }, onStatus);
      }
    } catch (e) {
      this.setStatus(issueId, {
        status:    "failed",
        patchId,
        error:     e instanceof Error ? e.message : String(e),
        errorKind: "verify",
      }, onStatus);
    }
  }

  // ── Undo ──────────────────────────────────────────────────────────────────

  async undo(
    issueId:  string,
    client:   BackendClient,
    _projectPath: string,
    onStatus: StatusCallback,
  ): Promise<void> {
    const meta   = this.getMeta(issueId);
    const patchId = meta.patchId;

    if (!patchId) {
      vscode.window.showWarningMessage("No patch recorded for this issue — cannot undo.");
      return;
    }

    const workspaceId = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;

    try {
      const result = await client.undoIssuePatch(patchId);

      if (result.status === "undone") {
        this.setStatus(issueId, {
          status:  "open",
          message: "Patch reverted. Re-scan recommended.",
        }, onStatus);
        vscode.window.showInformationMessage("Patch reverted successfully.");

        // Record undo event (fire-and-forget)
        void client.recordIssueAction({
          issue_id:        issueId,
          file_path:       "",
          action:          "undo",
          patch_id:        patchId,
          previous_status: meta.status,
          next_status:     "open",
          workspace_id:    workspaceId,
        }).catch(() => {});

      } else if (result.status === "file_changed") {
        vscode.window.showWarningMessage(
          `File changed after patch was applied — automatic rollback refused.\n${result.message}`,
        );
      } else {
        vscode.window.showErrorMessage(`Undo failed: ${result.message}`);
      }
    } catch (e) {
      vscode.window.showErrorMessage(`Undo error: ${e instanceof Error ? e.message : String(e)}`);
    }
  }

  // ── Load history from PG ──────────────────────────────────────────────────

  async loadHistory(
    issueId: string,
    client:  BackendClient,
    onStatus: StatusCallback,
  ): Promise<void> {
    try {
      const data    = await client.getIssueHistory(issueId);
      const current = this.getMeta(issueId);
      this.setStatus(issueId, { ...current, history: data.events }, onStatus);
    } catch { /* non-critical */ }
  }
}
