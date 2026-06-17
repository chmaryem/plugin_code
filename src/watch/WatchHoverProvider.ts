/**
 * WatchHoverProvider.ts
 * Rich Markdown hover popup shown when the user hovers over
 * a decorated issue line — like Copilot's hover card.
 *
 * Shows:
 *  - Severity icon + title
 *  - Full description
 *  - Suggestion
 *  - AI fix code block (diff-style)
 *  - Rule name
 */

import * as vscode from "vscode";
import { WatchInlineManager, buildHoverMarkdown } from "./WatchInlineManager";
import { findFixForIssue } from "./WatchEventTypes";

export class WatchHoverProvider implements vscode.HoverProvider {
  constructor(private readonly manager: WatchInlineManager) {}

  provideHover(
    document: vscode.TextDocument,
    position: vscode.Position
  ): vscode.Hover | undefined {
    const data = this.manager.getDataForFile(document.uri.fsPath);
    if (!data || data.issues.length === 0) {
      return undefined;
    }

    const lineNum = position.line + 1; // issues use 1-based lines

    // Find the issue whose line matches this position
    const issueIdx = data.issues.findIndex((issue) => issue.line === lineNum);
    if (issueIdx < 0) {
      return undefined;
    }

    const issue = data.issues[issueIdx];
    const fix   = findFixForIssue(issue, data.fixes);

    const md = buildHoverMarkdown(issue, fix, data.language, data.event.ragDocsUsed);

    // Range covering the whole line so VS Code doesn't dismiss the hover on move
    const lineRange = document.lineAt(position.line).range;

    return new vscode.Hover(md, lineRange);
  }
}
