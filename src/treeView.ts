/**
 * treeView.ts — "Code Auditor Issues" panel.
 *
 * Design rules:
 *   - Codicons + ThemeColor only — no emoji in tree nodes
 *   - label/description pattern: label = semantic role, description = dynamic value
 *   - Phase B: intelligence provenance (grade, RAG count, rule source) visible
 *     without expanding — FileNode description + IssueNode description
 */

import * as vscode from "vscode";
import { AnalysisResult, IssueDiagnostic, FixSuggestion } from "./backendClient";
import { NormalizedWatchEvent, WatchIssue, WatchFix, findFixForIssue } from "./watch/WatchEventTypes";
import type { HardeningAnalysisResult, HardeningFixAccepted } from "./hardening/HardeningManager";

type TreeNode = FileNode | IssueNode | IssueChildNode;

// ─── Fix-matching helpers ─────────────────────────────────────────────────────

function parseLineFromLocation(location: string): number | null {
  if (!location) return null;
  const byWord  = location.match(/line\s+(\d+)/i);
  if (byWord)  return parseInt(byWord[1],  10);
  const byColon = location.match(/:(\d+)$/);
  if (byColon) return parseInt(byColon[1], 10);
  const bare    = location.match(/^(\d+)$/);
  if (bare)    return parseInt(bare[1],    10);
  return null;
}

function findFixForIssueDiagnostic(
  issue: IssueDiagnostic,
  fixes: FixSuggestion[],
): FixSuggestion | undefined {
  if (fixes.length === 0) return undefined;

  if (issue.code_snippet?.trim()) {
    const byCode = fixes.find(
      (f) =>
        f.current_code?.trim() &&
        (f.current_code.includes(issue.code_snippet!) ||
         issue.code_snippet!.includes(f.current_code)),
    );
    if (byCode) return byCode;
  }

  if (issue.line != null) {
    const byLine = fixes.find((f) => parseLineFromLocation(f.location) === issue.line);
    if (byLine) return byLine;
  }

  return undefined;
}

// ─── Severity utilities ───────────────────────────────────────────────────────

function normalizeSeverity(severity: string): string {
  return String(severity || "INFO").toUpperCase();
}

function severityRank(severity: string): number {
  const s = normalizeSeverity(severity);
  if (s === "CRITICAL") return 0;
  if (s === "ERROR")    return 1;
  if (s === "HIGH")     return 2;
  if (s === "WARNING" || s === "MEDIUM") return 3;
  if (s === "LOW" || s === "INFO")       return 4;
  return 5;
}

function severityIcon(severity: string): { icon: string; color: vscode.ThemeColor } {
  switch (normalizeSeverity(severity)) {
    case "CRITICAL":
      return { icon: "error",   color: new vscode.ThemeColor("errorForeground") };
    case "ERROR":
      return { icon: "error",   color: new vscode.ThemeColor("errorForeground") };
    case "HIGH":
      return { icon: "warning", color: new vscode.ThemeColor("editorError.foreground") };
    case "WARNING":
    case "MEDIUM":
      return { icon: "warning", color: new vscode.ThemeColor("editorWarning.foreground") };
    case "LOW":
      return { icon: "info",    color: new vscode.ThemeColor("charts.blue") };
    default:
      return { icon: "circle-outline", color: new vscode.ThemeColor("descriptionForeground") };
  }
}

// ─── Grade / score helpers ────────────────────────────────────────────────────

function scoreToGrade(score: number): string {
  if (score >= 90) return "A";
  if (score >= 75) return "B";
  if (score >= 60) return "C";
  if (score >   0) return "D";
  return "—";
}

function scoreToColor(score: number): vscode.ThemeColor {
  if (score >= 90) return new vscode.ThemeColor("charts.green");
  if (score >= 75) return new vscode.ThemeColor("charts.blue");
  if (score >= 60) return new vscode.ThemeColor("charts.yellow");
  if (score >   0) return new vscode.ThemeColor("charts.red");
  return new vscode.ThemeColor("foreground");
}

function issueBreakdown(issues: IssueDiagnostic[]): string {
  const counts: Record<string, number> = {};
  for (const i of issues) {
    const s = normalizeSeverity(i.severity);
    counts[s] = (counts[s] ?? 0) + 1;
  }
  return (
    Object.entries(counts)
      .sort((a, b) => severityRank(a[0]) - severityRank(b[0]))
      .map(([s, n]) => `${n} ${s.toLowerCase()}`)
      .join(" · ") || "none"
  );
}

/** Returns the first differing line between current_code and fixed_code. */
function firstDiff(current: string, fixed: string): { before: string; after: string } {
  const linesC = current.trim().split("\n");
  const linesF = fixed.trim().split("\n");
  for (let i = 0; i < Math.max(linesC.length, linesF.length); i++) {
    const lc = (linesC[i] ?? "").trim();
    const lf = (linesF[i] ?? "").trim();
    if (lc !== lf) return { before: lc || "(line removed)", after: lf || "(line added)" };
  }
  return {
    before: linesC[linesC.length - 1]?.trim() ?? "",
    after:  linesF[linesF.length - 1]?.trim() ?? "",
  };
}

// ─── FileNode ─────────────────────────────────────────────────────────────────

class FileNode extends vscode.TreeItem {
  public readonly issues: IssueDiagnostic[];
  public readonly fixes: FixSuggestion[];
  public readonly filePath: string;
  public readonly ragDocsUsed: number;

  constructor(result: AnalysisResult) {
    const fileName   = result.file_path.split(/[/\\]/).pop() || result.file_path;
    const issueCount = result.issues.length;

    super(fileName, vscode.TreeItemCollapsibleState.Expanded);

    this.issues      = result.issues;
    this.fixes       = result.fixes ?? [];
    this.filePath    = result.file_path;
    this.ragDocsUsed = result.rag_docs_used;

    // Grade + issue count + language + RAG signal — all visible without hover
    const grade  = scoreToGrade(result.score);
    const ragStr = result.rag_docs_used > 0 ? `  ·  ${result.rag_docs_used} patterns` : "";
    this.description  = `Grade ${grade}  ·  ${issueCount} issue${issueCount !== 1 ? "s" : ""}  ·  ${result.language}${ragStr}`;
    this.contextValue = "fileNode";

    // Icon: shield with color driven by worst severity
    const minRank    = Math.min(...result.issues.map((i) => severityRank(i.severity)), 5);
    const gradeColor = scoreToColor(result.score);
    this.iconPath =
      minRank <= 1   ? new vscode.ThemeIcon("shield", new vscode.ThemeColor("errorForeground"))
      : minRank === 2 ? new vscode.ThemeIcon("shield", new vscode.ThemeColor("editorError.foreground"))
      : minRank <= 3  ? new vscode.ThemeIcon("shield", new vscode.ThemeColor("editorWarning.foreground"))
      : issueCount > 0 ? new vscode.ThemeIcon("shield",       gradeColor)
                       : new vscode.ThemeIcon("shield-check", new vscode.ThemeColor("charts.green"));

    // Intelligence tooltip — full provenance on hover
    const md = new vscode.MarkdownString("", true);
    md.isTrusted = true;
    md.appendMarkdown(`### ${fileName}\n\n`);
    md.appendMarkdown(`| | |\n|---|---|\n`);
    md.appendMarkdown(`| **Score** | ${result.score}/100 &nbsp; *(Grade ${grade})* |\n`);
    md.appendMarkdown(`| **Language** | ${result.language} |\n`);
    md.appendMarkdown(
      `| **Strategy** | \`${result.strategy}\`` +
      (result.strategy_reason ? `&nbsp;·&nbsp;*${result.strategy_reason}*` : "") +
      ` |\n`,
    );
    if (result.rag_docs_used > 0) {
      md.appendMarkdown(`| **Intelligence** | ${result.rag_docs_used} knowledge base patterns used |\n`);
    }
    if ((result.impacted_files?.length ?? 0) > 0) {
      const n = result.impacted_files!.length;
      md.appendMarkdown(`| **Downstream** | ${n} file${n !== 1 ? "s" : ""} depend on this |\n`);
    }
    if ((result.related_test_files?.length ?? 0) > 0) {
      const n = result.related_test_files!.length;
      md.appendMarkdown(`| **Test coverage** | ${n} test file${n !== 1 ? "s" : ""} |\n`);
    }
    if (result.elapsed_seconds > 0) {
      md.appendMarkdown(`| **Analysis time** | ${result.elapsed_seconds.toFixed(1)} s |\n`);
    }
    md.appendMarkdown(`\n---\n\n**Issues:** ${issueBreakdown(result.issues)}\n`);
    this.tooltip = md;

    this.command = {
      command:   "vscode.open",
      title:     "Open File",
      arguments: [vscode.Uri.file(result.file_path)],
    };
  }
}

// ─── IssueNode ────────────────────────────────────────────────────────────────

class IssueNode extends vscode.TreeItem {
  public readonly issue: IssueDiagnostic;
  public readonly filePath: string;
  public readonly fix?: FixSuggestion;
  public readonly ragDocsUsed: number;

  constructor(issue: IssueDiagnostic, filePath: string, fix?: FixSuggestion, ragDocsUsed = 0) {
    const severity   = normalizeSeverity(issue.severity);
    const hasContent = !!(fix?.fixed_code?.trim() || issue.suggestion);

    super(
      `[${severity}]  ${issue.message}`,
      hasContent ? vscode.TreeItemCollapsibleState.Collapsed : vscode.TreeItemCollapsibleState.None,
    );

    this.issue        = issue;
    this.filePath     = filePath;
    this.fix          = fix;
    this.ragDocsUsed  = ragDocsUsed;
    this.contextValue = "issueNode";

    // Codicon icon with severity color — no emoji
    const { icon, color } = severityIcon(severity);
    this.iconPath = new vscode.ThemeIcon(icon, color);

    // Description: line · rule · fix indicator — all readable without hover
    const parts: string[] = [];
    if (issue.line != null)         parts.push(`line ${issue.line}`);
    if (issue.source?.trim())       parts.push(issue.source.trim().slice(0, 20));
    if (fix?.fixed_code?.trim())    parts.push("fix ✓");
    this.description = parts.join("  ·  ");

    // Provenance-rich tooltip
    const md = new vscode.MarkdownString("", true);
    md.isTrusted = true;
    md.appendMarkdown(`**[${severity}]** ${issue.message}\n\n`);
    if (issue.line != null) {
      md.appendMarkdown(
        `*Line ${issue.line}${issue.column ? `, col ${issue.column}` : ""}*\n\n`,
      );
    }
    if (issue.suggestion) {
      md.appendMarkdown(`$(lightbulb) ${issue.suggestion}\n\n`);
    }
    // Intelligence provenance block
    const provParts: string[] = [];
    if (issue.source?.trim())             provParts.push(`Rule: \`${issue.source.trim()}\``);
    if (issue.confidence != null)         provParts.push(`${Math.round(issue.confidence * 100)}% confidence`);
    if ((issue.rag_docs ?? 0) > 0)        provParts.push(`${issue.rag_docs} RAG docs`);
    else if (ragDocsUsed > 0)             provParts.push(`backed by ${ragDocsUsed} patterns`);
    if (issue.kg_matched)                 provParts.push("KG pattern matched");
    if (provParts.length > 0) {
      md.appendMarkdown(`---\n\n*${provParts.join("  ·  ")}*\n\n`);
    }
    if (fix?.fixed_code?.trim()) {
      const expl = fix.explanation?.trim();
      md.appendMarkdown(
        `---\n\n$(check) **Fix available**${expl ? `  ·  *${expl}*` : ""}\n\n`,
      );
      if (fix.current_code?.trim()) {
        md.appendMarkdown(`**Before:**\n`);
        md.appendCodeblock(fix.current_code, "python");
        md.appendMarkdown(`**After:**\n`);
        md.appendCodeblock(fix.fixed_code, "python");
      }
    }
    this.tooltip = md;

    // Non-expandable issues navigate directly to the source line on click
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

// ─── IssueChildNode ───────────────────────────────────────────────────────────

class IssueChildNode extends vscode.TreeItem {
  constructor(opts: {
    label:        string;
    icon:         string;
    description?: string;
    tooltip?:     vscode.MarkdownString | string;
    command?:     vscode.Command;
    color?:       vscode.ThemeColor;
  }) {
    super(opts.label, vscode.TreeItemCollapsibleState.None);
    this.iconPath     = new vscode.ThemeIcon(opts.icon, opts.color);
    this.description  = opts.description ?? "";
    if (opts.tooltip) this.tooltip = opts.tooltip;
    if (opts.command) this.command = opts.command;
    this.contextValue = opts.command ? "issueAction" : "issueDetail";
  }
}

// ─── Issue children builder ───────────────────────────────────────────────────

function buildIssueChildren(element: IssueNode): IssueChildNode[] {
  const { issue, filePath, fix, ragDocsUsed } = element;
  const children: IssueChildNode[] = [];
  const lineIdx    = Math.max(0, (issue.line ?? 1) - 1);
  const severity   = normalizeSeverity(issue.severity);
  const issueLabel = `${severity}: ${issue.message.slice(0, 50)}`;

  // ── 1. Suggestion ──────────────────────────────────────────────────────────
  if (issue.suggestion) {
    const text = issue.suggestion.length > 100
      ? issue.suggestion.slice(0, 97) + "…"
      : issue.suggestion;
    children.push(new IssueChildNode({
      label: text,
      icon:  "lightbulb",
      color: new vscode.ThemeColor("charts.yellow"),
    }));
  }

  // ── 2. Intelligence — rule / RAG provenance (Phase B) ─────────────────────
  const ruleId = issue.source?.trim();
  const hasRule = ruleId && ruleId !== "unknown" && ruleId !== "llm" && ruleId !== "";
  if (hasRule || ragDocsUsed > 0 || (issue.rag_docs ?? 0) > 0) {
    const provDesc: string[] = [];
    if (hasRule)                        provDesc.push(ruleId!.slice(0, 24));
    if (issue.confidence != null)       provDesc.push(`${Math.round(issue.confidence * 100)}% confidence`);
    if ((issue.rag_docs ?? 0) > 0)      provDesc.push(`${issue.rag_docs} docs`);
    else if (ragDocsUsed > 0)           provDesc.push(`${ragDocsUsed} patterns`);
    if (issue.kg_matched)               provDesc.push("KG match");
    children.push(new IssueChildNode({
      label:       hasRule ? "Rule" : "Intelligence",
      description: provDesc.join("  ·  "),
      icon:        hasRule ? "library" : "database",
      color:       new vscode.ThemeColor("charts.blue"),
    }));
  }

  // ── 3. Code diff — before / after ─────────────────────────────────────────
  if (fix?.current_code?.trim() || fix?.fixed_code?.trim()) {
    const { before, after } = firstDiff(fix.current_code || "", fix.fixed_code || "");
    const truncBefore = before.length > 58 ? before.slice(0, 55) + "…" : before;
    const truncAfter  = after.length  > 58 ? after.slice(0, 55)  + "…" : after;

    const mdBefore = new vscode.MarkdownString();
    if (fix.current_code?.trim()) mdBefore.appendCodeblock(fix.current_code, "python");
    children.push(new IssueChildNode({
      label:       "Before",
      description: truncBefore,
      icon:        "diff-removed",
      color:       new vscode.ThemeColor("gitDecoration.deletedResourceForeground"),
      tooltip:     mdBefore,
    }));

    const mdAfter = new vscode.MarkdownString();
    if (fix.fixed_code?.trim()) mdAfter.appendCodeblock(fix.fixed_code, "python");
    children.push(new IssueChildNode({
      label:       "After",
      description: truncAfter,
      icon:        "diff-added",
      color:       new vscode.ThemeColor("gitDecoration.addedResourceForeground"),
      tooltip:     mdAfter,
    }));

    // ── 4. Action ─────────────────────────────────────────────────────────────
    if (fix.applicable !== false) {
      const explanation = fix.explanation?.trim();
      children.push(new IssueChildNode({
        label:       "Preview & Apply",
        description: explanation ? explanation.slice(0, 50) : "open diff · confirm to apply",
        icon:        "diff",
        color:       new vscode.ThemeColor("charts.blue"),
        command: {
          command:   "codeAuditor.previewIssueFix",
          title:     "Preview & Apply Fix",
          arguments: [filePath, fix, issueLabel, issue.line ?? 1],
        },
      }));
    } else {
      const advDesc = fix.explanation?.trim()
        ? fix.explanation.slice(0, 60)
        : "manual review — fix not auto-anchorable";
      children.push(new IssueChildNode({
        label:       "Advisory",
        description: advDesc,
        icon:        "info",
        tooltip:     fix.explanation?.trim()
          ? new vscode.MarkdownString(`$(info) **Manual review required**\n\n${fix.explanation}`)
          : undefined,
      }));
    }
  }

  // ── 5. Navigate to source line ─────────────────────────────────────────────
  children.push(new IssueChildNode({
    label:   `Go to line ${issue.line ?? "?"}`,
    icon:    "go-to-file",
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

// ─── IssuesTreeProvider ───────────────────────────────────────────────────────

export class IssuesTreeProvider implements vscode.TreeDataProvider<TreeNode> {
  private readonly _onDidChangeTreeData = new vscode.EventEmitter<TreeNode | undefined>();
  readonly onDidChangeTreeData = this._onDidChangeTreeData.event;

  private readonly results = new Map<string, AnalysisResult>();

  /** Normalize any file path to a canonical fsPath so case/slash variants collapse
   *  to the same Map key (avoids duplicate file rows on repeated saves). */
  private normKey(filePath: string): string {
    try {
      return vscode.Uri.file(filePath).fsPath.toLowerCase();
    } catch {
      return filePath.toLowerCase();
    }
  }

  updateResult(result: AnalysisResult): void {
    this.results.set(this.normKey(result.file_path), result);
    this._onDidChangeTreeData.fire(undefined);
  }

  /**
   * Optimistic resolution: remove a single issue from the Issues panel the
   * instant its fix is applied, so the per-file count and the panel header
   * reflect the resolution without waiting for the next save-triggered
   * re-scan. Matches by (line, message); leaves any dangling fix untouched
   * (it simply stops rendering once its issue row is gone). Returns true if
   * an issue was removed.
   */
  resolveIssue(
    filePath: string,
    issue: { line?: number | null; message?: string },
  ): boolean {
    const key    = this.normKey(filePath);
    const result = this.results.get(key);
    if (!result) return false;

    const next = result.issues.filter(
      (i) =>
        !(
          (i.line ?? null) === (issue.line ?? null) &&
          (i.message ?? "").trim() === (issue.message ?? "").trim()
        ),
    );
    if (next.length === result.issues.length) return false;

    this.results.set(key, { ...result, issues: next });
    this._onDidChangeTreeData.fire(undefined);
    return true;
  }

  /**
   * Converts a live Watch event into AnalysisResult so the Issues panel stays
   * in sync with Watch mode. Provenance fields (rule, ragDocsUsed, impacted_files)
   * are forwarded from the event without loss.
   */
  updateFromWatchEvent(event: NormalizedWatchEvent): void {
    if (!event.filePath || event.issues.length === 0) return;

    const raw      = event.raw as Record<string, unknown>;
    const language = typeof raw.language === "string" ? raw.language : "plaintext";

    const issues: IssueDiagnostic[] = event.issues.map((i: WatchIssue) => ({
      severity:     i.severity,
      message:      i.message,
      line:         i.line    ?? null,
      column:       i.column  ?? null,
      source:       i.rule    ?? "",
      code_snippet: i.current_code ?? "",
      suggestion:   i.suggestion   ?? null,
      kg_matched:   !!(i.rule && i.rule !== "unknown" && i.rule !== ""),
    }));

    const fixes: FixSuggestion[] = event.issues.map((i: WatchIssue) => {
      const f: WatchFix | undefined = findFixForIssue(i, event.fixes);
      return {
        location:     f && f.line != null ? `line ${f.line}` : (i.line != null ? `line ${i.line}` : ""),
        current_code: f?.current_code ?? i.current_code ?? "",
        fixed_code:   f?.fixed_code   ?? i.fixed_code   ?? "",
        explanation:  f?.explanation  ?? i.fix_explanation ?? "",
        applicable:   f ? (f.applicable !== false && f.apply_mode !== "manual") : false,
      };
    });

    this.updateResult({
      file_path:          event.filePath,
      language,
      score:              0,
      strategy:           "watch",
      issues,
      fixes,
      elapsed_seconds:    0,
      rag_docs_used:      event.ragDocsUsed ?? 0,
      raw_analysis:       "",
      impacted_files:     event.impactedFiles.length   > 0 ? event.impactedFiles   : undefined,
      related_test_files: event.relatedTestFiles.length > 0 ? event.relatedTestFiles : undefined,
    });
  }

  /**
   * Called by the Hardening Agent (iter 0) to seed the Issues Panel with the
   * full issue list produced by lc_analysis_agent. Fixes array may be empty
   * at this point — they arrive later via injectHardeningFix().
   */
  updateFromHardeningAnalysis(ev: HardeningAnalysisResult): void {
    // Build a minimal AnalysisResult so the existing FileNode/IssueNode
    // rendering works without any change.
    const result: AnalysisResult = {
      file_path:       ev.filePath,
      language:        ev.language,
      score:           ev.score,
      strategy:        "hardening",
      issues:          ev.issues,
      fixes:           ev.fixes,
      elapsed_seconds: 0,
      rag_docs_used:   0,
      raw_analysis:    "",
    };
    this.updateResult(result);
  }

  /**
   * Called when the Hardening Agent accepts a fix (verdict=accepted).
   * Injects the before/after code into the matching issue's FixSuggestion
   * so the developer sees "fix ✓" inline in the Issues Panel immediately —
   * without waiting for a full re-analyze.
   */
  injectHardeningFix(ev: HardeningFixAccepted): void {
    const result = this.results.get(this.normKey(ev.filePath));
    if (!result) return;

    // Match the issue by summary prefix (sev:line:rule key produced by _issue_id)
    // or fall back to scanning by message substring.
    const [sevPart, linePart] = ev.issueId.split(":");
    const targetLine = linePart ? parseInt(linePart, 10) : NaN;

    const matchIdx = result.issues.findIndex((iss) => {
      if (!isNaN(targetLine) && iss.line === targetLine) return true;
      const sevMatch = iss.severity.toUpperCase() === sevPart?.toUpperCase();
      const msgMatch = ev.issueSummary.toLowerCase().includes(
        iss.message.slice(0, 30).toLowerCase(),
      );
      return sevMatch && msgMatch;
    });

    if (matchIdx === -1) return;

    // Inject or replace the fix at the same index position.
    const fixes = [...(result.fixes ?? [])];
    fixes[matchIdx] = {
      location:     `line ${targetLine || (result.issues[matchIdx].line ?? 1)}`,
      current_code: ev.currentCode,
      fixed_code:   ev.patchedCode,
      explanation:  ev.approach || "Hardening agent fix",
      applicable:   true,
    };

    this.results.set(this.normKey(ev.filePath), { ...result, fixes });
    this._onDidChangeTreeData.fire(undefined);
  }

  removeFile(filePath: string): void {
    this.results.delete(this.normKey(filePath));
    this._onDidChangeTreeData.fire(undefined);
  }

  clearAll(): void {
    this.results.clear();
    this._onDidChangeTreeData.fire(undefined);
  }

  get totalIssues(): number {
    let count = 0;
    for (const result of this.results.values()) count += result.issues.length;
    return count;
  }

  getTreeItem(element: TreeNode): vscode.TreeItem {
    return element;
  }

  getChildren(element?: TreeNode): TreeNode[] {
    if (!element) {
      return Array.from(this.results.values())
        .filter((r) => r.issues.length > 0)
        .sort((a, b) => {
          const ar = Math.min(...a.issues.map((i) => severityRank(i.severity)), 5);
          const br = Math.min(...b.issues.map((i) => severityRank(i.severity)), 5);
          return ar - br;
        })
        .map((r) => new FileNode(r));
    }

    if (element instanceof FileNode) {
      // Pair each issue with its fix BEFORE sorting so the positional index
      // (issue[i] ↔ fix[i]) is preserved even after severity-based reordering.
      // findFixForIssueDiagnostic is kept as a fallback for single-shot results
      // that use location/code_snippet matching instead of positional alignment.
      return element.issues
        .map((issue, idx) => ({
          issue,
          fix: element.fixes[idx] ?? findFixForIssueDiagnostic(issue, element.fixes),
        }))
        .sort((a, b) => severityRank(a.issue.severity) - severityRank(b.issue.severity))
        .map(({ issue, fix }) =>
          new IssueNode(issue, element.filePath, fix, element.ragDocsUsed),
        );
    }

    if (element instanceof IssueNode) {
      return buildIssueChildren(element);
    }

    return [];
  }

  /** Returns a lightweight summary consumed by the unified sidebar WebviewView. */
  getSummary(): import("./sidebar/SidebarState").IssuesSidebarData {
    type Sev    = import("./sidebar/SidebarState").IssueSeverity;
    type IType  = import("./sidebar/SidebarState").IssueType;
    type ISource = import("./sidebar/SidebarState").IssueSource;

    /** Canonical 4-value severity — ERROR collapses to HIGH (fixes filter bug). */
    function toCanonical(raw: string): Sev {
      const s = (raw || "").toUpperCase();
      if (s === "CRITICAL")                   return "CRITICAL";
      if (s === "ERROR" || s === "HIGH")      return "HIGH";
      if (s === "WARNING" || s === "MEDIUM")  return "WARNING";
      return "INFO";
    }

    /** Stable numeric hash (djb2-style, unsigned). */
    function hash32(str: string): number {
      let h = 5381;
      for (let i = 0; i < str.length; i++) {
        h = (((h << 5) + h) + str.charCodeAt(i)) >>> 0;
      }
      return h;
    }

    /** Infer semantic type from rule + message heuristics. */
    function inferType(source: string, message: string): IType {
      const t = `${source} ${message}`.toLowerCase();
      if (/sql|inject|xss|csrf|cwe|cve|owasp|vuln|secret|password|token|cipher|crypt|sanitiz|authent/.test(t)) return "security";
      if (/null|none|undefined|exception|crash|npe|overflow|out of bounds|index|unhandled/.test(t))            return "bug";
      if (/performance|slow|memory|leak|cache|n\+1|inefficient|complexity/.test(t))                           return "performance";
      if (/concurrent|thread|async|atomic|sync|lock|race|deadlock|reliable/.test(t))                          return "reliability";
      return "maintainability";
    }

    /** Source based on the strategy field set by updateFromWatchEvent / updateFromHardeningAnalysis. */
    function inferSource(strategy: string): ISource {
      if (strategy === "watch")     return "watch";
      if (strategy === "hardening") return "hardening";
      return "one-shot";
    }

    let totalCount = 0, criticalCount = 0, highCount = 0, warningCount = 0, infoCount = 0;
    const files: import("./sidebar/SidebarState").IssueSidebarFile[] = [];
    const now = Date.now();

    for (const result of this.results.values()) {
      if (!result.issues.length) { continue; }

      const fileName = result.file_path.split(/[/\\]/).pop() ?? result.file_path;
      const source   = inferSource(result.strategy ?? "");
      let maxRank = 5;

      const items: import("./sidebar/SidebarState").IssueSidebarItem[] = result.issues.map((issue, idx) => {
        const sev  = toCanonical(issue.severity);
        const rank = severityRank(sev);
        if (rank < maxRank) { maxRank = rank; }

        if (sev === "CRITICAL") { criticalCount++; totalCount++; }
        else if (sev === "HIGH")    { highCount++;    totalCount++; }
        else if (sev === "WARNING") { warningCount++; totalCount++; }
        else                        { infoCount++;    totalCount++; }

        // Match fix: positional first, then code-snippet / line fallback.
        const fix = result.fixes?.[idx] ?? findFixForIssueDiagnostic(issue, result.fixes ?? []);

        // Prefer issue.title (set by lc_analysis_agent) over message; truncate at 80.
        const rawTitle = (issue as any).title?.trim() || issue.message;
        const title    = rawTitle.length > 80 ? rawTitle.slice(0, 77) + "…" : rawTitle;

        // Stable ID: hash of canonical identifying fields.
        const idSeed = `${result.file_path}|${sev}|${issue.line ?? ""}|${title.slice(0, 60)}`;
        const id     = `iss-${hash32(idSeed).toString(16)}`;

        const safeApply = !!(fix?.fixed_code?.trim()) && (fix as any).applicable !== false;

        return {
          id,
          severity:         sev,
          type:             inferType(issue.source ?? "", issue.message),
          source,
          status:           "open",
          title,
          message:          issue.message,
          ruleId:           issue.source?.trim() || undefined,
          confidence:       (issue as any).confidence ?? undefined,
          line:             issue.line ?? undefined,
          column:           issue.column ?? undefined,
          fixAvailable:     !!(fix?.fixed_code?.trim()),
          safeFixAvailable: safeApply,
          fixCode:          fix?.fixed_code?.trim()   || undefined,
          currentCode:      fix?.current_code?.trim() || undefined,
          fixExplanation:   fix?.explanation?.trim()  || undefined,
          scannedAt:        now,
        };
      });

      const maxSev: Sev = maxRank === 0 ? "CRITICAL" : maxRank <= 2 ? "HIGH" : maxRank <= 3 ? "WARNING" : "INFO";
      files.push({
        fileName,
        filePath:    result.file_path,
        issueCount:  result.issues.length,
        maxSeverity: maxSev,
        issues:      items,
        scannedAt:   now,
      });
    }

    files.sort((a, b) => severityRank(a.maxSeverity) - severityRank(b.maxSeverity));

    return {
      totalCount, criticalCount, highCount, warningCount, infoCount,
      files,
      scanStatus:    "idle",
      lastScanAt:    files.length > 0 ? now : undefined,
      backendOnline: true,
    };
  }

  dispose(): void {
    this._onDidChangeTreeData.dispose();
  }
}
