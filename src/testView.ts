/**
 * testView.ts — Panel "Code Auditor Tests"
 *
 * Architecture:
 *   TestFileNode (collapsible) — one per source file with tests
 *     ├── TestSummaryNode        — stats line: N tests · framework · cache
 *     ├── TestCaseNode × N       — pass ✅ / fail ❌ / pending ○ per function
 *     ├── TestErrorDetailNode    — failure message lines (when run_success=false)
 *     ├── TestGapNode            — watch-mode gap recommendation
 *     └── TestActionNode × N     — Open file · Run · Regenerate
 *
 * Design principles:
 *   • Zero popups — all feedback inline in the tree or status bar
 *   • Collapsible cards, error-first sort (fail → gap → generating → pass)
 *   • Codicons only (no emoji) for VS Code native look
 *   • Hover tooltips with full detail (path, framework, RAG signal)
 *   • Context menu actions registered via package.json menus
 */

import * as vscode from "vscode";
import { GenerateTestsResponse } from "./backendClient";

// ─── Public data types ────────────────────────────────────────────────────────

export interface TestCaseResult {
  name:    string;
  status:  "pass" | "fail" | "pending" | "gap";
  error?:  string;
  line?:   number;
}

export interface TestFileState {
  filePath:         string;
  language:         string;
  testFilePath?:    string;
  framework?:       string;
  status:           "generating" | "generated" | "run_pass" | "run_fail" | "gap" | "error";
  functions:        TestCaseResult[];
  totalCount:       number;
  passCount:        number;
  failCount:        number;
  runSuccess:       boolean | null;
  runErrorSummary?: string | null;
  validated:        boolean;
  cached:           boolean;
  ragDocsUsed:      number;
  incremental:      boolean;
  gapRecommendation?: string;
  relatedTestFiles?:  string[];
  rawCode?:         string;
  updatedAt:        number;
}

// ─── Tree node union ─────────────────────────────────────────────────────────

type TestTreeNode =
  | TestFileNode
  | TestSummaryNode
  | TestCaseNode
  | TestErrorDetailNode
  | TestGapNode
  | TestActionNode
  | TestLoadingNode;

// ─── Node: TestFileNode ───────────────────────────────────────────────────────

function fileIcon(state: TestFileState): vscode.ThemeIcon {
  switch (state.status) {
    case "generating": return new vscode.ThemeIcon("loading~spin",  new vscode.ThemeColor("charts.blue"));
    case "run_pass":   return new vscode.ThemeIcon("pass-filled",   new vscode.ThemeColor("testing.iconPassed"));
    case "run_fail":   return new vscode.ThemeIcon("testing-error-icon", new vscode.ThemeColor("testing.iconFailed"));
    case "gap":        return new vscode.ThemeIcon("beaker",        new vscode.ThemeColor("editorWarning.foreground"));
    case "error":      return new vscode.ThemeIcon("warning",       new vscode.ThemeColor("editorError.foreground"));
    case "generated":  return new vscode.ThemeIcon("beaker",        new vscode.ThemeColor("charts.blue"));
    default:           return new vscode.ThemeIcon("beaker");
  }
}

function fileDescription(state: TestFileState): string {
  if (state.status === "generating") return "generating…";
  if (state.status === "gap")        return state.totalCount > 0 ? "tests may be stale" : "no test file";
  if (state.status === "error")      return "generation failed";

  const { passCount, failCount, totalCount, runSuccess } = state;

  if (runSuccess === true)  return `${passCount}/${totalCount} passing`;
  if (runSuccess === false) return `${passCount}/${totalCount} passing  ·  ${failCount} failing`;
  // Honest label: "ready" implies the tests work — they haven't been run yet
  if (totalCount > 0)       return `${totalCount} test${totalCount !== 1 ? "s" : ""}  ·  not validated`;
  return "generated · not validated";
}

class TestFileNode extends vscode.TreeItem {
  public readonly state: TestFileState;

  constructor(state: TestFileState) {
    const fileName = state.filePath.split(/[/\\]/).pop() ?? state.filePath;

    // Failing/gap files start expanded so the developer sees the problem immediately.
    const collapsible =
      state.status === "run_fail" || state.status === "gap" || state.status === "error"
        ? vscode.TreeItemCollapsibleState.Expanded
        : vscode.TreeItemCollapsibleState.Collapsed;

    super(fileName, collapsible);

    this.state        = state;
    this.iconPath     = fileIcon(state);
    this.description  = fileDescription(state);
    this.contextValue = "testFile";
    this.resourceUri  = vscode.Uri.file(state.filePath);

    // ── Hover tooltip ──────────────────────────────────────────────────────
    const md = new vscode.MarkdownString("", true);
    md.isTrusted = true;
    md.appendMarkdown(`**${fileName}**\n\n`);
    md.appendMarkdown(`\`${state.filePath}\`\n\n`);

    if (state.framework) {
      md.appendMarkdown(`Framework: **${state.framework}**\n\n`);
    }
    if (state.testFilePath) {
      const tf = state.testFilePath.split(/[/\\]/).pop() ?? state.testFilePath;
      md.appendMarkdown(`Test file: \`${tf}\`\n\n`);
    }
    if (state.incremental) {
      md.appendMarkdown(`Mode: *incremental (added missing tests only)*\n\n`);
    }
    if (state.ragDocsUsed > 0) {
      md.appendMarkdown(
        `Backed by **${state.ragDocsUsed}** KB pattern${state.ragDocsUsed !== 1 ? "s" : ""}\n\n`
      );
    }
    if (state.cached) {
      md.appendMarkdown(`_Result served from cache — no LLM call made_\n\n`);
    }
    if (state.runSuccess === false && state.runErrorSummary) {
      md.appendMarkdown(`---\n\n$(error) **Failure:**\n\n`);
      md.appendCodeblock(state.runErrorSummary, "");
    }
    this.tooltip = md;

    // Clicking the file node navigates to the source file.
    this.command = {
      command:   "vscode.open",
      title:     "Open source file",
      arguments: [vscode.Uri.file(state.filePath)],
    };
  }
}

// ─── Node: TestSummaryNode ────────────────────────────────────────────────────

class TestSummaryNode extends vscode.TreeItem {
  constructor(state: TestFileState) {
    const parts: string[] = [];

    if (state.totalCount > 0) {
      parts.push(`${state.totalCount} test${state.totalCount !== 1 ? "s" : ""}`);
    }
    if (state.runSuccess === true) {
      parts.push("all passing");
    } else if (state.runSuccess === false && state.failCount > 0) {
      parts.push(`${state.failCount} failing`);
    }
    if (state.framework) {
      parts.push(state.framework);
    }

    super(parts.join("  ·  ") || "Generated", vscode.TreeItemCollapsibleState.None);

    const descParts: string[] = [];
    if (state.cached)      descParts.push("from cache");
    if (state.validated)   descParts.push("validated");
    if (state.incremental) descParts.push("incremental");

    this.iconPath     = new vscode.ThemeIcon("pulse", new vscode.ThemeColor("charts.blue"));
    this.description  = descParts.join(" · ");
    this.contextValue = "testSummary";
  }
}

// ─── Node: TestCaseNode ───────────────────────────────────────────────────────

const CASE_ICONS: Record<TestCaseResult["status"], vscode.ThemeIcon> = {
  pass:    new vscode.ThemeIcon("pass",                  new vscode.ThemeColor("testing.iconPassed")),
  fail:    new vscode.ThemeIcon("testing-error-icon",    new vscode.ThemeColor("testing.iconFailed")),
  pending: new vscode.ThemeIcon("circle-outline",        new vscode.ThemeColor("testing.iconQueued")),
  gap:     new vscode.ThemeIcon("warning",               new vscode.ThemeColor("editorWarning.foreground")),
};

class TestCaseNode extends vscode.TreeItem {
  public readonly fn: TestCaseResult;
  public readonly filePath: string;
  public readonly testFilePath?: string;

  constructor(fn: TestCaseResult, filePath: string, testFilePath?: string) {
    super(fn.name, vscode.TreeItemCollapsibleState.None);

    this.fn           = fn;
    this.filePath     = filePath;
    this.testFilePath = testFilePath;

    this.iconPath     = CASE_ICONS[fn.status];
    this.contextValue = `testCase_${fn.status}`;

    // Description: first line of error (trimmed) or line reference
    if (fn.status === "fail" && fn.error) {
      const firstLine = fn.error.split("\n").find(l => l.trim()) ?? fn.error;
      this.description = firstLine.slice(0, 64);
    } else if (fn.line != null) {
      this.description = `line ${fn.line}`;
    }

    // Full error in tooltip
    if (fn.status === "fail" && fn.error) {
      const md = new vscode.MarkdownString();
      md.appendMarkdown(`$(testing-error-icon) **Failed:** \`${fn.name}\`\n\n`);
      md.appendCodeblock(fn.error, "");
      this.tooltip = md;
    }

    // Navigate to the test function when clicked
    if (testFilePath) {
      this.command = {
        command:   "vscode.open",
        title:     "Open test",
        arguments: [
          vscode.Uri.file(testFilePath),
          fn.line != null
            ? { selection: new vscode.Range(fn.line - 1, 0, fn.line - 1, 0) }
            : undefined,
        ].filter(Boolean),
      };
    }
  }
}

// ─── Node: TestErrorDetailNode ────────────────────────────────────────────────

class TestErrorDetailNode extends vscode.TreeItem {
  constructor(line: string) {
    super(line, vscode.TreeItemCollapsibleState.None);
    this.iconPath     = new vscode.ThemeIcon("error", new vscode.ThemeColor("testing.iconFailed"));
    this.contextValue = "testErrorDetail";
  }
}

// ─── Node: TestGapNode ────────────────────────────────────────────────────────

class TestGapNode extends vscode.TreeItem {
  constructor(recommendation: string) {
    const label =
      recommendation.length > 80
        ? recommendation.slice(0, 77) + "…"
        : recommendation;
    super(label, vscode.TreeItemCollapsibleState.None);
    this.iconPath     = new vscode.ThemeIcon("lightbulb", new vscode.ThemeColor("editorWarning.foreground"));
    this.contextValue = "testGap";
    this.tooltip      = recommendation;
  }
}

// ─── Node: TestActionNode ─────────────────────────────────────────────────────

class TestActionNode extends vscode.TreeItem {
  constructor(opts: {
    label:        string;
    icon:         string;
    iconColor?:   string;
    description?: string;
    tooltip?:     string;
    command?:     vscode.Command;
    context?:     string;
  }) {
    super(opts.label, vscode.TreeItemCollapsibleState.None);
    this.iconPath     = new vscode.ThemeIcon(
      opts.icon,
      opts.iconColor ? new vscode.ThemeColor(opts.iconColor) : undefined
    );
    this.description  = opts.description ?? "";
    this.tooltip      = opts.tooltip;
    if (opts.command) this.command = opts.command;
    this.contextValue = opts.context ?? "testAction";
  }
}

// ─── Node: TestLoadingNode ────────────────────────────────────────────────────

class TestLoadingNode extends vscode.TreeItem {
  constructor() {
    super("Generating tests…", vscode.TreeItemCollapsibleState.None);
    this.iconPath     = new vscode.ThemeIcon("loading~spin", new vscode.ThemeColor("charts.blue"));
    this.contextValue = "testLoading";
  }
}

// ─── Node: TestWelcomeNode ────────────────────────────────────────────────────

class TestWelcomeNode extends vscode.TreeItem {
  constructor(opts: {
    label:    string;
    detail?:  string;
    icon:     string;
    color?:   string;
    command?: vscode.Command;
    context?: string;
  }) {
    super(opts.label, vscode.TreeItemCollapsibleState.None);
    this.iconPath     = new vscode.ThemeIcon(
      opts.icon,
      opts.color ? new vscode.ThemeColor(opts.color) : undefined,
    );
    this.description  = opts.detail ?? "";
    if (opts.command) this.command = opts.command;
    this.contextValue = opts.context ?? "testWelcome";
  }
}

// ─── Provider ────────────────────────────────────────────────────────────────

export class TestsTreeProvider implements vscode.TreeDataProvider<TestTreeNode>, vscode.Disposable {
  private readonly _onDidChangeTreeData =
    new vscode.EventEmitter<TestTreeNode | undefined>();
  readonly onDidChangeTreeData = this._onDidChangeTreeData.event;

  /** normalized-filePath → state for every tracked source file */
  private readonly _files = new Map<string, TestFileState>();

  /** Active editor context shown in the empty-state welcome nodes. */
  private _activeFile?: { name: string; language: string; filePath: string };

  /**
   * Canonical Map key for a file path. The same physical file reaches this
   * provider through several callers that normalise paths differently — the
   * full-project scan returns backend (Python) paths, Watch events carry
   * VS Code paths, generation uses the editor path. On Windows these differ by
   * drive-letter case and separator direction, which used to create duplicate
   * rows for one file. Keying every Map operation on this normalized form
   * collapses them to a single entry (the stored state keeps the original
   * path for display).
   */
  private _key(filePath: string): string {
    return filePath.replace(/\\/g, "/").toLowerCase();
  }

  // ── Public API ─────────────────────────────────────────────────────────────

  /**
   * Called from extension.ts on onDidChangeActiveTextEditor.
   * Updates the context shown in the empty-state welcome row.
   */
  setActiveFile(filePath: string | undefined, language: string | undefined): void {
    if (!filePath || !language || language === "plaintext") {
      this._activeFile = undefined;
    } else {
      const name = filePath.split(/[/\\]/).pop() ?? filePath;
      this._activeFile = { name, language, filePath };
    }
    if (this._files.size === 0) {
      this._onDidChangeTreeData.fire(undefined);
    }
  }

  /** Mark a file as "generating" — shows spinner immediately while LLM runs. */
  markGenerating(filePath: string, language: string): void {
    const prev = this._files.get(this._key(filePath));
    this._files.set(this._key(filePath), {
      // Carry over existing state so the row doesn't flash blank
      ...(prev ?? {
        functions:   [],
        totalCount:  0,
        passCount:   0,
        failCount:   0,
        runSuccess:  null,
        validated:   false,
        cached:      false,
        ragDocsUsed: 0,
        incremental: false,
      }),
      filePath,
      language,
      status:    "generating",
      updatedAt: Date.now(),
    });
    this._onDidChangeTreeData.fire(undefined);
  }

  /** Called after a successful generateTests() response. */
  updateFromGeneration(
    filePath:     string,
    language:     string,
    testFilePath: string,
    result:       GenerateTestsResponse,
  ): void {
    const parsedNames = parseTestFunctions(result.test_code ?? "");

    // Prefer real per-test results from the backend (pytest -v). Fall back to the
    // all-or-nothing run_success boolean when they're absent (jest/java, collection
    // error, or write=false where nothing ran).
    const perTest = result.test_results ?? [];

    let fnResults: TestCaseResult[];
    let passCount: number;
    let failCount: number;

    if (perTest.length > 0) {
      const mapStatus = (s: string): TestCaseResult["status"] =>
        s === "pass" ? "pass" : s === "skip" ? "pending" : "fail";
      fnResults = perTest.map((t) => ({
        name:   t.name,
        status: mapStatus(t.status),
        error:  t.status === "fail" ? (t.error ?? undefined) : undefined,
      }));
      passCount = fnResults.filter((f) => f.status === "pass").length;
      failCount = fnResults.filter((f) => f.status === "fail").length;
    } else {
      const caseStatus: TestCaseResult["status"] =
        result.run_success === true  ? "pass"
        : result.run_success === false ? "fail"
        : "pending";
      fnResults = parsedNames.map((name) => ({
        name,
        status: caseStatus,
        error: caseStatus === "fail" ? (result.run_error_summary ?? undefined) : undefined,
      }));
      passCount = caseStatus === "pass" ? parsedNames.length : 0;
      failCount = caseStatus === "fail" ? parsedNames.length : 0;
    }

    const totalCount = fnResults.length || parsedNames.length;

    const status: TestFileState["status"] =
      result.error             ? "error"
      : failCount > 0                ? "run_fail"
      : result.run_success === true  ? "run_pass"
      : result.run_success === false ? "run_fail"
      : "generated";

    this._files.set(this._key(filePath), {
      filePath,
      language,
      testFilePath,
      framework:       result.framework || undefined,
      status,
      functions:       fnResults,
      totalCount,
      passCount,
      failCount,
      runSuccess:      result.run_success,
      runErrorSummary: result.run_error_summary,
      validated:       result.validated,
      cached:          result.cached,
      ragDocsUsed:     result.rag_docs_used,
      incremental:     result.incremental,
      rawCode:         result.test_code || undefined,
      updatedAt:       Date.now(),
    });
    this._onDidChangeTreeData.fire(undefined);
  }

  /**
   * Called from the watch test_gap event.
   * Does NOT downgrade an existing run_pass/run_fail result, and
   * ignores paths that are themselves test files.
   */
  updateFromTestGap(
    filePath: string,
    data: { recommendation?: string; relatedTestFiles?: string[]; language?: string }
  ): void {
    // Never add a test file itself to the panel as a "source needing tests"
    if (isTestFilePath(filePath)) return;

    const existing = this._files.get(this._key(filePath));
    if (
      existing?.status === "run_pass" ||
      existing?.status === "run_fail" ||
      existing?.status === "generated"
    ) {
      return; // Don't overwrite a generation result or run result with a stale Watch gap signal
    }
    this._files.set(this._key(filePath), {
      ...(existing ?? {
        functions:   [],
        totalCount:  0,
        passCount:   0,
        failCount:   0,
        runSuccess:  null,
        validated:   false,
        cached:      false,
        ragDocsUsed: 0,
        incremental: false,
      }),
      filePath,
      language:          data.language ?? existing?.language ?? "python",
      status:            "gap",
      gapRecommendation: data.recommendation,
      relatedTestFiles:  data.relatedTestFiles,
      updatedAt:         Date.now(),
    });
    this._onDidChangeTreeData.fire(undefined);
  }

  /**
   * Called at startup for files already open in the editor that have a test
   * file on disk from a prior session. Adds them to the panel in "generated"
   * state so the developer doesn't need to regenerate.
   */
  markExistingTestFile(
    filePath: string,
    language: string,
    testFilePath: string,
    testCode: string,
  ): void {
    if (this._files.has(this._key(filePath))) return; // already tracked
    const functions = parseTestFunctions(testCode);
    const fnResults = functions.map(name => ({ name, status: "pending" as const }));
    this._files.set(this._key(filePath), {
      filePath,
      language,
      testFilePath,
      status:      "generated",
      functions:   fnResults,
      totalCount:  functions.length,
      passCount:   0,
      failCount:   0,
      runSuccess:  null,
      validated:   false,
      cached:      false,
      ragDocsUsed: 0,
      incremental: false,
      rawCode:     testCode,
      updatedAt:   Date.now(),
    });
    this._onDidChangeTreeData.fire(undefined);
  }

  /**
   * Called when Watch re-analyses a file that has been modified on disk.
   * If the file has generated tests, marks them as potentially stale (gap)
   * so the developer knows to re-run or add missing tests.
   */
  markSourceChanged(filePath: string): void {
    const existing = this._files.get(this._key(filePath));
    if (!existing || existing.status !== "generated") return;
    this._files.set(this._key(filePath), {
      ...existing,
      status:            "gap",
      gapRecommendation: `Source changed — tests may be stale · ${existing.totalCount} test${existing.totalCount !== 1 ? "s" : ""} previously generated`,
      updatedAt:         Date.now(),
    });
    this._onDidChangeTreeData.fire(undefined);
  }

  /**
   * Called when a test file is deleted from disk (FileSystemWatcher).
   * Finds the source file that was tracking this test path and downgrades
   * its state to "gap" so the developer knows tests are gone.
   */
  onTestFileDeleted(deletedTestPath: string): void {
    for (const [srcPath, state] of this._files) {
      if (state.testFilePath === deletedTestPath) {
        this._files.set(srcPath, {
          ...state,
          status:            "gap",
          testFilePath:      undefined,
          rawCode:           undefined,
          functions:         [],
          totalCount:        0,
          passCount:         0,
          failCount:         0,
          runSuccess:        null,
          gapRecommendation: `test_${deletedTestPath.split(/[/\\]/).pop()} was deleted — regenerate tests`,
          updatedAt:         Date.now(),
        });
        this._onDidChangeTreeData.fire(undefined);
        return;
      }
    }
  }

  /** Remove a single file from the panel (right-click → Remove). */
  removeFile(filePath: string): void {
    this._files.delete(this._key(filePath));
    this._onDidChangeTreeData.fire(undefined);
  }

  /** Clear all results (toolbar action). */
  clearAll(): void {
    this._files.clear();
    this._onDidChangeTreeData.fire(undefined);
  }

  get totalFiles():       number { return this._files.size; }
  get filesWithTests():   number { return [...this._files.values()].filter(s => s.totalCount > 0).length; }
  get filesWithFailures():number { return [...this._files.values()].filter(s => s.status === "run_fail").length; }
  get filesWithGaps():    number { return [...this._files.values()].filter(s => s.status === "gap").length; }

  getStateForFile(filePath: string): TestFileState | undefined {
    return this._files.get(this._key(filePath));
  }

  /** Serialise all test file states to plain JSON for CockpitViewProvider. */
  getSerializedState(): TestFileState[] {
    const PRIORITY: Record<string, number> = {
      run_fail: 0, error: 1, gap: 2, generating: 3, generated: 4, run_pass: 5,
    };
    return [...this._files.values()].sort((a, b) => {
      const pa = PRIORITY[a.status] ?? 6;
      const pb = PRIORITY[b.status] ?? 6;
      if (pa !== pb) return pa - pb;
      return a.filePath.localeCompare(b.filePath);
    });
  }

  // ── TreeDataProvider ───────────────────────────────────────────────────────

  getTreeItem(element: TestTreeNode): vscode.TreeItem {
    return element;
  }

  getChildren(element?: TestTreeNode): TestTreeNode[] {
    // ── Root: list of tracked files ───────────────────────────────────────
    if (!element) {
      if (this._files.size === 0) return this._buildWelcome();

      const PRIORITY: Record<string, number> = {
        run_fail:   0,
        error:      1,
        gap:        2,
        generating: 3,
        generated:  4,
        run_pass:   5,
      };

      const states = [...this._files.values()].sort((a, b) => {
        const pa = PRIORITY[a.status] ?? 6;
        const pb = PRIORITY[b.status] ?? 6;
        if (pa !== pb) return pa - pb;
        return a.filePath.localeCompare(b.filePath);
      });

      return states.map(s => new TestFileNode(s));
    }

    // ── TestFileNode children ─────────────────────────────────────────────
    if (element instanceof TestFileNode) {
      return this._buildFileChildren(element.state);
    }

    return [];
  }

  private _buildWelcome(): TestTreeNode[] {
    const nodes: TestTreeNode[] = [];

    if (this._activeFile) {
      // Contexte du fichier actif — montre le fichier ouvert et propose l'action
      const langLabel: Record<string, string> = {
        python: "Python", java: "Java", javascript: "JavaScript",
        typescript: "TypeScript", javascriptreact: "JavaScript (React)",
        typescriptreact: "TypeScript (React)",
      };
      const langName = langLabel[this._activeFile.language] ?? this._activeFile.language;

      nodes.push(new TestWelcomeNode({
        label:   this._activeFile.name,
        detail:  langName,
        icon:    "file-code",
        color:   "charts.blue",
        context: "testWelcomeFile",
      }));
      nodes.push(new TestWelcomeNode({
        label:   "Generate tests",
        detail:  "for current file",
        icon:    "beaker",
        color:   "charts.blue",
        command: {
          command:   "codeAuditor.generateTests",
          title:     "Generate Tests",
          arguments: [this._activeFile.filePath],
        },
        context: "testWelcomeGenerate",
      }));
      nodes.push(new TestWelcomeNode({
        label:   "Add missing tests",
        detail:  "incremental — keeps existing",
        icon:    "diff-added",
        command: {
          command:   "codeAuditor.generateTestsIncremental",
          title:     "Add Missing Tests",
          arguments: [this._activeFile.filePath],
        },
        context: "testWelcomeIncremental",
      }));
    } else {
      // Aucun fichier supporté ouvert — message d'accueil générique
      nodes.push(new TestWelcomeNode({
        label:   "Open a Python, Java, JS or TS file",
        detail:  "then generate tests from here",
        icon:    "beaker",
        color:   "editorHint.foreground",
        context: "testWelcomeHint",
      }));
      nodes.push(new TestWelcomeNode({
        label:   "Generate tests for current file",
        icon:    "add",
        color:   "charts.blue",
        command: {
          command: "codeAuditor.generateTests",
          title:   "Generate Tests",
        },
        context: "testWelcomeGenerate",
      }));
    }

    return nodes;
  }

  private _buildFileChildren(state: TestFileState): TestTreeNode[] {
    const children: TestTreeNode[] = [];

    // ── Generating spinner ────────────────────────────────────────────────
    if (state.status === "generating") {
      children.push(new TestLoadingNode());
      return children;
    }

    // ── Gap state (no tests at all, or source changed after generation) ──────
    if (state.status === "gap") {
      if (state.gapRecommendation) {
        children.push(new TestGapNode(state.gapRecommendation));
      }
      if (state.relatedTestFiles?.length) {
        for (const tf of state.relatedTestFiles) {
          const name = tf.split(/[/\\]/).pop() ?? tf;
          children.push(new TestActionNode({
            label:   name,
            icon:    "file-code",
            description: "existing test file",
            command: {
              command:   "vscode.open",
              title:     "Open test file",
              arguments: [vscode.Uri.file(tf)],
            },
            context: "testActionOpen",
          }));
        }
      }
      // When tests were previously generated, offer incremental update first.
      if (state.totalCount > 0) {
        if (state.testFilePath) {
          children.push(new TestActionNode({
            label:   "Open test file",
            icon:    "go-to-file",
            description: state.testFilePath.split(/[/\\]/).pop(),
            tooltip:   state.testFilePath,
            command: {
              command:   "vscode.open",
              title:     "Open test file",
              arguments: [vscode.Uri.file(state.testFilePath)],
            },
            context: "testActionOpen",
          }));
        }
        children.push(new TestActionNode({
          label:   "Add missing tests",
          icon:    "diff-added",
          iconColor: "charts.blue",
          description: "incremental — keep existing",
          tooltip:   "Add tests for any new functions without overwriting existing tests",
          command: {
            command:   "codeAuditor.generateTestsIncremental",
            title:     "Add Missing Tests",
            arguments: [state.filePath],
          },
          context: "testActionIncremental",
        }));
        children.push(new TestActionNode({
          label:   "Regenerate from scratch",
          icon:    "refresh",
          tooltip: "Discard existing tests and generate a full new suite",
          command: {
            command:   "codeAuditor.generateTests",
            title:     "Regenerate Tests",
            arguments: [state.filePath],
          },
          context: "testActionGenerate",
        }));
      } else {
        children.push(new TestActionNode({
          label:   "Generate tests for this file",
          icon:    "add",
          iconColor: "charts.blue",
          description: "coverage gap detected",
          tooltip:   "Click to generate tests with the AI pipeline",
          command: {
            command:   "codeAuditor.generateTests",
            title:     "Generate Tests",
            arguments: [state.filePath],
          },
          context: "testActionGenerate",
        }));
      }
      return children;
    }

    // ── Error state ───────────────────────────────────────────────────────
    if (state.status === "error") {
      children.push(new TestActionNode({
        label:   "Generation failed — retry?",
        icon:    "warning",
        iconColor: "editorError.foreground",
        command: {
          command:   "codeAuditor.generateTests",
          title:     "Retry",
          arguments: [],
        },
      }));
      return children;
    }

    // ── Stats summary ─────────────────────────────────────────────────────
    if (state.totalCount > 0 || state.runSuccess !== null) {
      children.push(new TestSummaryNode(state));
    }

    // ── Individual test cases ─────────────────────────────────────────────
    for (const fn of state.functions) {
      children.push(new TestCaseNode(fn, state.filePath, state.testFilePath));
    }

    // ── Failure detail lines (when error message has substance) ───────────
    if (
      state.runSuccess === false &&
      state.runErrorSummary &&
      state.functions.length <= 1
    ) {
      // Surface first 3 non-empty lines of the error for quick scanning
      const lines = state.runErrorSummary
        .split("\n")
        .map(l => l.trim())
        .filter(Boolean)
        .slice(0, 3);
      for (const line of lines) {
        children.push(new TestErrorDetailNode(line));
      }
    }

    // ── Actions row ───────────────────────────────────────────────────────
    // Priority: Write & Run first when not yet validated (most important action).
    const notYetRun = state.runSuccess === null;

    // 1. Write & Run — always first so dev knows to validate
    if (state.totalCount > 0 || state.testFilePath) {
      children.push(new TestActionNode({
        label:     "Write & Run tests",
        icon:      "play",
        iconColor: notYetRun ? "charts.orange" : "testing.iconPassed",
        description: notYetRun ? "not yet validated — run now" : "save + execute",
        tooltip:   "Save the test file to disk and execute it — required to validate generated tests",
        command: {
          command:   "codeAuditor.runTests",
          title:     "Run Tests",
          arguments: [state.filePath],
        },
        context: "testActionRun",
      }));
    }

    // 2. Open test file
    if (state.testFilePath) {
      children.push(new TestActionNode({
        label:   "Open test file",
        icon:    "go-to-file",
        description: state.testFilePath.split(/[/\\]/).pop(),
        tooltip:   state.testFilePath,
        command: {
          command:   "vscode.open",
          title:     "Open test file",
          arguments: [vscode.Uri.file(state.testFilePath)],
        },
        context: "testActionOpen",
      }));
    }

    // 3. Incremental add / full regenerate
    if (state.totalCount > 0) {
      children.push(new TestActionNode({
        label:   "Add missing tests",
        icon:    "diff-added",
        description: "incremental — keeps existing",
        tooltip:   "Add tests for uncovered functions without touching existing tests",
        command: {
          command:   "codeAuditor.generateTestsIncremental",
          title:     "Add Missing Tests",
          arguments: [state.filePath],
        },
      }));
      children.push(new TestActionNode({
        label:   "Regenerate from scratch",
        icon:    "refresh",
        tooltip: "Discard existing tests and generate a full new test suite",
        command: {
          command:   "codeAuditor.generateTests",
          title:     "Regenerate Tests",
          arguments: [state.filePath],
        },
      }));
    } else {
      children.push(new TestActionNode({
        label:   "Generate tests",
        icon:    "beaker",
        tooltip: "Generate a full test suite for this file",
        command: {
          command:   "codeAuditor.generateTests",
          title:     "Generate Tests",
          arguments: [state.filePath],
        },
      }));
    }

    return children;
  }

  /** Returns a lightweight summary consumed by the unified sidebar WebviewView. */
  getSummary(): import("./sidebar/SidebarState").TestsSidebarData {
    const files: import("./sidebar/SidebarState").TestSidebarFile[] = [];
    for (const state of this._files.values()) {
      files.push({
        filePath:          state.filePath,
        fileName:          state.filePath.split(/[/\\]/).pop() ?? state.filePath,
        language:          state.language,
        framework:         state.framework,
        status:            state.status,
        testCount:         state.totalCount,
        passCount:         state.passCount,
        failCount:         state.failCount,
        coverage:          undefined,
        testFilePath:      state.testFilePath,
        functions:         state.functions,
        runErrorSummary:   state.runErrorSummary ?? undefined,
        gapRecommendation: state.gapRecommendation,
        cached:            state.cached,
        validated:         state.validated,
        incremental:       state.incremental,
        ragDocsUsed:       state.ragDocsUsed,
      });
    }
    files.sort((a, b) => {
      const rank = (s: string) => s === "run_fail" ? 0 : s === "gap" ? 1 : s === "generating" ? 2 : s === "run_pass" ? 3 : 4;
      return rank(a.status) - rank(b.status);
    });
    return { files };
  }

  dispose(): void {
    this._onDidChangeTreeData.dispose();
  }
}

// ─── Helpers ─────────────────────────────────────────────────────────────────

/**
 * Returns true when a path looks like a test file — these should never appear
 * in the TESTS panel as source files that need tests generated for them.
 */
function isTestFilePath(filePath: string): boolean {
  const name = filePath.replace(/\\/g, "/").split("/").pop() ?? "";
  return (
    /^test_/.test(name)         ||   // Python: test_logic.py
    /_test\.[^.]+$/.test(name)  ||   // Python/Go: logic_test.py
    /\.spec\.[^.]+$/.test(name) ||   // JS/TS: logic.spec.ts
    /\.test\.[^.]+$/.test(name) ||   // JS/TS: logic.test.js
    /Test\.[^.]+$/.test(name)        // Java: LogicTest.java
  );
}

/**
 * Extract test function names from generated Python/JS/TS/Java test code.
 * Handles sync and async functions, any indentation level.
 */
export function parseTestFunctions(code: string): string[] {
  // Python: def test_xxx( or async def test_xxx(
  const pyRe   = /^\s*(?:async\s+)?def\s+(test_\w+)\s*\(/gm;
  // JS/TS:  it("name") or test("name") or it(`name`)
  const jsRe   = /(?:^|\s)(?:it|test)\s*\(\s*['"`]([^'"`\n]+)['"`]/gm;
  // Java: @Test annotation followed by public/protected/void methodName(
  const javaRe = /(?:@Test[^\n]*\n\s*)(?:public\s+|protected\s+|private\s+)?(?:static\s+)?(?:\w+\s+)(\w+)\s*\(/gm;

  const names: string[] = [];
  let m: RegExpExecArray | null;

  while ((m = pyRe.exec(code)) !== null) names.push(m[1]);

  if (names.length === 0) {
    while ((m = javaRe.exec(code)) !== null) names.push(m[1]);
  }

  if (names.length === 0) {
    while ((m = jsRe.exec(code)) !== null) {
      const label = m[1].replace(/\s+/g, "_").slice(0, 60);
      names.push(label);
    }
  }

  return names;
}
