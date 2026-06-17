/**
 * treeView.ts — Panel latéral "Code Auditor Issues".
 */

import * as vscode from "vscode";
import { AnalysisResult, IssueDiagnostic, FixSuggestion } from "./backendClient";

type TreeNode = FileNode | IssueNode | IssueChildNode;

function normalizeSeverity(severity: string): string {
  return String(severity || "INFO").toUpperCase();
}

/** Returns the first line that differs between current_code and fixed_code. */
function firstDiff(current: string, fixed: string): { before: string; after: string } {
  const linesC = current.trim().split("\n");
  const linesF = fixed.trim().split("\n");
  for (let i = 0; i < Math.max(linesC.length, linesF.length); i++) {
    const lc = (linesC[i] ?? "").trim();
    const lf = (linesF[i] ?? "").trim();
    if (lc !== lf) {
      return { before: lc || "(line removed)", after: lf || "(line added)" };
    }
  }
  return {
    before: linesC[linesC.length - 1]?.trim() ?? linesC[0]?.trim() ?? "",
    after:  linesF[linesF.length - 1]?.trim() ?? linesF[0]?.trim() ?? "",
  };
}

function severityRank(severity: string): number {
  const s = normalizeSeverity(severity);

  if (s === "CRITICAL" || s === "ERROR") return 0;
  if (s === "HIGH") return 1;
  if (s === "WARNING" || s === "MEDIUM") return 2;
  if (s === "LOW" || s === "INFO") return 3;
  return 4;
}

class FileNode extends vscode.TreeItem {
  public readonly issues: IssueDiagnostic[];
  public readonly fixes: FixSuggestion[];
  public readonly filePath: string;

  constructor(result: AnalysisResult) {
    const fileName = result.file_path.split(/[/\\]/).pop() || result.file_path;
    const issueCount = result.issues.length;
    const label = `${fileName} (${issueCount} issue${issueCount !== 1 ? "s" : ""})`;

    super(label, vscode.TreeItemCollapsibleState.Expanded);

    this.issues = result.issues;
    this.fixes  = result.fixes ?? [];
    this.filePath = result.file_path;
    this.description = result.language;
    this.tooltip = `${result.file_path}\nScore: ${result.score}/100\nStrategy: ${result.strategy}`;
    this.contextValue = "fileNode";

    const minRank = Math.min(...result.issues.map((i) => severityRank(i.severity)), 4);

    this.iconPath = new vscode.ThemeIcon(
      minRank === 0
        ? "error"
        : minRank === 1 || minRank === 2
          ? "warning"
          : issueCount > 0
            ? "info"
            : "check",
      minRank === 0
        ? new vscode.ThemeColor("errorForeground")
        : minRank === 1 || minRank === 2
          ? new vscode.ThemeColor("editorWarning.foreground")
          : undefined
    );

    this.command = {
      command: "vscode.open",
      title: "Open File",
      arguments: [vscode.Uri.file(result.file_path)],
    };
  }
}

class IssueNode extends vscode.TreeItem {
  public readonly issue: IssueDiagnostic;
  public readonly filePath: string;
  public readonly fix?: FixSuggestion;

  constructor(issue: IssueDiagnostic, filePath: string, fix?: FixSuggestion) {
    const severity = normalizeSeverity(issue.severity);

    const icons: Record<string, string> = {
      CRITICAL: "🔴",
      ERROR: "🔴",
      HIGH: "🟠",
      WARNING: "🟡",
      MEDIUM: "🟡",
      LOW: "🔵",
      INFO: "🔵",
      HINT: "⚪",
    };

    const icon     = icons[severity] || "⚪";
    const fixBadge = fix?.fixed_code?.trim() ? " ✅" : "";
    const label    = `${icon} ${severity}: ${issue.message}${fixBadge}`;

    // Collapsible when there is content to show inside the card.
    const hasContent = !!(fix?.fixed_code?.trim() || issue.suggestion);
    super(label, hasContent ? vscode.TreeItemCollapsibleState.Collapsed : vscode.TreeItemCollapsibleState.None);

    this.issue    = issue;
    this.filePath = filePath;
    this.fix      = fix;

    this.description  = issue.line ? `line ${issue.line}` : "";
    this.contextValue = "issueNode";

    // Hover tooltip still shows full details on mouse-over.
    const md = new vscode.MarkdownString("", true);
    md.isTrusted = true;
    md.appendMarkdown(`**${severity}** — ${issue.message}\n\n`);
    if (issue.suggestion) {
      md.appendMarkdown(`💡 ${issue.suggestion}\n\n`);
    }
    if (fix?.fixed_code?.trim()) {
      const explanation = fix.explanation?.trim();
      md.appendMarkdown(`---\n\n✅ **Fix ready**${explanation ? ` · *${explanation}*` : ""}\n\n`);
      if (fix.current_code?.trim()) {
        md.appendMarkdown(`**Before:**\n`);
        md.appendCodeblock(fix.current_code, "python");
        md.appendMarkdown(`**After:**\n`);
        md.appendCodeblock(fix.fixed_code, "python");
      } else {
        md.appendCodeblock(fix.fixed_code, "python");
      }
    }
    if (issue.source) {
      md.appendMarkdown(`\n*Source: ${issue.source}*`);
    }
    this.tooltip = md;

    // Issues without children navigate to the file on click.
    if (!hasContent) {
      const line = Math.max(0, (issue.line ?? 1) - 1);
      this.command = {
        command:   "vscode.open",
        title:     "Go to Issue",
        arguments: [vscode.Uri.file(filePath), { selection: new vscode.Range(line, 0, line, 0) }],
      };
    }
  }
}

/** Child node rendered inside an expanded IssueNode card. */
class IssueChildNode extends vscode.TreeItem {
  constructor(opts: {
    label:        string;
    icon:         string;
    description?: string;
    tooltip?:     vscode.MarkdownString | string;
    command?:     vscode.Command;
  }) {
    super(opts.label, vscode.TreeItemCollapsibleState.None);
    this.iconPath     = new vscode.ThemeIcon(opts.icon);
    this.description  = opts.description ?? "";
    if (opts.tooltip) this.tooltip = opts.tooltip;
    if (opts.command) this.command = opts.command;
    this.contextValue = opts.command ? "issueAction" : "issueDetail";
  }
}

export class IssuesTreeProvider implements vscode.TreeDataProvider<TreeNode> {
  private readonly _onDidChangeTreeData = new vscode.EventEmitter<TreeNode | undefined>();
  readonly onDidChangeTreeData = this._onDidChangeTreeData.event;

  private readonly results = new Map<string, AnalysisResult>();

  updateResult(result: AnalysisResult): void {
    this.results.set(result.file_path, result);
    this._onDidChangeTreeData.fire(undefined);
  }

  removeFile(filePath: string): void {
    this.results.delete(filePath);
    this._onDidChangeTreeData.fire(undefined);
  }

  clearAll(): void {
    this.results.clear();
    this._onDidChangeTreeData.fire(undefined);
  }

  get totalIssues(): number {
    let count = 0;

    for (const result of this.results.values()) {
      count += result.issues.length;
    }

    return count;
  }

  getTreeItem(element: TreeNode): vscode.TreeItem {
    return element;
  }

  getChildren(element?: TreeNode): TreeNode[] {
    if (!element) {
      const files = Array.from(this.results.values())
        .filter((result) => result.issues.length > 0)
        .sort((a, b) => {
          const ar = Math.min(...a.issues.map((i) => severityRank(i.severity)), 4);
          const br = Math.min(...b.issues.map((i) => severityRank(i.severity)), 4);
          return ar - br;
        });

      return files.map((result) => new FileNode(result));
    }

    if (element instanceof FileNode) {
      return element.issues.map((issue, i) => new IssueNode(issue, element.filePath, element.fixes[i]));
    }

    if (element instanceof IssueNode) {
      const { issue, filePath, fix } = element;
      const children: TreeNode[] = [];
      const lineIdx = Math.max(0, (issue.line ?? 1) - 1);

      if (issue.suggestion) {
        const text = issue.suggestion.length > 90
          ? issue.suggestion.slice(0, 87) + "…"
          : issue.suggestion;
        children.push(new IssueChildNode({ label: text, icon: "lightbulb" }));
      }

      if (fix?.current_code?.trim() || fix?.fixed_code?.trim()) {
        const { before, after } = firstDiff(fix.current_code || "", fix.fixed_code || "");
        const truncBefore = before.length > 60 ? before.slice(0, 57) + "…" : before;
        const truncAfter  = after.length  > 60 ? after.slice(0, 57)  + "…" : after;

        const mdBefore = new vscode.MarkdownString();
        if (fix.current_code?.trim()) mdBefore.appendCodeblock(fix.current_code, "python");
        children.push(new IssueChildNode({ label: `Before:  ${truncBefore}`, icon: "diff-removed", tooltip: mdBefore }));

        const mdAfter = new vscode.MarkdownString();
        if (fix.fixed_code?.trim()) mdAfter.appendCodeblock(fix.fixed_code, "python");
        children.push(new IssueChildNode({ label: `After:   ${truncAfter}`, icon: "diff-added", tooltip: mdAfter }));

        const severity    = normalizeSeverity(issue.severity);
        const issueLabel  = `${severity}: ${issue.message.slice(0, 50)}`;
        const explanation = fix.explanation?.trim();
        const isApplicable = fix.applicable !== false;

        if (isApplicable) {
          children.push(new IssueChildNode({
            label:       "Preview & Apply Fix",
            icon:        "diff",
            description: explanation ? explanation.slice(0, 50) : undefined,
            command: {
              command:   "codeAuditor.previewIssueFix",
              title:     "Preview & Apply Fix",
              arguments: [filePath, fix, issueLabel, issue.line ?? 1],
            },
          }));
        } else {
          children.push(new IssueChildNode({
            label:       "Advisory only — re-run analysis to apply",
            icon:        "info",
            description: "fix not anchorable to current file",
          }));
        }
      }

      children.push(new IssueChildNode({
        label: `Go to line ${issue.line ?? "?"}`,
        icon:  "go-to-file",
        command: {
          command:   "vscode.open",
          title:     "Go to Issue",
          arguments: [
            vscode.Uri.file(filePath),
            { selection: new vscode.Range(lineIdx, 0, lineIdx, 0) },
          ],
        },
      }));

      return children;
    }

    return [];
  }

  dispose(): void {
    this._onDidChangeTreeData.dispose();
  }
}