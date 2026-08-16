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

import { BackendClient, CommitReadinessReport } from "../backendClient";
import { SmartGitTreeProvider } from "../smartGitView";
import { GitStateVersionTracker } from "../watch/GitStateVersionTracker";
import { _smartGit, _notif, flash, getWorkspacePathOrWarn, getErrorMessage } from "./shared";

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
  gitTracker?:           GitStateVersionTracker,
): void {

  // État local : dernier git_recommendation reçu
  let lastGitRecommendation: Record<string, unknown> | undefined;

  // État local : dernier rapport commit-readiness (alimente Session + actions)
  let lastReadiness: CommitReadinessReport | undefined;

  // ── Output channel — erreurs techniques (jamais en popup) ──────────────────
  const gitOutput = vscode.window.createOutputChannel("Code Auditor — Smart Git");
  context.subscriptions.push(gitOutput);
  const logErr = (where: string, err: unknown): void => {
    gitOutput.appendLine(`[${new Date().toISOString()}] ${where}: ${getErrorMessage(err)}`);
  };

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
  // Reproduit la logique du hook Git : ne propose un message que si le commit
  // n'est pas bloqué (pas de secret ni de conflit). Sinon, redirige vers le
  // check concerné. C'est le même gating que pre-commit → prepare-commit-msg.
  context.subscriptions.push(
    vscode.commands.registerCommand("codeAuditor.generateCommitMessage", async () => {
      const projectPath = getWorkspacePathOrWarn();
      if (!projectPath) return;

      // Gate : un secret ou un conflit doit être résolu AVANT de générer.
      const secretsBlock   = lastReadiness?.checks?.secrets?.blocking;
      const conflictsBlock = lastReadiness?.checks?.conflicts?.blocking;
      if (secretsBlock || conflictsBlock) {
        const which = secretsBlock ? "secrets" : "merge conflicts";
        const cmd   = secretsBlock ? "codeAuditor.scanSecrets" : "codeAuditor.gitConflicts";
        const pick  = await vscode.window.showQuickPick(
          [
            { label: `$(error) Resolve ${which} first`, action: "resolve" },
            { label: "$(git-commit) Generate anyway", action: "force" },
          ],
          {
            title:       "Code Auditor — Commit blocked",
            placeHolder: `Cannot prepare a commit message while ${which} are staged`,
          },
        ) as { action?: string } | undefined;
        if (!pick) return;
        if (pick.action === "resolve") {
          await vscode.commands.executeCommand(cmd);
          return;
        }
        // action === "force" → on continue malgré tout.
      }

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
              placeHolder:    "Edit the message, then press Enter to set it in Source Control",
              prompt:         "Enter → set in Source Control  ·  Esc to cancel",
              ignoreFocusOut: true,
            });
            if (edited !== undefined && edited.trim()) {
              const injected = gitTracker?.setCommitMessage(edited.trim()) ?? false;
              if (injected) {
                flash("$(check) Message set in Source Control — review and commit.", 5000);
                await vscode.commands.executeCommand("workbench.view.scm");
              } else {
                await vscode.env.clipboard.writeText(edited.trim());
                flash("$(check) Commit message copied to clipboard.");
              }
            }
          },
        );
      } catch (error: unknown) {
        logErr("generateCommitMessage", error);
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
        _notif?.pushSecret(`${n} secret${n > 1 ? "s" : ""} in staged files`, n);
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

  // ── lintCommit — assistant interactif de message de commit ──────────────────
  // Flux : (1) génère un message conforme comme point de départ (≠ page blanche),
  // (2) le développeur l'édite, (3) on relint, (4) on présente le résultat avec
  // l'action "Use this message" qui INJECTE dans l'UI Git de VS Code.
  context.subscriptions.push(
    vscode.commands.registerCommand("codeAuditor.lintCommit", async () => {
      const projectPath = getWorkspacePathOrWarn();
      if (!projectPath) return;

      try {
        // 1. Point de départ : message généré par l'IA depuis le diff stagé.
        let draft = "";
        try {
          const gen = await withGitProgress(
            "$(loading~spin) Drafting a Conventional Commit message…",
            () => client.generateCommitMessage(projectPath),
          ) as Record<string, unknown>;
          draft = String(gen?.commit_message ?? gen?.message ?? gen?.summary ?? "").trim();
        } catch { /* pas de draft → on part du message courant */ }

        // 2. Boucle éditer → linter jusqu'à validation ou abandon.
        let current = draft;
        for (let round = 0; round < 5; round++) {
          const edited = await vscode.window.showInputBox({
            title:          "Code Auditor — Commit message",
            value:          current,
            placeHolder:    "feat(scope): describe the change in lowercase",
            prompt:         "Edit, then press Enter to validate against Conventional Commits",
            ignoreFocusOut: true,
          });
          if (edited === undefined) return;          // Esc → abandon
          current = edited.trim();

          const res        = await withGitProgress(
            "$(loading~spin) Validating message…",
            () => client.lintCommit(projectPath, current),
          );
          const report     = res.commit_lint_report as Record<string, unknown>;
          const isValid    = Boolean(report?.is_valid);
          const score      = Number(report?.score ?? 0);
          const violations = (report?.violations ?? []) as Array<Record<string, unknown>>;
          const suggested  = String(report?.suggested_message ?? "").trim();

          _smartGit?.setLint(isValid, score, violations.length);

          interface LintItem extends vscode.QuickPickItem {
            action?: "use" | "edit" | "fix";
          }
          const items: LintItem[] = [{
            kind:  vscode.QuickPickItemKind.Separator,
            label: isValid && violations.length === 0
              ? `$(pass) Valid · score ${score}/100`
              : `Score ${score}/100 · ${violations.length} issue${violations.length !== 1 ? "s" : ""}`,
          }];

          for (const v of violations) {
            const sev  = String(v.severity ?? "warning");
            const icon = sev === "error" ? "$(error)" : "$(warning)";
            items.push({
              label:       `${icon} ${String(v.message ?? "")}`,
              description: String(v.rule ?? ""),
              detail:      v.suggestion ? `$(lightbulb) ${String(v.suggestion)}` : undefined,
            });
          }

          items.push({ kind: vscode.QuickPickItemKind.Separator, label: "Actions" });
          items.push({
            label:       "$(check) Use this message",
            description: current.split("\n")[0].slice(0, 72),
            action:      "use",
          });
          if (suggested && suggested !== current) {
            items.push({
              label:       "$(sparkle) Apply suggested fix & use",
              description: suggested.split("\n")[0].slice(0, 72),
              action:      "fix",
            });
          }
          items.push({ label: "$(edit) Keep editing", action: "edit" });

          const picked = await vscode.window.showQuickPick(items as vscode.QuickPickItem[], {
            title:       isValid
              ? "Code Auditor — Commit message ready"
              : `Code Auditor — ${violations.length} issue${violations.length !== 1 ? "s" : ""} to review`,
            placeHolder: isValid ? "Looks good — use it, or keep editing" : "Fix the issues or use anyway",
          }) as LintItem | undefined;

          if (!picked) return;
          if (picked.action === "edit") { continue; }

          const finalMsg = picked.action === "fix" && suggested ? suggested : current;

          // 3. Injecter dans l'UI Git de VS Code (Source Control).
          const injected = gitTracker?.setCommitMessage(finalMsg) ?? false;
          if (injected) {
            flash("$(check) Message set in Source Control — review and commit.", 5000);
            await vscode.commands.executeCommand("workbench.view.scm");
          } else {
            await vscode.env.clipboard.writeText(finalMsg);
            flash("$(check) Message copied to clipboard.", 4000);
          }
          return;
        }
      } catch (error: unknown) {
        logErr("lintCommit", error);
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

  // ── scanAllGitChecks — agrégat readiness en un seul appel ───────────────────
  // Cœur du cockpit : exécute les 5 checks côté backend (/git/commit-readiness),
  // applique le rapport au TreeView, et rafraîchit le contexte de fraîcheur.
  let scanInFlight = false;

  const runScanAll = async (silent: boolean): Promise<void> => {
    const projectPath = silent
      ? (vscode.workspace.workspaceFolders?.[0]?.uri.fsPath ?? "")
      : (getWorkspacePathOrWarn() ?? "");
    if (!projectPath) return;
    if (scanInFlight) return;             // anti-réentrance
    scanInFlight = true;

    smartGitProvider?.markAllRunning();

    try {
      const run = async (): Promise<void> => {
        const res = await client.commitReadiness(projectPath);
        const report = res.readiness_report as unknown as CommitReadinessReport | undefined;

        if (!report || report.success === false) {
          const reason = report?.error ?? "unknown error";
          if (reason === "not a git repository") {
            smartGitProvider?.setGitAvailable(false);
          } else {
            logErr("scanAllGitChecks", reason);
            if (!silent) flash(`$(error) Smart Git scan failed: ${reason}`, 6000);
          }
          return;
        }

        lastReadiness = report;
        smartGitProvider?.setGitAvailable(true);
        smartGitProvider?.applyReadinessReport(report);
        smartGitProvider?.setChangedFiles(
          (report.staged_files ?? []).map((f) => ({
            path:   f.path.match(/^[a-zA-Z]:[\\/]|^[\\/]/) ? f.path : `${projectPath}/${f.path}`,
            risk:   /\btest|spec\b/i.test(f.path) ? "test" : "none",
            staged: true,
            status: f.status,
          })),
        );
        gitTracker?.markScanned();

        // Notification actionnable uniquement si bloqué (jamais de spam).
        if (!silent && report.verdict === "BLOCKED") {
          flash(`$(error) Commit blocked — ${report.blockers.length} check${report.blockers.length !== 1 ? "s" : ""} failed`, 6000);
        } else if (!silent && report.verdict === "READY") {
          flash("$(check) All commit checks passed — ready to commit", 5000);
        }
      };

      if (silent) {
        await run();
      } else {
        await withGitProgress("$(loading~spin) Scanning staged changes…", run);
      }
    } catch (error: unknown) {
      logErr("scanAllGitChecks", error);
      smartGitProvider?.setBackendDown(true);
      if (!silent) flash(`$(error) Smart Git scan failed: ${getErrorMessage(error)}`, 6000);
    } finally {
      scanInFlight = false;
    }
  };

  context.subscriptions.push(
    vscode.commands.registerCommand("codeAuditor.scanAllGitChecks", () => runScanAll(false)),
  );

  // ── runImpactedTests — EXÉCUTE réellement les tests des fichiers stagés ──────
  // (≠ testImpact qui ne fait qu'analyser). Si aucun test n'existe → propose de
  // générer puis lance. Sinon lance chaque test et affiche pass/fail.
  context.subscriptions.push(
    vscode.commands.registerCommand("codeAuditor.runImpactedTests", async () => {
      const projectPath = getWorkspacePathOrWarn();
      if (!projectPath) return;

      try {
        // 1. Identifier les tests impactés (réutilise l'analyse).
        const res     = await withGitProgress(
          "$(loading~spin) Finding impacted tests…",
          () => client.testImpact(projectPath),
        );
        const report  = res.test_impact_report as Record<string, unknown>;
        const impacts = (report?.impacts ?? []) as Array<Record<string, unknown>>;

        if (impacts.length === 0) {
          flash("$(beaker) No staged source changes — nothing to test.", 5000);
          return;
        }

        // 2. Collecter les tests existants + les fichiers sans test.
        const testFiles: string[] = [];
        const uncovered: string[] = [];
        for (const impact of impacts) {
          const tests = (impact.test_files ?? []) as string[];
          if (tests.length > 0) testFiles.push(...tests);
          else uncovered.push(String(impact.source_file ?? ""));
        }

        // 3. Aucun test existant → proposer de générer puis lancer.
        if (testFiles.length === 0) {
          const choice = await vscode.window.showQuickPick(
            [
              { label: "$(beaker) Generate tests, then run", action: "gen" },
              { label: "$(x) Cancel", action: "cancel" },
            ],
            {
              title:       "Code Auditor — No tests found for staged files",
              placeHolder: `${uncovered.length} file${uncovered.length !== 1 ? "s" : ""} without tests — generate them?`,
            },
          ) as { action?: string } | undefined;
          if (choice?.action !== "gen") return;
          await vscode.commands.executeCommand("codeAuditor.generateTests");
          return;
        }

        // 4. Lancer chaque test impacté et collecter les résultats.
        const unique = [...new Set(testFiles)];
        const results: Array<{ file: string; ok: boolean; err: string }> = [];
        await withGitProgress(
          `$(loading~spin) Running ${unique.length} impacted test${unique.length !== 1 ? "s" : ""}…`,
          async () => {
            for (const tf of unique) {
              const abs = tf.match(/^[a-zA-Z]:[\\/]|^[\\/]/) ? tf : `${projectPath}/${tf}`;
              const lang = tf.endsWith(".py") ? "python"
                : tf.match(/\.(ts|tsx|js|jsx)$/) ? "javascript"
                : tf.endsWith(".java") ? "java" : "python";
              try {
                const r = await client.runTests(abs, projectPath, lang);
                results.push({ file: tf, ok: r.run_success, err: r.run_error_summary ?? "" });
              } catch (e) {
                results.push({ file: tf, ok: false, err: getErrorMessage(e) });
              }
            }
          },
        );

        // 5. Présenter les résultats (pass/fail) + navigation.
        const passed = results.filter((r) => r.ok).length;
        const failed = results.length - passed;

        // Mettre à jour le check Test impact : pas de gaps si tout passe.
        _smartGit?.setImpact(Math.round((passed / results.length) * 100), failed > 0);

        interface ResItem extends vscode.QuickPickItem { filePath?: string; }
        const items: ResItem[] = [{
          kind:  vscode.QuickPickItemKind.Separator,
          label: `${passed} passed · ${failed} failed`,
        }];
        for (const r of results) {
          const abs = r.file.match(/^[a-zA-Z]:[\\/]|^[\\/]/) ? r.file : `${projectPath}/${r.file}`;
          items.push({
            label:       `${r.ok ? "$(pass)" : "$(error)"} ${r.file.split(/[\\/]/).pop()}`,
            description: r.ok ? "passed" : "failed",
            detail:      r.ok ? undefined : (r.err.slice(0, 160) || "test failed"),
            filePath:    abs,
          });
        }

        if (failed === 0) flash(`$(check) All ${passed} impacted test${passed !== 1 ? "s" : ""} passed`, 5000);
        else flash(`$(error) ${failed} impacted test${failed !== 1 ? "s" : ""} failed`, 6000);

        const picked = await vscode.window.showQuickPick(items as vscode.QuickPickItem[], {
          title:       `Code Auditor — Impacted tests · ${passed}/${results.length} passed`,
          placeHolder: "Select a test to open it",
        }) as ResItem | undefined;
        if (picked?.filePath) {
          const doc = await vscode.workspace.openTextDocument(vscode.Uri.file(picked.filePath));
          await vscode.window.showTextDocument(doc);
        }
      } catch (error: unknown) {
        logErr("runImpactedTests", error);
        flash(`$(error) Run impacted tests failed: ${getErrorMessage(error)}`, 6000);
      }
    }),
  );

  // ── gitSessionDetail — détail riche des fichiers stagés (clic ligne Session) ─
  context.subscriptions.push(
    vscode.commands.registerCommand("codeAuditor.gitSessionDetail", async () => {
      const projectPath = getWorkspacePathOrWarn();
      if (!projectPath) return;

      // Source de vérité : le dernier commit-readiness (toujours disponible).
      let report = lastReadiness;
      if (!report) {
        const res = await withGitProgress(
          "$(loading~spin) Reading staged changes…",
          () => client.commitReadiness(projectPath),
        );
        report = res.readiness_report as unknown as CommitReadinessReport | undefined;
      }

      const staged = report?.staged_files ?? [];
      if (staged.length === 0) {
        flash("$(info) Nothing staged — stage files to see the session detail.", 5000);
        return;
      }

      const statusLabel = (s: string): string =>
        s === "M" ? "Modified" : s === "A" ? "Added" :
        s === "D" ? "Deleted"  : s === "R" ? "Renamed" : s || "Changed";

      interface FileItem extends vscode.QuickPickItem { filePath?: string; }
      const items: FileItem[] = [{
        kind:  vscode.QuickPickItemKind.Separator,
        label: `${staged.length} staged · +${report?.lines_added ?? 0} / -${report?.lines_removed ?? 0} · ${report?.branch ?? ""}`,
      }];
      for (const f of staged) {
        const abs  = f.path.match(/^[a-zA-Z]:[\\/]|^[\\/]/) ? f.path : `${projectPath}/${f.path}`;
        const name = f.path.split(/[\\/]/).pop() ?? f.path;
        const icon = f.status === "D" ? "$(diff-removed)"
          : f.status === "A" ? "$(diff-added)" : "$(diff-modified)";
        items.push({
          label:       `${icon} ${name}`,
          description: statusLabel(f.status),
          detail:      f.path,
          filePath:    f.status === "D" ? undefined : abs,
        });
      }

      const picked = await vscode.window.showQuickPick(items as vscode.QuickPickItem[], {
        title:       `Code Auditor — Session · ${report?.verdict ?? ""}`,
        placeHolder: "Select a staged file to open it",
      }) as FileItem | undefined;
      if (picked?.filePath) {
        const doc = await vscode.workspace.openTextDocument(vscode.Uri.file(picked.filePath));
        await vscode.window.showTextDocument(doc);
      }
    }),
  );

  // ── Git Hook management ────────────────────────────────────────────────────

  const checkHookStatus = async (): Promise<void> => {
    const projectPath = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
    if (!projectPath || !smartGitProvider) return;
    try {
      const res = await client.gitHookStatus(projectPath);
      smartGitProvider.setHookInstalled(res.installed);
    } catch {
      // silent — hook status is best-effort
    }
  };

  context.subscriptions.push(
    vscode.commands.registerCommand("codeAuditor.installGitHook", async () => {
      const projectPath = getWorkspacePathOrWarn();
      if (!projectPath) return;
      try {
        await withGitProgress(
          "$(loading~spin) Installing git hooks…",
          () => client.installGitHook(projectPath),
        );
        smartGitProvider?.setHookInstalled(true);
        flash("$(shield) Git hooks installed — commits are now protected (Strict ON)", 6000);
      } catch (error: unknown) {
        flash(`$(error) Hook install failed: ${getErrorMessage(error)}`, 6000);
      }
    }),
  );

  context.subscriptions.push(
    vscode.commands.registerCommand("codeAuditor.uninstallGitHook", async () => {
      const projectPath = getWorkspacePathOrWarn();
      if (!projectPath) return;
      const confirm = await vscode.window.showWarningMessage(
        "Uninstall Code Auditor git hooks? Commits will no longer be checked.",
        { modal: true },
        "Uninstall",
      );
      if (confirm !== "Uninstall") return;
      try {
        await withGitProgress(
          "$(loading~spin) Uninstalling git hooks…",
          () => client.uninstallGitHook(projectPath),
        );
        smartGitProvider?.setHookInstalled(false);
        flash("$(info) Git hooks uninstalled", 4000);
      } catch (error: unknown) {
        flash(`$(error) Hook uninstall failed: ${getErrorMessage(error)}`, 6000);
      }
    }),
  );

  // ── Hook block signal watcher ──────────────────────────────────────────────
  {
    const wf = vscode.workspace.workspaceFolders?.[0];
    if (wf) {
      const blockWatcher = vscode.workspace.createFileSystemWatcher(
        new vscode.RelativePattern(wf, ".git/codeaudit_block.json"),
      );
      const onBlockSignal = async (): Promise<void> => {
        const blockUri = vscode.Uri.joinPath(wf.uri, ".git", "codeaudit_block.json");
        try {
          const raw  = await vscode.workspace.fs.readFile(blockUri);
          const data = JSON.parse(Buffer.from(raw).toString("utf-8")) as {
            reason: string; score: number; critical: number; timestamp: string;
          };
          smartGitProvider?.setHookBlock(data);
          const isSecret = data.reason.includes("secret");
          flash(
            isSecret
              ? `$(shield) COMMIT BLOQUÉ — secret détecté dans les fichiers stagés`
              : `$(error) COMMIT BLOQUÉ — score ${data.score} ≥ 35 · ${data.critical} CRITICAL · corrigez avant de committer`,
            9000,
          );
        } catch { /* lecture échouée — ignore */ }
      };
      blockWatcher.onDidCreate(onBlockSignal);
      blockWatcher.onDidChange(onBlockSignal);
      blockWatcher.onDidDelete(() => smartGitProvider?.clearHookBlock());
      context.subscriptions.push(blockWatcher);
    }
  }

  // ── Auto-scan debounced sur changement d'état Git (stage/unstage/commit) ────
  if (gitTracker) {
    let debounce: ReturnType<typeof setTimeout> | undefined;

    const scheduleAutoScan = (): void => {
      // Un changement d'état périme immédiatement le résultat affiché…
      smartGitProvider?.setStale(gitTracker.isStale());
      smartGitProvider?.setRepoContext({
        repoName:    gitTracker.repoName,
        branch:      gitTracker.currentBranch,
        stagedCount: gitTracker.stagedCount,
      });
      // …puis on relance un scan après inactivité (700 ms).
      if (debounce) clearTimeout(debounce);
      debounce = setTimeout(() => {
        // Ne scanne que s'il y a des fichiers stagés (évite le bruit).
        if (gitTracker.stagedCount > 0) void runScanAll(true);
      }, 700);
    };

    context.subscriptions.push(
      gitTracker.onDidChangeGitState(scheduleAutoScan),
      gitTracker.onGitAvailable((ok) => smartGitProvider?.setGitAvailable(ok)),
      { dispose: () => { if (debounce) clearTimeout(debounce); } },
    );

    // Scan initial si déjà des fichiers stagés à l'ouverture.
    if (gitTracker.available) {
      smartGitProvider?.setRepoContext({
        repoName:    gitTracker.repoName,
        branch:      gitTracker.currentBranch,
        stagedCount: gitTracker.stagedCount,
      });
      if (gitTracker.stagedCount > 0) {
        setTimeout(() => void runScanAll(true), 1500);
      }
    } else {
      smartGitProvider?.setGitAvailable(false);
    }

    // Hook status check — best-effort, non-blocking.
    setTimeout(() => void checkHookStatus(), 2000);
  }
}
