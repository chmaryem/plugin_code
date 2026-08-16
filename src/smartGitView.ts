/**
 * smartGitView.ts — Cockpit "Code Auditor Smart Git" (TreeView enrichi).
 *
 * D'un panneau passif (7 lignes "not run") vers un assistant de préparation de
 * commit moderne, action-first, comparable à GitLens / Snyk / pre-commit :
 *
 *   SMART GIT
 *     tst_project · main
 *     3 staged · +12 / -4 · scanned 1 min ago
 *     ───────────────────────────────────────
 *     ⚠ Results stale — re-scan required        (si le diff a changé)
 *     ───────────────────────────────────────
 *     ◐ Commit readiness        72/100 · Warning
 *     → Run impacted tests before commit        (Recommended action, cliquable)
 *     ───────────────────────────────────────
 *     CHECKS
 *       ✓ Secrets               0 in staged · 3 scanned
 *       ✓ Conflicts             no conflict risk
 *       ! Commit lint           score 42/100 · 1 suggestion
 *       ! Test impact           60% covered · 1 gap
 *       ✓ Session               3 staged · +12 / -4
 *     ───────────────────────────────────────
 *     CHANGED FILES (3)
 *       ● utils.py              High · staged
 *       ○ logic.py              Medium · staged
 *       ✓ test_logic.py         test · staged
 *
 * Principes de design :
 *   • Zéro popup — chaque ligne lance un QuickPick / une action inline.
 *   • Hiérarchie à 2 niveaux (sections + lignes), ordre fixe (un cockpit).
 *   • Score global agrégé venant du backend (/git/commit-readiness).
 *   • Staleness explicite : un résultat périmé est signalé et re-scannable.
 *   • Badge titre = nombre de blockers (secrets + conflits + readiness BLOCKED).
 *   • Codicons + ThemeColor uniquement (pas d'emoji), sévérité-colorés.
 *
 * Compatibilité : les méthodes setSession/setSecrets/setConflicts/setLint/
 * setImpact/setReadiness restent disponibles (appelées depuis gitCommands.ts et
 * watchEventHandler.ts) et alimentent désormais ce modèle enrichi.
 */

import * as vscode from "vscode";

// ─── Modèle d'état ────────────────────────────────────────────────────────────

export type CheckState = "idle" | "ok" | "warn" | "error" | "running" | "skipped";

export type ReadinessVerdict = "READY" | "WARN" | "BLOCKED" | "UNKNOWN";

interface SmartGitCheck {
  readonly id:       string;
  readonly label:    string;
  readonly command:  string;
  readonly idleIcon: string;
  readonly tooltip:  string;
  state:        CheckState;
  description:  string;
  blocking:     boolean;
}

/** Un fichier modifié/stagé affiché dans la section "Changed files". */
interface ChangedFileRow {
  path:    string;
  risk:    "high" | "medium" | "low" | "test" | "none";
  staged:  boolean;
  status:  string;
}

/** Contexte du dépôt affiché dans le header. */
interface RepoContext {
  available:    boolean;   // un dépôt Git est disponible
  repoName:     string;
  branch:       string;
  stagedCount:  number;
  linesAdded:   number;
  linesRemoved: number;
  lastScan:     number;    // Date.now() du dernier scan (0 = jamais)
  stale:        boolean;   // résultats périmés (diff changé depuis le scan)
  backendDown:  boolean;   // le backend est injoignable
}

/** Verdict agrégé de readiness affiché en proéminence. */
interface ReadinessSummary {
  score:       number;
  verdict:     ReadinessVerdict;
  blockerCount: number;
  warningCount: number;
  nextAction:  string;     // "Recommended action" textuelle
  nextCommand: string;     // commande déclenchée au clic
}

const CHECK_ORDER = ["secrets", "conflicts", "lint", "impact", "session"] as const;

function initialChecks(): Map<string, SmartGitCheck> {
  const defs: SmartGitCheck[] = [
    {
      id: "secrets", label: "Secrets", command: "codeAuditor.scanSecrets",
      idleIcon: "shield", tooltip: "Scan staged files for credentials before they are committed",
      state: "idle", description: "not scanned", blocking: false,
    },
    {
      id: "conflicts", label: "Conflicts", command: "codeAuditor.gitConflicts",
      idleIcon: "git-merge", tooltip: "Dry-run merge-conflict detection (safe — never writes files)",
      state: "idle", description: "not checked", blocking: false,
    },
    {
      id: "lint", label: "Commit lint", command: "codeAuditor.lintCommit",
      idleIcon: "checklist", tooltip: "Validate a commit message against Conventional Commits",
      state: "idle", description: "not run", blocking: false,
    },
    {
      id: "impact", label: "Test impact", command: "codeAuditor.testImpact",
      idleIcon: "beaker", tooltip: "Find test files impacted by staged changes and coverage gaps",
      state: "idle", description: "not run", blocking: false,
    },
    {
      id: "session", label: "Session", command: "codeAuditor.gitSessionDetail",
      idleIcon: "history", tooltip: "Staged files, diff and accumulated risk for this session",
      state: "idle", description: "not checked", blocking: false,
    },
  ];
  return new Map(defs.map((d) => [d.id, d]));
}

// ─── Helpers d'affichage ──────────────────────────────────────────────────────

function checkIcon(check: SmartGitCheck): vscode.ThemeIcon {
  if (check.state === "running") return new vscode.ThemeIcon("loading~spin");

  const colorId =
    check.state === "error" ? "errorForeground" :
    check.state === "warn"  ? "editorWarning.foreground" :
    check.state === "ok"    ? "testing.iconPassed" : undefined;

  const name =
    check.state === "error"   ? "error" :
    check.state === "warn"    ? "warning" :
    check.state === "ok"      ? "pass" :
    check.state === "skipped" ? "circle-slash" : check.idleIcon;

  return colorId
    ? new vscode.ThemeIcon(name, new vscode.ThemeColor(colorId))
    : new vscode.ThemeIcon(name);
}

function relativeTime(ts: number): string {
  if (!ts) return "never";
  const secs = Math.floor((Date.now() - ts) / 1000);
  if (secs < 5)   return "just now";
  if (secs < 60)  return `${secs}s ago`;
  const mins = Math.floor(secs / 60);
  if (mins < 60)  return `${mins} min ago`;
  const hrs = Math.floor(mins / 60);
  return `${hrs}h ago`;
}

function verdictMeta(v: ReadinessVerdict): { icon: string; color?: string; label: string } {
  switch (v) {
    case "READY":   return { icon: "pass",                color: "testing.iconPassed",      label: "Ready" };
    case "WARN":    return { icon: "circle-large-filled", color: "editorWarning.foreground", label: "Warning" };
    case "BLOCKED": return { icon: "error",               color: "errorForeground",          label: "Blocked" };
    default:        return { icon: "circle-large-outline",                                    label: "Not scanned" };
  }
}

// ─── Noeuds de l'arbre ────────────────────────────────────────────────────────

type NodeKind =
  | "header" | "context" | "stale" | "readiness" | "action"
  | "section" | "check" | "file" | "empty";

class SmartGitNode extends vscode.TreeItem {
  constructor(
    public readonly kind: NodeKind,
    label: string,
    collapsible: vscode.TreeItemCollapsibleState = vscode.TreeItemCollapsibleState.None,
  ) {
    super(label, collapsible);
  }
}

// ─── Provider ─────────────────────────────────────────────────────────────────

export class SmartGitTreeProvider implements vscode.TreeDataProvider<SmartGitNode> {
  private readonly _onDidChangeTreeData = new vscode.EventEmitter<SmartGitNode | undefined>();
  readonly onDidChangeTreeData = this._onDidChangeTreeData.event;

  private readonly checks = initialChecks();

  private repo: RepoContext = {
    available: true, repoName: "", branch: "", stagedCount: 0,
    linesAdded: 0, linesRemoved: 0, lastScan: 0, stale: false, backendDown: false,
  };

  private readiness: ReadinessSummary = {
    score: 0, verdict: "UNKNOWN", blockerCount: 0, warningCount: 0,
    nextAction: "", nextCommand: "",
  };

  private changedFiles: ChangedFileRow[] = [];

  private hookInstalled: boolean | undefined = undefined;
  private hookBlock: { reason: string; score: number; critical: number; timestamp: string } | undefined = undefined;

  // ── Lecture de l'arbre ──────────────────────────────────────────────────────

  getTreeItem(element: SmartGitNode): vscode.TreeItem {
    return element;
  }

  getChildren(element?: SmartGitNode): SmartGitNode[] {
    if (element) {
      if (element.kind === "section" && element.id === "checks") {
        return CHECK_ORDER.map((id) => this.checkNode(this.checks.get(id)!));
      }
      if (element.kind === "section" && element.id === "files") {
        return this.changedFiles.length
          ? this.changedFiles.map((f) => this.fileNode(f))
          : [this.emptyNode("No changed files")];
      }
      return [];
    }
    return this.rootNodes();
  }

  private rootNodes(): SmartGitNode[] {
    const nodes: SmartGitNode[] = [];

    // ── État dégradé : pas de dépôt Git ─────────────────────────────────────
    if (!this.repo.available) {
      const n = new SmartGitNode("empty", "No Git repository in this workspace");
      n.iconPath = new vscode.ThemeIcon("source-control",
        new vscode.ThemeColor("descriptionForeground"));
      n.tooltip = "Open a folder that is a Git repository to use Smart Git.";
      return [n];
    }

    // ── État dégradé : backend injoignable ──────────────────────────────────
    if (this.repo.backendDown) {
      const n = new SmartGitNode("empty", "Backend unavailable — retry");
      n.iconPath = new vscode.ThemeIcon("debug-disconnect",
        new vscode.ThemeColor("errorForeground"));
      n.tooltip = "Smart Git analysis could not start. Click to retry.";
      n.command = { command: "codeAuditor.scanAllGitChecks", title: "Retry" };
      return [n];
    }

    // ── Header : repo · branch ───────────────────────────────────────────────
    const header = new SmartGitNode("header",
      this.repo.repoName || "workspace");
    header.description = this.repo.branch ? `· ${this.repo.branch}` : "";
    header.iconPath = new vscode.ThemeIcon("git-branch");
    header.contextValue = "smartGitHeader";
    nodes.push(header);

    // ── Contexte : staged · diff · last scan ─────────────────────────────────
    const ctx = new SmartGitNode("context",
      `${this.repo.stagedCount} staged · +${this.repo.linesAdded} / -${this.repo.linesRemoved}`);
    ctx.description = `scanned ${relativeTime(this.repo.lastScan)}`;
    ctx.iconPath = new vscode.ThemeIcon("diff");
    nodes.push(ctx);

    // ── Staleness (conditionnel) ─────────────────────────────────────────────
    if (this.repo.stale) {
      const stale = new SmartGitNode("stale", "Results stale — re-scan required");
      stale.iconPath = new vscode.ThemeIcon("warning",
        new vscode.ThemeColor("editorWarning.foreground"));
      stale.description = "diff changed";
      stale.tooltip = "The staged changes moved since the last scan. Click to re-scan.";
      stale.command = { command: "codeAuditor.scanAllGitChecks", title: "Re-scan" };
      nodes.push(stale);
    }

    // ── Commit readiness (proéminent) ────────────────────────────────────────
    const vm = verdictMeta(this.readiness.verdict);
    const ready = new SmartGitNode("readiness", "Commit readiness");
    ready.description =
      this.readiness.verdict === "UNKNOWN"
        ? "click Scan all checks"
        : `${this.readiness.score}/100 · ${vm.label}`;
    ready.iconPath = vm.color
      ? new vscode.ThemeIcon(vm.icon, new vscode.ThemeColor(vm.color))
      : new vscode.ThemeIcon(vm.icon);
    ready.contextValue = "smartGitReadiness";
    ready.command = { command: "codeAuditor.scanAllGitChecks", title: "Scan all checks" };
    {
      const md = new vscode.MarkdownString("", true);
      md.appendMarkdown(`**Commit readiness** — ${vm.label}\n\n`);
      if (this.readiness.verdict !== "UNKNOWN") {
        md.appendMarkdown(`Score **${this.readiness.score}/100**\n\n`);
        md.appendMarkdown(`${this.readiness.blockerCount} blocker(s) · ${this.readiness.warningCount} warning(s)\n\n`);
      }
      md.appendMarkdown(`Click to scan all checks.`);
      ready.tooltip = md;
    }
    nodes.push(ready);

    // ── Recommended action (cliquable) ───────────────────────────────────────
    if (this.readiness.nextAction) {
      const action = new SmartGitNode("action", this.readiness.nextAction);
      action.iconPath = new vscode.ThemeIcon("arrow-right",
        new vscode.ThemeColor(
          this.readiness.verdict === "BLOCKED"
            ? "errorForeground" : "editorWarning.foreground"));
      action.tooltip = "Recommended next action — click to perform it.";
      if (this.readiness.nextCommand) {
        action.command = {
          command: this.readiness.nextCommand,
          title: this.readiness.nextAction,
        };
      }
      nodes.push(action);
    }

    // ── Section CHECKS ───────────────────────────────────────────────────────
    const checksSection = new SmartGitNode(
      "section", "CHECKS", vscode.TreeItemCollapsibleState.Expanded);
    checksSection.id = "checks";
    checksSection.contextValue = "smartGitSection";
    nodes.push(checksSection);

    // ── Section CHANGED FILES (si présents) ──────────────────────────────────
    if (this.changedFiles.length > 0) {
      const filesSection = new SmartGitNode(
        "section",
        `CHANGED FILES (${this.changedFiles.length})`,
        vscode.TreeItemCollapsibleState.Expanded);
      filesSection.id = "files";
      filesSection.contextValue = "smartGitSection";
      nodes.push(filesSection);
    }

    return nodes;
  }

  private checkNode(check: SmartGitCheck): SmartGitNode {
    const n = new SmartGitNode("check", check.label);
    n.description = check.description;
    n.iconPath = checkIcon(check);
    n.contextValue = "smartGitCheck";

    const md = new vscode.MarkdownString("", true);
    md.appendMarkdown(`**${check.label}** — ${check.description}\n\n${check.tooltip}`);
    n.tooltip = md;

    n.command = { command: check.command, title: `Run ${check.label}`, arguments: [] };
    return n;
  }

  private fileNode(f: ChangedFileRow): SmartGitNode {
    const name = f.path.split(/[\\/]/).pop() ?? f.path;
    const n = new SmartGitNode("file", name);

    const riskLabel =
      f.risk === "high"   ? "High"   :
      f.risk === "medium" ? "Medium" :
      f.risk === "low"    ? "Low"    :
      f.risk === "test"   ? "test"   : "";
    n.description = [riskLabel, f.staged ? "staged" : "unstaged"]
      .filter(Boolean).join(" · ");

    const icon =
      f.risk === "high"   ? new vscode.ThemeIcon("circle-filled", new vscode.ThemeColor("errorForeground")) :
      f.risk === "medium" ? new vscode.ThemeIcon("circle-filled", new vscode.ThemeColor("editorWarning.foreground")) :
      f.risk === "test"   ? new vscode.ThemeIcon("beaker", new vscode.ThemeColor("testing.iconPassed")) :
                            new vscode.ThemeIcon("circle-outline");
    n.iconPath = icon;
    n.tooltip = f.path;
    n.resourceUri = vscode.Uri.file(f.path);
    n.command = {
      command: "vscode.open",
      title: "Open file",
      arguments: [vscode.Uri.file(f.path)],
    };
    return n;
  }

  private emptyNode(label: string): SmartGitNode {
    const n = new SmartGitNode("empty", label);
    n.iconPath = new vscode.ThemeIcon("circle-slash",
      new vscode.ThemeColor("descriptionForeground"));
    return n;
  }

  // ── Badge ────────────────────────────────────────────────────────────────────

  /** Nombre de blockers — alimente le badge du titre du panneau. */
  get blockerCount(): number {
    let n = 0;
    for (const c of this.checks.values()) if (c.blocking) n++;
    if (this.readiness.verdict === "BLOCKED") {
      // Eviter de double-compter : un blocker secrets/conflits est déjà dans les checks.
      n = Math.max(n, this.readiness.blockerCount);
    }
    return n;
  }

  // ── Mutations internes ────────────────────────────────────────────────────────

  private refresh(): void {
    this._onDidChangeTreeData.fire(undefined);
  }

  private setCheck(id: string, patch: Partial<SmartGitCheck>): void {
    const c = this.checks.get(id);
    if (!c) return;
    Object.assign(c, patch);
    this.refresh();
  }

  // ── API publique : contexte ───────────────────────────────────────────────────

  /** Met à jour le header (repo, branche, staged, diff). */
  setRepoContext(p: Partial<RepoContext>): void {
    Object.assign(this.repo, p);
    this.refresh();
  }

  setGitAvailable(available: boolean): void {
    this.repo.available = available;
    this.refresh();
  }

  setBackendDown(down: boolean): void {
    this.repo.backendDown = down;
    this.refresh();
  }

  setStale(stale: boolean): void {
    if (this.repo.stale === stale) return;
    this.repo.stale = stale;
    this.refresh();
  }

  markScanned(): void {
    this.repo.lastScan = Date.now();
    this.repo.stale = false;
    this.repo.backendDown = false;
    this.refresh();
  }

  setChangedFiles(files: ChangedFileRow[]): void {
    this.changedFiles = files;
    this.refresh();
  }

  markRunning(id: string): void {
    this.setCheck(id, { state: "running" });
  }

  /** Tous les checks passent à "running" (début d'un scan global). */
  markAllRunning(): void {
    for (const id of CHECK_ORDER) {
      const c = this.checks.get(id);
      if (c) c.state = "running";
    }
    this.refresh();
  }

  // ── API publique : résultats par check (rétro-compatible) ─────────────────────

  setSession(level: string, score: number): void {
    const lv = level.toUpperCase();
    const state: CheckState = lv === "CRITICAL" || lv === "HIGH" ? "warn" : "ok";
    this.setCheck("session", { state, description: `${lv} risk · score ${score}` });
  }

  setSecrets(count: number, scanned: number): void {
    if (count > 0) {
      this.setCheck("secrets", {
        state: "error", blocking: true,
        description: `${count} in staged — do not commit`,
      });
    } else {
      this.setCheck("secrets", {
        state: "ok", blocking: false,
        description: `0 in staged · ${scanned} scanned`,
      });
    }
  }

  setConflicts(count: number): void {
    if (count > 0) {
      this.setCheck("conflicts", {
        state: "error", blocking: true,
        description: `${count} file${count !== 1 ? "s" : ""}`,
      });
    } else {
      this.setCheck("conflicts", { state: "ok", blocking: false, description: "no conflict risk" });
    }
  }

  setLint(valid: boolean, score: number, issues: number): void {
    this.setCheck("lint", {
      state: valid ? "ok" : "warn",
      blocking: false,
      description: valid && issues === 0
        ? `score ${score}/100`
        : `score ${score}/100 · ${issues} issue${issues !== 1 ? "s" : ""}`,
    });
  }

  setImpact(coveragePct: number, hasGaps: boolean): void {
    this.setCheck("impact", {
      state: hasGaps ? "warn" : "ok",
      blocking: false,
      description: `${coveragePct}% covered${hasGaps ? " · gaps" : ""}`,
    });
  }

  setReadiness(ready: boolean, reasonCount: number): void {
    // Compat : signal Watch (git_recommendation) — alimente le verdict léger.
    this.readiness.verdict = ready ? "READY" : "WARN";
    this.readiness.blockerCount = ready ? 0 : reasonCount;
    if (!ready && !this.readiness.nextAction) {
      this.readiness.nextAction = `Resolve ${reasonCount} blocker${reasonCount !== 1 ? "s" : ""} before commit`;
      this.readiness.nextCommand = "codeAuditor.showGitRecommendation";
    }
    this.refresh();
  }

  // ── API publique : verdict agrégé (depuis /git/commit-readiness) ──────────────

  /**
   * Applique le rapport agrégé du backend en une passe : checks, score, verdict,
   * action recommandée. C'est le chemin principal après un "Scan all checks".
   */
  applyReadinessReport(report: {
    score: number;
    verdict: ReadinessVerdict;
    blockers: string[];
    warnings: string[];
    branch?: string;
    staged_count?: number;
    lines_added?: number;
    lines_removed?: number;
    checks: Record<string, { id: string; state: string; summary: string; blocking: boolean }>;
  }): void {
    // 1. Mettre à jour chaque check depuis le rapport.
    for (const id of CHECK_ORDER) {
      const c = report.checks[id];
      if (!c) continue;
      const state = (["ok", "warn", "error", "skipped"].includes(c.state)
        ? c.state : "idle") as CheckState;
      this.setCheckSilent(id, {
        state,
        description: c.summary,
        blocking: c.blocking,
      });
    }

    // 2. Contexte header.
    if (report.branch !== undefined) this.repo.branch = report.branch;
    if (report.staged_count !== undefined) this.repo.stagedCount = report.staged_count;
    if (report.lines_added !== undefined) this.repo.linesAdded = report.lines_added;
    if (report.lines_removed !== undefined) this.repo.linesRemoved = report.lines_removed;

    // 3. Verdict + action recommandée.
    this.readiness.score = report.score;
    this.readiness.verdict = report.verdict;
    this.readiness.blockerCount = report.blockers.length;
    this.readiness.warningCount = report.warnings.length;
    this.readiness.nextAction = this.deriveNextAction(report);
    this.readiness.nextCommand = this.deriveNextCommand(report);

    this.markScanned();
  }

  /** Comme setCheck mais sans déclencher de refresh (batch). */
  private setCheckSilent(id: string, patch: Partial<SmartGitCheck>): void {
    const c = this.checks.get(id);
    if (c) Object.assign(c, patch);
  }

  private deriveNextAction(report: {
    verdict: ReadinessVerdict;
    blockers: string[];
    warnings: string[];
    checks: Record<string, { id: string; state: string; blocking: boolean }>;
  }): string {
    if (report.checks.secrets?.blocking)   return "Review staged secrets before commit";
    if (report.checks.conflicts?.blocking) return "Resolve merge conflicts before commit";
    if (report.blockers.length > 0)        return report.blockers[0];
    if (report.checks.impact?.state === "warn") return "Run impacted tests before commit";
    if (report.checks.lint?.state === "error" || report.checks.lint?.state === "warn")
      return "Improve the commit message";
    if (report.verdict === "READY")        return "All checks passed — ready to commit";
    return "";
  }

  private deriveNextCommand(report: {
    checks: Record<string, { id: string; state: string; blocking: boolean }>;
    verdict: ReadinessVerdict;
  }): string {
    if (report.checks.secrets?.blocking)   return "codeAuditor.scanSecrets";
    if (report.checks.conflicts?.blocking) return "codeAuditor.gitConflicts";
    if (report.checks.impact?.state === "warn") return "codeAuditor.runImpactedTests";
    if (report.checks.lint?.state === "error" || report.checks.lint?.state === "warn")
      return "codeAuditor.lintCommit";
    if (report.verdict === "READY")        return "codeAuditor.lintCommit";
    return "";
  }



  /** Returns a complete summary consumed by the unified sidebar WebviewView. */
  getSummary(): import("./sidebar/SidebarState").GitSidebarData {
    const checksArr: import("./sidebar/SidebarState").GitCheckSummary[] = CHECK_ORDER.map((id) => {
      const c = this.checks.get(id)!;
      return { id: c.id, label: c.label, command: c.command, state: c.state, description: c.description, blocking: c.blocking };
    });

    const blockers = checksArr.filter((c) => c.blocking && (c.state === "error" || c.state === "warn")).map((c) => c.label);

    const linesStr = (this.repo.linesAdded || this.repo.linesRemoved)
      ? `+${this.repo.linesAdded} / -${this.repo.linesRemoved}`
      : undefined;

    const stagedFiles: import("./sidebar/SidebarState").GitStagedFile[] = this.changedFiles.map((f) => ({
      path:     f.path,
      fileName: f.path.split(/[\\/]/).pop() ?? f.path,
      status:   f.status,
      risk:     f.risk,
      staged:   f.staged,
    }));

    return {
      repo:           this.repo.repoName  || undefined,
      branch:         this.repo.branch    || undefined,
      stagedCount:    this.repo.stagedCount,
      changedLines:   linesStr,
      verdict:        this.readiness.verdict,
      readinessScore: this.readiness.score,
      blockers,
      warnings:       this.readiness.nextAction ? [this.readiness.nextAction] : [],
      checks:         checksArr,
      lastScan:       this.repo.lastScan ? new Date(this.repo.lastScan).toISOString() : undefined,
      stale:          this.repo.stale,
      backendDown:    this.repo.backendDown,
      available:      this.repo.available,
      stagedFiles,
      hookInstalled:  this.hookInstalled,
      hookBlock:      this.hookBlock,
    };
  }

  setHookInstalled(installed: boolean): void {
    this.hookInstalled = installed;
    this._onDidChangeTreeData.fire(undefined);
  }

  setHookBlock(block: { reason: string; score: number; critical: number; timestamp: string }): void {
    this.hookBlock = block;
    this._onDidChangeTreeData.fire(undefined);
  }

  clearHookBlock(): void {
    if (!this.hookBlock) return;
    this.hookBlock = undefined;
    this._onDidChangeTreeData.fire(undefined);
  }

  dispose(): void {
    this._onDidChangeTreeData.dispose();
  }
}
