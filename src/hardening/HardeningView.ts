/**
 * HardeningView.ts — "Hardening Agent" sidebar cockpit.
 *
 * Displays two live sections driven by real-time events:
 *
 *   HARDENING AGENT
 *   ▼ Candidates  (3)          ← files Watch found issues in, not yet hardened
 *       ⚠ api_router.py        8 issues · 3 critical
 *       ⚠ auth_service.py      4 issues · 1 critical
 *
 *   ▼ Active Sessions  (1)     ← files currently being processed by the agent
 *       ⟳ api_router.py
 *           📄 File       api_router.py
 *           #  Score      30 → 55  (+25)
 *           ⟳ Progress   Iteration 2 / 6
 *           🐛 Fixing     SQL injection · line 42
 *           ✓  Patches    2 applied to editor
 *           👁 Status     Awaiting your review
 *
 * Data sources:
 *   - Candidates  → WatchInlineManager (fires onDidChangeData in real-time)
 *   - Sessions    → HardeningManager   (fires onDidChange on every SSE event)
 *
 * Design: zero popups, codicons + ThemeColor only, no emoji in tree nodes.
 */

import * as vscode from "vscode";
import { HardeningManager, HardeningSession, HardeningStatus, AttemptResult } from "./HardeningManager";
import { WatchInlineManager } from "../watch/WatchInlineManager";
import { WatchSeverity } from "../watch/WatchEventTypes";

// ─── Section header ───────────────────────────────────────────────────────────

type SectionId = "candidates" | "sessions";

class SectionHeader extends vscode.TreeItem {
  constructor(public readonly sectionId: SectionId, label: string, count: number) {
    super(`${label}  (${count})`, vscode.TreeItemCollapsibleState.Expanded);
    this.contextValue = `harden.section.${sectionId}`;
    this.iconPath     = sectionId === "candidates"
      ? new vscode.ThemeIcon("list-unordered", new vscode.ThemeColor("charts.yellow"))
      : new vscode.ThemeIcon("sync",           new vscode.ThemeColor("charts.blue"));
  }
}

// ─── Candidate row (Watch file → click triggers hardening) ───────────────────

class CandidateRow extends vscode.TreeItem {
  constructor(public readonly filePath: string, issueCount: number, criticalCount: number) {
    const fileName = filePath.replace(/\\/g, "/").split("/").pop() ?? filePath;
    super(fileName, vscode.TreeItemCollapsibleState.None);

    this.description = `${issueCount} issue${issueCount !== 1 ? "s" : ""} · ${criticalCount} critical`;
    this.contextValue = "harden.candidate";
    this.iconPath = criticalCount > 0
      ? new vscode.ThemeIcon("warning", new vscode.ThemeColor("editorError.foreground"))
      : new vscode.ThemeIcon("warning", new vscode.ThemeColor("charts.yellow"));

    const md = new vscode.MarkdownString("", true);
    md.appendMarkdown(`**${fileName}**\n\n`);
    md.appendMarkdown(`${issueCount} issue${issueCount !== 1 ? "s" : ""} detected · ${criticalCount} critical\n\n`);
    md.appendMarkdown(`_Click to start the hardening agent on this file._`);
    this.tooltip = md;

    this.command = {
      title:     "Harden file",
      command:   "codeAuditor.hardenFile",
      arguments: [filePath],
    };
  }
}

// ─── Session group (one collapsible node per active session) ──────────────────

class SessionGroup extends vscode.TreeItem {
  constructor(
    label:                    string,
    status:                   HardeningStatus,
    public readonly filePath: string
  ) {
    super(label, vscode.TreeItemCollapsibleState.Expanded);
    this.iconPath     = sessionIcon(status);
    this.contextValue = "harden.session";
  }
}

// ─── Detail rows inside a session ────────────────────────────────────────────

type RowKind = "idle" | "file" | "score" | "progress" | "issue" | "patches" | "status" | "action" | "approach" | "verify" | "log";

class HardeningRow extends vscode.TreeItem {
  constructor(
    label:       string,
    description: string,
    icon:        string,
    color?:      vscode.ThemeColor,
    command?:    vscode.Command,
    public readonly kind: RowKind = "status"
  ) {
    super(label, vscode.TreeItemCollapsibleState.None);
    this.description  = description;
    this.iconPath     = new vscode.ThemeIcon(icon, color);
    if (command) { this.command = command; }
    this.contextValue = `harden.${kind}`;
  }
}

// ─── Provider ─────────────────────────────────────────────────────────────────

export class HardeningTreeProvider
  implements vscode.TreeDataProvider<vscode.TreeItem>, vscode.Disposable
{
  private readonly _onChange = new vscode.EventEmitter<vscode.TreeItem | undefined | null | void>();
  public readonly onDidChangeTreeData = this._onChange.event;

  private readonly disposables: vscode.Disposable[] = [];

  constructor(
    private readonly manager:     HardeningManager,
    private readonly watchInline: WatchInlineManager
  ) {
    // Refresh on every HardeningManager state change (SSE events)
    this.disposables.push(
      manager.onDidChange(() => this._onChange.fire())
    );

    // Refresh in real-time as Watch mode finds issues in new files
    this.disposables.push(
      watchInline.onDidChangeData(() => this._onChange.fire())
    );
  }

  public refresh(): void {
    this._onChange.fire();
  }

  getTreeItem(element: vscode.TreeItem): vscode.TreeItem {
    return element;
  }

  getChildren(element?: vscode.TreeItem): vscode.ProviderResult<vscode.TreeItem[]> {
    const sessions      = this.manager.getAllSessions();
    const sessionPaths  = new Set(sessions.map((s) => s.filePath));
    const candidates    = this._buildCandidates(sessionPaths);

    // ── Root level ─────────────────────────────────────────────────────────────
    if (!element) {
      if (sessions.length === 0 && candidates.length === 0) {
        return [this._idleRow()];
      }

      const roots: vscode.TreeItem[] = [];
      if (candidates.length > 0) {
        roots.push(new SectionHeader("candidates", "Candidates", candidates.length));
      }
      if (sessions.length > 0) {
        roots.push(new SectionHeader("sessions", "Active Sessions", sessions.length));
      }
      return roots;
    }

    // ── Section children ───────────────────────────────────────────────────────
    if (element instanceof SectionHeader) {
      if (element.sectionId === "candidates") {
        return candidates;
      }
      if (element.sectionId === "sessions") {
        return sessions.map((s) => {
          const fileName = s.filePath.replace(/\\/g, "/").split("/").pop() ?? s.filePath;
          return new SessionGroup(fileName, s.status, s.filePath);
        });
      }
      return [];
    }

    // ── Session detail rows ────────────────────────────────────────────────────
    if (element instanceof SessionGroup) {
      const session = sessions.find((s) => s.filePath === element.filePath);
      return session ? this._buildSessionRows(session) : [];
    }

    return [];
  }

  // ── Candidate builder ──────────────────────────────────────────────────────

  private _buildCandidates(excludePaths: Set<string>): CandidateRow[] {
    return this.watchInline
      .getAllFiles()
      .filter((fp) => !excludePaths.has(fp))
      .map((fp) => {
        const data = this.watchInline.getDataForFile(fp);
        if (!data || data.issues.length === 0) { return null; }
        const criticalCount = data.issues.filter((i) => isCritical(i.severity)).length;
        return { fp, issueCount: data.issues.length, criticalCount };
      })
      .filter((x): x is NonNullable<typeof x> => x !== null)
      .sort((a, b) => b.criticalCount - a.criticalCount || b.issueCount - a.issueCount)
      .slice(0, 10)
      .map(({ fp, issueCount, criticalCount }) => new CandidateRow(fp, issueCount, criticalCount));
  }

  // ── Idle row (shown when Watch has not analyzed anything yet) ──────────────

  private _idleRow(): HardeningRow {
    return new HardeningRow(
      "Harden current file",
      "open a file · use CodeLens or right-click",
      "sparkle",
      new vscode.ThemeColor("charts.blue"),
      { title: "Harden file", command: "codeAuditor.hardenFile" },
      "idle"
    );
  }

  // ── Session detail rows ────────────────────────────────────────────────────

  private _buildSessionRows(s: HardeningSession): HardeningRow[] {
    const rows: HardeningRow[] = [];
    const fileName = s.filePath.replace(/\\/g, "/").split("/").pop() ?? s.filePath;

    // ── Always visible: file · score · progress ───────────────────────────
    rows.push(new HardeningRow(
      "File", fileName, "file-code",
      new vscode.ThemeColor("foreground"),
      { title: "Open file", command: "vscode.open", arguments: [vscode.Uri.file(s.filePath)] },
      "file",
    ));

    const delta     = s.scoreCurrent - s.scoreBefore;
    const deltaStr  = delta > 0 ? ` (+${delta})` : delta < 0 ? ` (${delta})` : "";
    const scoreDesc = s.scoreBefore > 0
      ? `${s.scoreBefore} → ${s.scoreCurrent}${deltaStr}`
      : s.scoreCurrent > 0 ? `${s.scoreCurrent}` : "analyzing…";
    const scoreColor =
      s.scoreCurrent >= 80 ? new vscode.ThemeColor("charts.green")  :
      s.scoreCurrent >= 60 ? new vscode.ThemeColor("charts.yellow") :
      s.scoreCurrent >   0 ? new vscode.ThemeColor("charts.red")    :
                             new vscode.ThemeColor("foreground");
    rows.push(new HardeningRow("Score", scoreDesc, "graph", scoreColor, undefined, "score"));

    const progressIcon = s.status === "running" ? "sync~spin" : "milestone";
    rows.push(new HardeningRow(
      "Progress", `Iteration ${s.iteration} / ${s.maxIterations}`,
      progressIcon, new vscode.ThemeColor("foreground"), undefined, "progress",
    ));

    // ── AWAITING: issue context + verification + decision buttons ──────────
    if (s.status === "awaiting" && s.currentPatch) {
      const patch = s.currentPatch;

      rows.push(new HardeningRow(
        "Issue", patch.issue_summary.slice(0, 70),
        "bug", new vscode.ThemeColor("editorWarning.foreground"), undefined, "issue",
      ));

      if (patch.approach) {
        rows.push(new HardeningRow(
          "Approach", patch.approach.slice(0, 70),
          "lightbulb", new vscode.ThemeColor("charts.yellow"), undefined, "approach",
        ));
      }

      const verifyParts: string[] = [];
      if (patch.static_ok)            verifyParts.push("syntax ✓");
      if (patch.tests_ok === true)    verifyParts.push("tests ✓");
      else if (patch.tests_ok === false) verifyParts.push("tests ✗");
      else                            verifyParts.push("tests pending");
      const verifyColor =
        patch.tests_ok === false || !patch.static_ok
          ? new vscode.ThemeColor("editorWarning.foreground")
          : new vscode.ThemeColor("charts.green");
      rows.push(new HardeningRow(
        "Verified", verifyParts.join("  ·  "),
        "shield", verifyColor, undefined, "verify",
      ));

      // Decision buttons — prominent in the tree so the dev doesn't need to
      // scroll to the CodeLens or remember keyboard shortcuts
      rows.push(new HardeningRow(
        "Keep & apply fix", "",
        "check", new vscode.ThemeColor("charts.green"),
        { title: "Keep", command: "codeAuditor.hardenKeep", arguments: [s.filePath] },
        "action",
      ));
      rows.push(new HardeningRow(
        "Show diff", "",
        "diff", new vscode.ThemeColor("charts.blue"),
        { title: "Show Diff", command: "codeAuditor.hardenShowDiff", arguments: [s.filePath] },
        "action",
      ));
      rows.push(new HardeningRow(
        "Reject this fix", "",
        "close", new vscode.ThemeColor("editorError.foreground"),
        { title: "Reject", command: "codeAuditor.hardenReject", arguments: [s.filePath] },
        "action",
      ));
      rows.push(new HardeningRow(
        "Skip issue", "",
        "debug-step-over", new vscode.ThemeColor("descriptionForeground"),
        { title: "Skip", command: "codeAuditor.hardenSkip", arguments: [s.filePath] },
        "action",
      ));

    } else if (s.status === "running") {
      // Running: show what the agent is currently processing
      if (s.currentIssue) {
        rows.push(new HardeningRow(
          "Fixing", s.currentIssue.slice(0, 70),
          "loading~spin", new vscode.ThemeColor("charts.blue"), undefined, "issue",
        ));
      }
    } else {
      // Done / error: show patches count + status
      rows.push(new HardeningRow(
        "Patches",
        s.patchesStaged === 0 ? "none applied" : `${s.patchesStaged} applied to editor`,
        s.patchesStaged > 0 ? "check-all" : "circle-outline",
        s.patchesStaged > 0 ? new vscode.ThemeColor("charts.green") : new vscode.ThemeColor("foreground"),
        undefined, "patches",
      ));
      const { icon, color, desc, cmd } = statusRowInfo(s);
      rows.push(new HardeningRow(
        "Status", desc, icon, color,
        cmd ? { title: desc, command: cmd, arguments: [s.filePath] } : undefined,
        "status",
      ));
    }

    // ── Attempt log — last 4 entries, shown for all statuses ─────────────
    if (s.attemptLog.length > 0) {
      const logEntries = s.attemptLog.slice(-4);
      for (const entry of logEntries) {
        const { logIcon, logColor } = attemptRowStyle(entry.result);
        rows.push(new HardeningRow(
          entry.summary.slice(0, 52),
          entry.result === "pending" ? "in progress…" : entry.result.replace("_", " "),
          logIcon, logColor, undefined, "log",
        ));
      }
    }

    return rows;
  }

  /** Returns a lightweight summary consumed by the unified sidebar WebviewView. */
  getSummary(): import("../sidebar/SidebarState").HardeningSidebarData {
    const sessions = this.manager.getAllSessions();
    const sessionPaths = new Set(sessions.map((s) => s.filePath));

    const candidates: import("../sidebar/SidebarState").HardeningCandidate[] = this.watchInline
      .getAllFiles()
      .filter((fp) => !sessionPaths.has(fp))
      .map((fp) => {
        const data = this.watchInline.getDataForFile(fp);
        if (!data || data.issues.length === 0) { return null; }

        const criticalCount = data.issues.filter((i) => i.severity === "critical").length;
        const highCount     = data.issues.filter((i) => i.severity === "error").length;
        const warningCount  = data.issues.filter((i) => i.severity === "warning" || i.severity === "info").length;
        const riskScore     = Math.min(100, criticalCount * 30 + highCount * 15 + warningCount * 5);
        const fileName      = fp.replace(/\\/g, "/").split("/").pop() ?? fp;

        const session    = this.manager.getSession(fp);
        const lastScanned = session?.scannedAt ? formatRelativeTime(session.scannedAt) : null;
        const isStale     = session?.isStale ?? false;

        return {
          filePath: fp, fileName,
          issueCount: data.issues.length,
          criticalCount, highCount, warningCount, riskScore,
          language: data.language,
          lastScanned, isStale,
        };
      })
      .filter((x): x is import("../sidebar/SidebarState").HardeningCandidate => x !== null)
      .sort((a, b) => b.riskScore - a.riskScore || b.criticalCount - a.criticalCount);

    const sessionSummaries: import("../sidebar/SidebarState").HardeningSessionSummary[] = sessions.map((s) => ({
      filePath:     s.filePath,
      fileName:     s.filePath.replace(/\\/g, "/").split("/").pop() ?? s.filePath,
      status:       s.status,
      scoreBefore:  s.scoreBefore,
      scoreAfter:   s.scoreCurrent,
      iteration:    s.iteration,
      maxIterations: s.maxIterations,
      progress:     `${s.iteration} / ${s.maxIterations}`,
      currentIssue: s.currentIssue || undefined,
      patchCount:   s.patchesStaged,
      errorMsg:     s.errorMsg,
      language:     s.language,
      isStale:      s.isStale,
    }));

    // Derive lastScanTime from the most recently completed session
    const lastDone = sessions
      .filter((s) => s.scannedAt !== null)
      .sort((a, b) => (b.scannedAt!.getTime()) - (a.scannedAt!.getTime()))[0];

    return {
      candidates,
      sessions: sessionSummaries,
      backendOnline: true,   // overridden by CodeAuditorSidebarProvider.updateHardening()
      activeFile: null,      // overridden by CodeAuditorSidebarProvider
      activeFileLang: null,  // overridden by CodeAuditorSidebarProvider
      lastScanTime: lastDone?.scannedAt ? formatRelativeTime(lastDone.scannedAt) : null,
    };
  }

  public dispose(): void {
    this._onChange.dispose();
    for (const d of this.disposables) { d.dispose(); }
  }
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

function isCritical(severity: WatchSeverity): boolean {
  return severity === "error" || severity === "critical";
}

function formatRelativeTime(date: Date): string {
  const diffMs  = Date.now() - date.getTime();
  const diffMin = Math.floor(diffMs / 60_000);
  if (diffMin < 1)  return "just now";
  if (diffMin < 60) return `${diffMin} min ago`;
  const diffH = Math.floor(diffMin / 60);
  if (diffH   < 24) return `${diffH} hr ago`;
  return `${Math.floor(diffH / 24)} d ago`;
}

function sessionIcon(status: HardeningStatus): vscode.ThemeIcon {
  switch (status) {
    case "running":  return new vscode.ThemeIcon("sync~spin",    new vscode.ThemeColor("charts.blue"));
    case "awaiting": return new vscode.ThemeIcon("eye",          new vscode.ThemeColor("charts.yellow"));
    case "done":     return new vscode.ThemeIcon("shield-check", new vscode.ThemeColor("charts.green"));
    case "error":    return new vscode.ThemeIcon("error",        new vscode.ThemeColor("editorError.foreground"));
    default:         return new vscode.ThemeIcon("sparkle");
  }
}

function attemptRowStyle(result: AttemptResult): { logIcon: string; logColor: vscode.ThemeColor } {
  switch (result) {
    case "kept":     return { logIcon: "check",          logColor: new vscode.ThemeColor("charts.green") };
    case "rejected": return { logIcon: "close",          logColor: new vscode.ThemeColor("charts.red") };
    case "skipped":  return { logIcon: "debug-step-over",logColor: new vscode.ThemeColor("descriptionForeground") };
    case "no_fix":   return { logIcon: "warning",        logColor: new vscode.ThemeColor("charts.yellow") };
    default:         return { logIcon: "loading~spin",   logColor: new vscode.ThemeColor("charts.blue") };
  }
}

function statusRowInfo(s: HardeningSession): {
  icon:  string;
  color: vscode.ThemeColor;
  desc:  string;
  cmd?:  string;
} {
  switch (s.status) {
    case "running":
      return { icon: "loading~spin", color: new vscode.ThemeColor("charts.blue"),   desc: "Agent is working…" };
    case "awaiting":
      return { icon: "eye",          color: new vscode.ThemeColor("charts.yellow"), desc: "Awaiting your review", cmd: "codeAuditor.hardenShowDiff" };
    case "done": {
      const delta = s.scoreCurrent - s.scoreBefore;
      return {
        icon:  delta > 0 ? "shield-check" : "shield",
        color: delta > 0 ? new vscode.ThemeColor("charts.green") : new vscode.ThemeColor("foreground"),
        desc:  s.doneReason || "Done",
        cmd:   "codeAuditor.hardenFile",
      };
    }
    case "error":
      return { icon: "error", color: new vscode.ThemeColor("editorError.foreground"), desc: s.errorMsg.slice(0, 60) || "Error", cmd: "codeAuditor.hardenFile" };
    default:
      return { icon: "circle-outline", color: new vscode.ThemeColor("foreground"), desc: "Idle" };
  }
}
