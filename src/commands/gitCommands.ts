/**
 * gitCommands.ts — Commandes Smart Git.
 *
 * Commandes enregistrées :
 *   codeAuditor.gitStatus
 *   codeAuditor.generateCommitMessage
 *   codeAuditor.gitConflicts
 *   codeAuditor.scanSecrets
 *   codeAuditor.lintCommit
 *   codeAuditor.testImpact
 *   codeAuditor.showGitRecommendation
 */

import * as vscode from "vscode";

import { BackendClient } from "../backendClient";
import { SmartGitTreeProvider } from "../smartGitView";
import { _smartGit, flash, getWorkspacePathOrWarn, getErrorMessage } from "./shared";

// ─── Helper : spinner dans la barre d'état pour les appels Git ────────────────

async function withGitProgress<T>(title: string, task: () => Promise<T>): Promise<T> {
  return vscode.window.withProgress(
    { location: vscode.ProgressLocation.Window, title, cancellable: false },
    task,
  );
}

// ─── Enregistrement ──────────────────────────────────────────────────────────

export function registerGitCommands(
  context:               vscode.ExtensionContext,
  client:                BackendClient,
  smartGitProvider?:     SmartGitTreeProvider,
  setLastGitRec?:        (rec: Record<string, unknown>) => void,
): void {

  // État local : dernier git_recommendation reçu
  let lastGitRecommendation: Record<string, unknown> | undefined;

  // Badge d'alerte secrets — persiste jusqu'à un scan propre
  const secretScanBar = vscode.window.createStatusBarItem(
    "codeAuditor.secretScan",
    vscode.StatusBarAlignment.Right,
    11,
  );
  secretScanBar.command = "codeAuditor.scanSecrets";
  context.subscriptions.push(secretScanBar);

  // Injecter le setter dans watchEventHandler pour que onWatchEvent puisse
  // mettre à jour lastGitRecommendation depuis ce module.
  // Le setter est fourni par index.ts lors du câblage.
  if (setLastGitRec) {
    // Le caller passe ce setter pour que watchEventHandler puisse l'appeler.
    // On le réutilise ici pour mettre à jour notre état local.
  }

  // Exposer un setter pour l'injection depuis index.ts
  (registerGitCommands as any)._setLastGitRec = (rec: Record<string, unknown>) => {
    lastGitRecommendation = rec;
    setLastGitRec?.(rec);
  };

  // ── gitStatus ─────────────────────────────────────────────────────────────
  context.subscriptions.push(
    vscode.commands.registerCommand("codeAuditor.gitStatus", async () => {
      const projectPath = getWorkspacePathOrWarn();
      if (!projectPath) return;

      try {
        const res  = await withGitProgress(
          "$(loading~spin) Reading Git session…",
          () => client.gitStatus(projectPath),
        ) as Record<string, unknown>;
        const snap = (res?.session_snapshot ?? {}) as Record<string, unknown>;

        if (snap.success === false) {
          flash(
            `$(error) Git status unavailable: ${String(snap.error ?? "not a git repo?")}`,
            6000,
          );
          return;
        }

        const level     = String(snap.level ?? "LOW").toUpperCase();
        const score     = Number(snap.score ?? 0);
        const critical  = Number(snap.total_critical ?? 0);
        const high      = Number(snap.total_high ?? 0);
        const totalBugs = Number(snap.total_bugs ?? 0);
        const mins      = Number(snap.minutes_since_commit ?? 0);
        const filesAtRisk  = (snap.files_at_risk    ?? []) as Array<Record<string, unknown>>;
        const unanalyzed   = (snap.files_unanalyzed ?? []) as string[];

        _smartGit?.setSession(level, score);

        const riskIcon =
          level === "CRITICAL" ? "$(error)"   :
          level === "HIGH"     ? "$(warning)" :
          level === "MEDIUM"   ? "$(info)"    : "$(check)";

        const sinceLabel =
          mins >= 60
            ? `${Math.floor(mins / 60)}h${String(mins % 60).padStart(2, "0")} since last commit`
            : `${mins} min since last commit`;

        interface StatusItem extends vscode.QuickPickItem {
          filePath?: string;
          action?:   "commit-msg";
        }
        const items: StatusItem[] = [];

        items.push({
          kind:  vscode.QuickPickItemKind.Separator,
          label: `${level} risk · score ${score}/100 · ${sinceLabel}`,
        });
        items.push({
          label:  `${riskIcon} ${totalBugs} accumulated bug${totalBugs !== 1 ? "s" : ""}`,
          detail: `${critical} critical · ${high} high   —   the longer you wait to commit, the higher the risk`,
        });

        if (filesAtRisk.length > 0) {
          items.push({
            kind:  vscode.QuickPickItemKind.Separator,
            label: `Files at risk (${filesAtRisk.length})`,
          });
          for (const f of filesAtRisk) {
            const fp      = String(f.path ?? "");
            const name    = fp.split(/[\\/]/).pop() ?? fp;
            const staged  = Boolean(f.staged);
            const sev     = String(f.max_severity ?? "LOW").toUpperCase();
            const c       = Number(f.critical ?? 0);
            const h       = Number(f.high ?? 0);
            const sevIcon =
              sev === "CRITICAL" ? "$(error)"   :
              sev === "HIGH"     ? "$(warning)" :
              sev === "MEDIUM"   ? "$(info)"    : "$(circle-small)";
            const bugStr  = c || h
              ? `${c ? `${c} critical` : ""}${c && h ? " · " : ""}${h ? `${h} high` : ""}`
              : "no bugs";
            items.push({
              label:       `${sevIcon} ${name}`,
              description: staged ? "staged" : "unstaged",
              detail:      `${bugStr}   ·   ${String(f.status ?? "")}`,
              filePath:    fp,
            });
          }
        }

        if (unanalyzed.length > 0) {
          items.push({
            kind:  vscode.QuickPickItemKind.Separator,
            label: `Not analyzed (${unanalyzed.length})`,
          });
          for (const u of unanalyzed) {
            const name = String(u).split(/[\\/]/).pop() ?? String(u);
            items.push({
              label:       `$(circle-outline) ${name}`,
              description: "no analysis yet",
              filePath:    String(u),
            });
          }
        }

        items.push({ kind: vscode.QuickPickItemKind.Separator, label: "" });
        items.push({ label: "$(git-commit) Generate commit message", action: "commit-msg" });

        const picked = await vscode.window.showQuickPick(
          items as vscode.QuickPickItem[],
          {
            title:       `Code Auditor — Git session · ${level} risk`,
            placeHolder: "Select a file to open it, or generate a commit message",
          },
        ) as StatusItem | undefined;

        if (picked?.action === "commit-msg") {
          await vscode.commands.executeCommand("codeAuditor.generateCommitMessage");
        } else if (picked?.filePath) {
          const doc = await vscode.workspace.openTextDocument(
            vscode.Uri.file(picked.filePath),
          );
          await vscode.window.showTextDocument(doc);
        }
      } catch (error: unknown) {
        flash(`$(error) Git status failed: ${getErrorMessage(error)}`, 6000);
      }
    }),
  );

  // ── generateCommitMessage ──────────────────────────────────────────────────
  context.subscriptions.push(
    vscode.commands.registerCommand("codeAuditor.generateCommitMessage", async () => {
      const projectPath = getWorkspacePathOrWarn();
      if (!projectPath) return;

      try {
        await vscode.window.withProgress(
          {
            location:    vscode.ProgressLocation.Window,
            title:       "$(loading~spin) Generating commit message…",
            cancellable: false,
          },
          async () => {
            const result = await client.generateCommitMessage(
              projectPath,
            ) as Record<string, unknown>;
            const msg = (
              result?.commit_message ??
              result?.message ??
              result?.summary ?? ""
            ) as string;
            if (!msg.trim()) {
              flash(
                "$(info) No commit message — make sure there are staged changes.",
                5000,
              );
              return;
            }
            const edited = await vscode.window.showInputBox({
              title:          "Code Auditor — AI Commit Message",
              value:          msg,
              placeHolder:    "Edit the commit message, then press Enter to copy",
              prompt:         "Press Enter to copy to clipboard  ·  Esc to cancel",
              ignoreFocusOut: true,
            });
            if (edited !== undefined) {
              await vscode.env.clipboard.writeText(edited);
              flash("$(check) Commit message copied to clipboard.");
            }
          },
        );
      } catch (error: unknown) {
        flash(`$(error) Commit message failed: ${getErrorMessage(error)}`, 6000);
      }
    }),
  );

  // ── gitConflicts ───────────────────────────────────────────────────────────
  context.subscriptions.push(
    vscode.commands.registerCommand("codeAuditor.gitConflicts", async () => {
      const projectPath = getWorkspacePathOrWarn();
      if (!projectPath) return;

      try {
        const res    = await withGitProgress(
          "$(loading~spin) Analyzing merge conflicts…",
          () => client.gitConflicts(projectPath),
        );
        const report = (res.conflict_report ?? {}) as Record<string, unknown>;

        if (report.success === false) {
          flash(
            `$(error) Conflict analysis unavailable: ${String(report.error ?? "unknown")}`,
            6000,
          );
          return;
        }

        const hasConflicts = Boolean(report.has_conflicts);
        const files        = (report.conflict_files ?? []) as string[];

        if (!hasConflicts || files.length === 0) {
          _smartGit?.setConflicts(0);
          flash("$(check) No merge conflicts — branch is cleanly mergeable.", 5000);
          return;
        }

        _smartGit?.setConflicts(files.length);

        interface ConflictItem extends vscode.QuickPickItem { filePath?: string; }
        const items: ConflictItem[] = [];

        items.push({
          kind:  vscode.QuickPickItemKind.Separator,
          label: `${files.length} file${files.length !== 1 ? "s" : ""} in conflict · safe dry-run (no file modified)`,
        });

        for (const f of files) {
          const fp   = String(f);
          const name = fp.split(/[\\/]/).pop() ?? fp;
          items.push({
            label:       `$(git-merge) ${name}`,
            description: fp,
            detail:      "Open to resolve manually — auto-resolution stays disabled in safe mode",
            filePath:    fp,
          });
        }

        const picked = await vscode.window.showQuickPick(
          items as vscode.QuickPickItem[],
          {
            title:       `Code Auditor — Merge conflicts · ${files.length} file${files.length !== 1 ? "s" : ""}`,
            placeHolder: "Select a conflicting file to open it",
          },
        ) as ConflictItem | undefined;

        if (picked?.filePath) {
          const abs = picked.filePath.match(/^[a-zA-Z]:[\\/]|^[\\/]/)
            ? picked.filePath
            : `${projectPath}/${picked.filePath}`;
          const doc = await vscode.workspace.openTextDocument(vscode.Uri.file(abs));
          await vscode.window.showTextDocument(doc);
        }
      } catch (error: unknown) {
        flash(`$(error) Conflict analysis failed: ${getErrorMessage(error)}`, 6000);
      }
    }),
  );

  // ── scanSecrets ────────────────────────────────────────────────────────────
  context.subscriptions.push(
    vscode.commands.registerCommand("codeAuditor.scanSecrets", async () => {
      const projectPath = getWorkspacePathOrWarn();
      if (!projectPath) return;

      try {
        const res      = await withGitProgress(
          "$(loading~spin) Scanning staged files for secrets…",
          () => client.scanSecrets(projectPath),
        );
        const report   = res.secret_scan_report as Record<string, unknown>;
        const findings = (report?.findings ?? []) as Array<Record<string, unknown>>;
        const scanned  = Number(report?.scanned_files ?? 0);

        if (findings.length === 0) {
          secretScanBar.hide();
          _smartGit?.setSecrets(0, scanned);
          flash(
            `$(check) No secrets in staged files · ${scanned} file${scanned !== 1 ? "s" : ""} scanned`,
            5000,
          );
          return;
        }

        const n = findings.length;
        _smartGit?.setSecrets(n, scanned);
        secretScanBar.text            = `$(shield) ${n} secret${n > 1 ? "s" : ""} in staged files`;
        secretScanBar.backgroundColor = new vscode.ThemeColor("statusBarItem.errorBackground");
        secretScanBar.tooltip         = new vscode.MarkdownString(
          `**⚠️ ${n} secret${n > 1 ? "s" : ""} detected in staged files**\n\nDo NOT commit — click to review.`,
        );
        secretScanBar.show();

        interface SecretItem extends vscode.QuickPickItem {
          filePath?: string;
          line?:     number;
        }
        const items: SecretItem[] = [];

        for (const f of findings) {
          const file   = String(f.file_path   ?? "");
          const line   = Number(f.line_number ?? 0);
          const type   = String(f.secret_type ?? "Secret");
          const masked = String(f.masked_text ?? "");
          const sev    = String(f.severity    ?? "HIGH");
          const icon   = sev === "CRITICAL" ? "$(error)" : "$(warning)";
          items.push({
            label:       `${icon} ${type}`,
            description: file ? `${file.split(/[\\/]/).pop()}:${line}` : "",
            detail:      masked || undefined,
            filePath:    file,
            line,
          });
        }

        items.push({ kind: vscode.QuickPickItemKind.Separator, label: "" });
        items.push({
          label:    "$(info) Resolve all secrets before committing",
          filePath: undefined,
        });

        const picked = await vscode.window.showQuickPick(
          items as vscode.QuickPickItem[],
          {
            title:       `Code Auditor — ${n} secret${n > 1 ? "s" : ""} in staged files`,
            placeHolder: "Select a finding to navigate to it",
          },
        ) as SecretItem | undefined;

        if (picked?.filePath) {
          const uri = vscode.Uri.file(picked.filePath);
          const doc = await vscode.workspace.openTextDocument(uri);
          await vscode.window.showTextDocument(doc, {
            selection: picked.line
              ? new vscode.Range(picked.line - 1, 0, picked.line - 1, 0)
              : undefined,
          });
        }
      } catch (error: unknown) {
        flash(`$(error) Secret scan failed: ${getErrorMessage(error)}`, 6000);
      }
    }),
  );

  // ── lintCommit ─────────────────────────────────────────────────────────────
  context.subscriptions.push(
    vscode.commands.registerCommand("codeAuditor.lintCommit", async () => {
      const projectPath = getWorkspacePathOrWarn();
      if (!projectPath) return;

      const inputMsg = await vscode.window.showInputBox({
        title:          "Code Auditor — Lint commit message",
        placeHolder:    "feat(scope): description   (empty = read .git/COMMIT_EDITMSG)",
        prompt:         "Validate against Conventional Commits",
        ignoreFocusOut: true,
      });
      if (inputMsg === undefined) return;

      try {
        const res        = await withGitProgress(
          "$(loading~spin) Linting commit message…",
          () => client.lintCommit(projectPath, inputMsg),
        );
        const report     = res.commit_lint_report as Record<string, unknown>;
        const isValid    = Boolean(report?.is_valid);
        const score      = Number(report?.score ?? 0);
        const violations = (report?.violations ?? []) as Array<Record<string, unknown>>;
        const suggested  = String(report?.suggested_message ?? "").trim();
        const original   = String(report?.original_message ?? inputMsg).trim();

        if (isValid && violations.length === 0) {
          _smartGit?.setLint(true, score, 0);
          flash(`$(check) Commit message valid · score ${score}/100`, 5000);
          return;
        }

        _smartGit?.setLint(isValid, score, violations.length);

        interface LintItem extends vscode.QuickPickItem {
          action?: "copy" | "dismiss";
        }
        const items: LintItem[] = [];

        items.push({
          kind:  vscode.QuickPickItemKind.Separator,
          label: isValid
            ? `Score ${score}/100 — warnings only`
            : `Score ${score}/100 — message rejected`,
        });

        for (const v of violations) {
          const sev  = String(v.severity ?? "warning");
          const icon = sev === "error" ? "$(error)" : "$(warning)";
          items.push({
            label:       `${icon} ${String(v.message ?? "")}`,
            description: String(v.rule ?? ""),
            detail:      v.suggestion
              ? `$(lightbulb) ${String(v.suggestion)}`
              : undefined,
          });
        }

        if (suggested && suggested !== original) {
          items.push({ kind: vscode.QuickPickItemKind.Separator, label: "" });
          items.push({
            label:       "$(copy) Copy suggested message",
            description: suggested.slice(0, 80),
            action:      "copy",
          });
        }

        const picked = await vscode.window.showQuickPick(
          items as vscode.QuickPickItem[],
          {
            title:       `Code Auditor — Commit lint · ${violations.length} issue${violations.length !== 1 ? "s" : ""}`,
            placeHolder: "Review violations",
          },
        ) as LintItem | undefined;

        if (picked?.action === "copy" && suggested) {
          await vscode.env.clipboard.writeText(suggested);
          flash("$(check) Suggested message copied to clipboard.", 4000);
        }
      } catch (error: unknown) {
        flash(`$(error) Commit lint failed: ${getErrorMessage(error)}`, 6000);
      }
    }),
  );

  // ── testImpact ─────────────────────────────────────────────────────────────
  context.subscriptions.push(
    vscode.commands.registerCommand("codeAuditor.testImpact", async () => {
      const projectPath = getWorkspacePathOrWarn();
      if (!projectPath) return;

      try {
        const res    = await withGitProgress(
          "$(loading~spin) Analyzing test impact…",
          () => client.testImpact(projectPath),
        );
        const report  = res.test_impact_report as Record<string, unknown>;
        const impacts = (report?.impacts ?? []) as Array<Record<string, unknown>>;
        const ratio   = Number(report?.coverage_ratio ?? 1);
        const hasGaps = Boolean(report?.has_gaps);

        if (impacts.length === 0) {
          flash("$(beaker) No staged changes detected — nothing to impact.", 5000);
          return;
        }

        const pct = Math.round(ratio * 100);
        _smartGit?.setImpact(pct, hasGaps);

        interface ImpactItem extends vscode.QuickPickItem {
          filePath?: string;
          action?:   "generate" | "open";
        }
        const items: ImpactItem[] = [];
        items.push({
          kind:  vscode.QuickPickItemKind.Separator,
          label: `${impacts.length} file${impacts.length !== 1 ? "s" : ""} changed · ${pct}% covered by tests`,
        });

        for (const impact of impacts) {
          const src     = String(impact.source_file ?? "");
          const srcName = src.split(/[\\/]/).pop() ?? src;
          const tests   = (impact.test_files    ?? []) as string[];
          const noTests = Boolean(impact.missing_tests);

          items.push({
            kind:  vscode.QuickPickItemKind.Separator,
            label: noTests ? `$(warning) ${srcName}` : `$(check) ${srcName}`,
          });

          if (noTests) {
            items.push({
              label:       "$(beaker) No test found — generate now",
              description: srcName,
              action:      "generate",
              filePath:    src,
            });
          } else {
            for (const tf of tests) {
              items.push({
                label:       `$(file-code) ${tf.split(/[\\/]/).pop() ?? tf}`,
                description: tf,
                action:      "open",
                filePath:    tf,
              });
            }
          }
        }

        const picked = await vscode.window.showQuickPick(
          items as vscode.QuickPickItem[],
          {
            title:       `Code Auditor — Test impact · ${hasGaps ? "coverage gaps found" : "all files covered"}`,
            placeHolder: "Select a file to open it, or generate missing tests",
          },
        ) as ImpactItem | undefined;

        if (picked?.action === "open" && picked.filePath) {
          const doc = await vscode.workspace.openTextDocument(
            vscode.Uri.file(picked.filePath),
          );
          await vscode.window.showTextDocument(doc);
        } else if (picked?.action === "generate") {
          await vscode.commands.executeCommand("codeAuditor.generateTests");
        }
      } catch (error: unknown) {
        flash(`$(error) Test impact failed: ${getErrorMessage(error)}`, 6000);
      }
    }),
  );

  // ── showGitRecommendation ──────────────────────────────────────────────────
  context.subscriptions.push(
    vscode.commands.registerCommand(
      "codeAuditor.showGitRecommendation",
      async () => {
        const rec = lastGitRecommendation;
        if (!rec) {
          flash(
            "$(info) No commit recommendation yet — edit and save a file under Watch.",
          );
          return;
        }

        const shouldCommit = Boolean(rec.should_commit ?? rec.shouldCommit);
        const risk         = String(rec.risk ?? "");
        const message      = String(rec.message ?? "");
        const reasons      = (
          (rec.blocking_reasons ?? rec.blockingReasons) as string[] | undefined
        ) ?? [];

        interface RecItem extends vscode.QuickPickItem { action?: string; }
        const items: RecItem[] = [];

        if (shouldCommit) {
          items.push({
            label:  "$(check) Ready to commit",
            detail: message || "Changes look stable.",
          });
          items.push({
            label:  "$(git-commit) Generate commit message",
            action: "commit-msg",
          });
        } else {
          items.push({
            kind:  vscode.QuickPickItemKind.Separator,
            label: `Blocking reasons${risk ? ` · risk: ${risk}` : ""}`,
          });
          if (reasons.length > 0) {
            for (const reason of reasons) {
              items.push({ label: `$(error) ${reason}` });
            }
          } else if (message) {
            items.push({ label: `$(warning) ${message}` });
          }
          items.push({ kind: vscode.QuickPickItemKind.Separator, label: "Actions" });
          items.push({
            label:  "$(shield) Review issues in this file",
            action: "browse",
          });
          items.push({
            label:  "$(git-commit) Generate commit message anyway",
            action: "commit-msg",
          });
        }

        const picked = await vscode.window.showQuickPick(
          items as vscode.QuickPickItem[],
          {
            title:       shouldCommit
              ? "Code Auditor — Commit readiness"
              : "Code Auditor — Commit blocked",
            placeHolder: shouldCommit
              ? "Your changes look ready"
              : "Resolve these before committing",
          },
        ) as RecItem | undefined;
        if (!picked?.action) return;

        if (picked.action === "commit-msg") {
          await vscode.commands.executeCommand("codeAuditor.generateCommitMessage");
        } else if (picked.action === "browse") {
          await vscode.commands.executeCommand("codeAuditor.browseFileIssues");
        }
      },
    ),
  );
}
