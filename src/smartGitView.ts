/**
 * smartGitView.ts — Panel "Code Auditor Smart Git"
 *
 * A permanent Git-intelligence cockpit in the sidebar, mirroring the Issues and
 * Tests panels. Each row is a local Smart Git capability with its live state:
 *
 *   SMART GIT
 *     ◷ Session            LOW risk · score 12
 *     🔒 Secrets           0 in staged
 *     ⑂ Conflicts          none
 *     ✓ Commit lint        score 92/100
 *     ⚖ Test impact        80% covered
 *     ● Commit readiness   ready
 *     ✎ Commit message     generate
 *
 * Design principles:
 *   • Zero popups — every row launches an inline QuickPick / status-bar flow
 *   • Fixed row order (a control panel, not a sorted list) — rows never jump
 *   • Codicons + ThemeColor only (no emoji), severity-coloured per state
 *   • Sidebar badge = number of blockers (secrets, conflicts, blocked readiness)
 *   • Rows update their description/icon after each command runs
 */

import * as vscode from "vscode";

// ─── State model ──────────────────────────────────────────────────────────────

/** Visual state of a single capability row. */
export type CheckState = "idle" | "ok" | "warn" | "error" | "running";

interface SmartGitCheck {
  readonly id:      string;
  readonly label:   string;
  readonly command: string;
  readonly idleIcon: string;     // codicon when never run
  readonly tooltip: string;      // what this capability does
  state:        CheckState;
  description:  string;          // live state text
  blocking:     boolean;         // counts toward the sidebar badge when true
}

/** Fixed display order — a cockpit, not a sorted feed. */
const CHECK_ORDER = [
  "session",
  "secrets",
  "conflicts",
  "lint",
  "impact",
  "readiness",
  "commitmsg",
] as const;

function initialChecks(): Map<string, SmartGitCheck> {
  const defs: SmartGitCheck[] = [
    {
      id: "session", label: "Session", command: "codeAuditor.gitStatus",
      idleIcon: "history", tooltip: "Accumulated-risk snapshot of the current working tree",
      state: "idle", description: "not checked", blocking: false,
    },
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
      id: "readiness", label: "Commit readiness", command: "codeAuditor.showGitRecommendation",
      idleIcon: "circle-large-outline", tooltip: "Whether the current changes are stable enough to commit",
      state: "idle", description: "no signal yet", blocking: false,
    },
    {
      id: "commitmsg", label: "Commit message", command: "codeAuditor.generateCommitMessage",
      idleIcon: "git-commit", tooltip: "Generate a Conventional Commits message from current diffs",
      state: "idle", description: "generate", blocking: false,
    },
  ];
  return new Map(defs.map((d) => [d.id, d]));
}

// ─── Tree node ────────────────────────────────────────────────────────────────

function iconFor(check: SmartGitCheck): vscode.ThemeIcon {
  if (check.state === "running") {
    return new vscode.ThemeIcon("loading~spin");
  }
  const colorId =
    check.state === "error" ? "errorForeground" :
    check.state === "warn"  ? "editorWarning.foreground" :
    check.state === "ok"    ? "testing.iconPassed" : undefined;

  const name =
    check.state === "error" ? "error" :
    check.state === "warn"  ? "warning" :
    check.state === "ok"    ? "pass" : check.idleIcon;

  return colorId
    ? new vscode.ThemeIcon(name, new vscode.ThemeColor(colorId))
    : new vscode.ThemeIcon(name);
}

class SmartGitCheckNode extends vscode.TreeItem {
  constructor(check: SmartGitCheck) {
    super(check.label, vscode.TreeItemCollapsibleState.None);
    this.description  = check.description;
    this.iconPath     = iconFor(check);
    this.contextValue = "smartGitCheck";

    const md = new vscode.MarkdownString("", true);
    md.appendMarkdown(`**${check.label}** — ${check.description}\n\n`);
    md.appendMarkdown(`${check.tooltip}`);
    this.tooltip = md;

    this.command = {
      command:   check.command,
      title:     `Run ${check.label}`,
      arguments: [],
    };
  }
}

// ─── Provider ─────────────────────────────────────────────────────────────────

export class SmartGitTreeProvider implements vscode.TreeDataProvider<SmartGitCheckNode> {
  private readonly _onDidChangeTreeData = new vscode.EventEmitter<SmartGitCheckNode | undefined>();
  readonly onDidChangeTreeData = this._onDidChangeTreeData.event;

  private readonly checks = initialChecks();

  getTreeItem(element: SmartGitCheckNode): vscode.TreeItem {
    return element;
  }

  getChildren(element?: SmartGitCheckNode): SmartGitCheckNode[] {
    if (element) return [];
    return CHECK_ORDER.map((id) => new SmartGitCheckNode(this.checks.get(id)!));
  }

  /** Number of blocking checks — drives the sidebar badge. */
  get blockerCount(): number {
    let n = 0;
    for (const c of this.checks.values()) if (c.blocking) n++;
    return n;
  }

  private set(id: string, patch: Partial<SmartGitCheck>): void {
    const c = this.checks.get(id);
    if (!c) return;
    Object.assign(c, patch);
    this._onDidChangeTreeData.fire(undefined);
  }

  // ── Per-capability updates (called from command handlers) ─────────────────────

  markRunning(id: string): void {
    this.set(id, { state: "running" });
  }

  setSession(level: string, score: number): void {
    const lv = level.toUpperCase();
    const state: CheckState = lv === "CRITICAL" || lv === "HIGH" ? "warn" : "ok";
    this.set("session", { state, description: `${lv} risk · score ${score}`, blocking: false });
  }

  setSecrets(count: number, scanned: number): void {
    if (count > 0) {
      this.set("secrets", {
        state: "error", blocking: true,
        description: `${count} in staged — do not commit`,
      });
    } else {
      this.set("secrets", {
        state: "ok", blocking: false,
        description: `0 in staged · ${scanned} scanned`,
      });
    }
  }

  setConflicts(count: number): void {
    if (count > 0) {
      this.set("conflicts", { state: "error", blocking: true, description: `${count} file${count !== 1 ? "s" : ""}` });
    } else {
      this.set("conflicts", { state: "ok", blocking: false, description: "none" });
    }
  }

  setLint(valid: boolean, score: number, issues: number): void {
    this.set("lint", {
      state: valid ? "ok" : "warn",
      blocking: false,
      description: valid ? `score ${score}/100` : `score ${score}/100 · ${issues} issue${issues !== 1 ? "s" : ""}`,
    });
  }

  setImpact(coveragePct: number, hasGaps: boolean): void {
    this.set("impact", {
      state: hasGaps ? "warn" : "ok",
      blocking: false,
      description: `${coveragePct}% covered${hasGaps ? " · gaps" : ""}`,
    });
  }

  setReadiness(ready: boolean, reasonCount: number): void {
    this.set("readiness", {
      state: ready ? "ok" : "warn",
      blocking: !ready,
      description: ready ? "ready" : `blocked · ${reasonCount} reason${reasonCount !== 1 ? "s" : ""}`,
    });
  }

  dispose(): void {
    this._onDidChangeTreeData.dispose();
  }
}
