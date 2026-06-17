/**
 * testCommands.ts — Commandes de génération et d'exécution des tests.
 *
 * Commandes enregistrées :
 *   codeAuditor.generateTests
 *   codeAuditor.generateTestsForFile
 *   codeAuditor.generateTestsForWatchIssue
 *   codeAuditor.generateTestsIncremental
 *   codeAuditor.runTests
 *   codeAuditor.removeTestResult
 *   codeAuditor.clearTestResults
 */

import * as vscode from "vscode";

import { BackendClient } from "../backendClient";
import { WatchInlineManager } from "../watch/WatchInlineManager";
import { NormalizedWatchEvent } from "../watch/WatchEventTypes";
import {
  _testTree, _testStatusBar,
  flash, getFileName, getWorkspacePath, getErrorMessage,
  isTestFile, resolveLanguage,
} from "./shared";

// ─── Helper : inférer le chemin du fichier de tests ──────────────────────────

export function inferTestFilePath(filePath: string, language: string): string {
  const sep   = filePath.includes("/") ? "/" : "\\";
  const parts = filePath.split(/[/\\]/);
  const base  = parts.pop() ?? "";
  const ext   = base.lastIndexOf(".") > 0 ? base.slice(base.lastIndexOf(".")) : "";
  const stem  = ext ? base.slice(0, -ext.length) : base;
  const dir   = parts.join(sep);

  if (language === "python")                                        return `${dir}${sep}test_${stem}${ext}`;
  if (language === "java")                                          return `${dir}${sep}${stem}Test${ext}`;
  if (language === "javascript" || language === "javascriptreact") return `${dir}${sep}${stem}.test${ext}`;
  if (language === "typescript" || language === "typescriptreact") return `${dir}${sep}${stem}.spec${ext}`;
  return `${dir}${sep}${stem}.test${ext}`;
}

// ─── Helper principal de génération ──────────────────────────────────────────

export async function generateTestsForFile(
  client:           BackendClient,
  filePath:         string,
  projectPath:      string,
  fileName:         string,
  language:         string,
  forceIncremental  = false,
): Promise<void> {
  if (isTestFile(filePath)) {
    flash("$(info) This is already a test file — open the source file.");
    return;
  }

  const suggestedTestPath = inferTestFilePath(filePath, language);

  let testFileExists = false;
  try {
    await vscode.workspace.fs.stat(vscode.Uri.file(suggestedTestPath));
    testFileExists = true;
  } catch {
    testFileExists = false;
  }

  let incremental = forceIncremental;
  if (!forceIncremental && testFileExists) {
    const modeChoice = await vscode.window.showQuickPick(
      [
        { label: "$(diff-added) Add missing tests",      value: true,  description: "incremental — keeps existing tests" },
        { label: "$(refresh)   Regenerate from scratch", value: false, description: "full new test suite" },
      ],
      { title: `Tests already exist for ${fileName}`, placeHolder: "How should Code Auditor generate?" },
    );
    if (!modeChoice) return;
    incremental = modeChoice.value;
  }

  _testTree?.markGenerating(filePath, language);

  await vscode.window.withProgress(
    {
      location:    vscode.ProgressLocation.Window,
      title:       incremental
        ? `$(loading~spin) Adding tests for ${fileName}…`
        : `$(loading~spin) Generating tests for ${fileName}…`,
      cancellable: false,
    },
    async () => {
      try {
        const result = await client.generateTests(filePath, projectPath, false, incremental);

        if (result.error) {
          flash(`$(error) Test generation failed: ${result.error}`, 6000);
          _testTree?.removeFile(filePath);
          return;
        }
        if (!result.test_code) {
          _testTree?.removeFile(filePath);
          return;
        }

        const finalTestPath = result.test_file || suggestedTestPath;
        _testTree?.updateFromGeneration(filePath, language, finalTestPath, result);

        // ── Barre d'état test ────────────────────────────────────────────
        const fnCount = (result.test_code.match(/def test_/g) ?? []).length;
        if (result.run_success === true) {
          if (_testStatusBar) {
            _testStatusBar.text            = `$(pass-filled) ${fnCount}/${fnCount} passing · ${fileName}`;
            _testStatusBar.backgroundColor = undefined;
            _testStatusBar.tooltip         = `All ${fnCount} tests pass — click to regenerate`;
            _testStatusBar.show();
            setTimeout(() => _testStatusBar?.hide(), 120_000);
          }
        } else if (result.run_success === false) {
          if (_testStatusBar) {
            _testStatusBar.text            = `$(testing-error-icon) Tests failing · ${fileName}`;
            _testStatusBar.backgroundColor = new vscode.ThemeColor("statusBarItem.errorBackground");
            _testStatusBar.tooltip         = result.run_error_summary ?? "Tests failed — open Tests panel for details";
            _testStatusBar.show();
          }
        } else {
          if (_testStatusBar) {
            _testStatusBar.text            = `$(beaker) ${fnCount} test${fnCount !== 1 ? "s" : ""} ready · ${fileName}`;
            _testStatusBar.backgroundColor = undefined;
            _testStatusBar.tooltip         = "Tests generated (not yet run) — click to open Tests panel";
            _testStatusBar.show();
            setTimeout(() => _testStatusBar?.hide(), 60_000);
          }
        }

        // ── Flash résultat ───────────────────────────────────────────────
        const runLabel =
          result.run_success === true  ? "$(pass-filled) tests pass"
          : result.run_success === false
            ? `$(testing-error-icon) tests failing${result.run_error_summary ? ` · ${result.run_error_summary.split("\n")[0]}` : ""}`
          : result.validated ? "$(check) validated" : "$(warning) not validated";
        const extras = [
          result.incremental ? "incremental" : "",
          result.cached      ? "from cache"  : "",
          result.rag_docs_used ? `${result.rag_docs_used} KB patterns` : "",
        ].filter(Boolean).join(" · ");
        flash(`${runLabel} — ${fileName}${extras ? `  (${extras})` : ""}`, 6000);

        // ── Afficher le code généré à côté de la source ──────────────────
        const doc = await vscode.workspace.openTextDocument({
          content: result.test_code,
          language,
        });
        await vscode.window.showTextDocument(doc, vscode.ViewColumn.Beside);

        // ── Sauvegarder via QuickPick (pas de popup) ─────────────────────
        const save = await vscode.window.showQuickPick(
          [
            {
              label:       "$(save)    Save test file",
              value:       "save",
              description: finalTestPath.split(/[/\\]/).pop(),
            },
            {
              label:       "$(discard) Keep as scratch",
              value:       "scratch",
              description: "unsaved — tests panel still tracks it",
            },
          ],
          { title: `Tests generated for ${fileName}`, placeHolder: "Save to disk?" },
        );
        if (save?.value === "save") {
          const uri = await vscode.window.showSaveDialog({
            defaultUri: vscode.Uri.file(finalTestPath),
            filters:    {
              "Source files": [
                language === "python"     ? "py"   :
                language === "java"       ? "java" :
                language === "typescript" || language === "typescriptreact" ? "ts" : "js",
              ],
            },
            title: "Save generated tests",
          });
          if (uri) {
            await vscode.workspace.fs.writeFile(
              uri,
              Buffer.from(result.test_code, "utf-8"),
            );
            const saved = await vscode.workspace.openTextDocument(uri);
            await vscode.window.showTextDocument(saved, vscode.ViewColumn.Beside);
            _testTree?.updateFromGeneration(filePath, language, uri.fsPath, result);
            flash(`$(check) Test file saved — ${uri.fsPath.split(/[/\\]/).pop()}`, 4000);
          }
        }
      } catch (error: unknown) {
        _testTree?.removeFile(filePath);
        flash(`$(error) Test generation: ${getErrorMessage(error)}`, 6000);
      }
    },
  );
}

// ─── Enregistrement des commandes ────────────────────────────────────────────

export function registerTestCommands(
  context:             vscode.ExtensionContext,
  client:              BackendClient,
  watchInlineManager?: WatchInlineManager,
): void {

  // ── generateTests ─────────────────────────────────────────────────────────
  context.subscriptions.push(
    vscode.commands.registerCommand(
      "codeAuditor.generateTests",
      async (filePath?: string) => {
        const targetFile = filePath ?? vscode.window.activeTextEditor?.document.uri.fsPath;
        if (!targetFile) { flash("$(info) Open a file to generate tests."); return; }
        if (isTestFile(targetFile)) {
          flash("$(info) This is already a test file — open the source file to generate tests.");
          return;
        }
        const lang = resolveLanguage(targetFile);
        await generateTestsForFile(
          client, targetFile, getWorkspacePath(),
          getFileName(targetFile), lang,
        );
      },
    ),
  );

  // ── generateTestsForFile ───────────────────────────────────────────────────
  context.subscriptions.push(
    vscode.commands.registerCommand(
      "codeAuditor.generateTestsForFile",
      async (filePath?: string) => {
        const targetFile = filePath ?? vscode.window.activeTextEditor?.document.uri.fsPath;
        if (!targetFile) { flash("$(info) No target file for test generation."); return; }
        if (isTestFile(targetFile)) {
          flash("$(info) This is already a test file — open the source file to generate tests.");
          return;
        }
        const lang = resolveLanguage(targetFile);
        await generateTestsForFile(
          client, targetFile, getWorkspacePath(),
          getFileName(targetFile), lang,
        );
      },
    ),
  );

  // ── generateTestsForWatchIssue ─────────────────────────────────────────────
  context.subscriptions.push(
    vscode.commands.registerCommand(
      "codeAuditor.generateTestsForWatchIssue",
      async (event?: NormalizedWatchEvent) => {
        const filePath = event?.filePath ??
          vscode.window.activeTextEditor?.document.uri.fsPath;
        if (!filePath) { flash("$(info) No target file."); return; }
        if (isTestFile(filePath)) return;
        const lang = resolveLanguage(filePath);
        await generateTestsForFile(
          client, filePath, getWorkspacePath(),
          getFileName(filePath), lang,
        );
      },
    ),
  );

  // ── generateTestsIncremental ───────────────────────────────────────────────
  context.subscriptions.push(
    vscode.commands.registerCommand(
      "codeAuditor.generateTestsIncremental",
      async (filePath?: string) => {
        const targetFile = filePath ??
          vscode.window.activeTextEditor?.document.uri.fsPath;
        if (!targetFile) {
          flash("$(info) No target file for incremental test generation.");
          return;
        }
        const lang = vscode.window.activeTextEditor?.document.languageId ?? "python";
        await generateTestsForFile(
          client, targetFile, getWorkspacePath(),
          getFileName(targetFile), lang, true,
        );
      },
    ),
  );

  // ── runTests ───────────────────────────────────────────────────────────────
  context.subscriptions.push(
    vscode.commands.registerCommand(
      "codeAuditor.runTests",
      async (filePath?: string) => {
        const targetFile = filePath ??
          vscode.window.activeTextEditor?.document.uri.fsPath;
        if (!targetFile) { flash("$(info) Open a file to run its tests."); return; }

        const fileName = getFileName(targetFile);
        const lang     = vscode.window.activeTextEditor?.document.languageId ?? "python";
        _testTree?.markGenerating(targetFile, lang);

        await vscode.window.withProgress(
          {
            location:    vscode.ProgressLocation.Window,
            title:       `$(loading~spin) Running tests for ${fileName}…`,
            cancellable: false,
          },
          async () => {
            try {
              const result = await client.generateTests(
                targetFile, getWorkspacePath(), true, true,
              );

              if (result.error) {
                flash(`$(error) Test run failed: ${result.error}`, 6000);
                _testTree?.removeFile(targetFile);
                return;
              }

              const finalTestPath =
                result.test_file || inferTestFilePath(targetFile, lang);
              _testTree?.updateFromGeneration(targetFile, lang, finalTestPath, result);

              if (result.run_success === true) {
                const count = (result.test_code?.match(/def test_/g) ?? []).length;
                if (_testStatusBar) {
                  _testStatusBar.text            = `$(pass-filled) ${count}/${count} passing · ${fileName}`;
                  _testStatusBar.backgroundColor = undefined;
                  _testStatusBar.tooltip         = "All tests pass — click to regenerate";
                  _testStatusBar.show();
                  setTimeout(() => _testStatusBar?.hide(), 120_000);
                }
                flash(`$(pass-filled) All tests passing — ${fileName}`, 5000);
              } else if (result.run_success === false) {
                if (_testStatusBar) {
                  _testStatusBar.text            = `$(testing-error-icon) Tests failing · ${fileName}`;
                  _testStatusBar.backgroundColor = new vscode.ThemeColor("statusBarItem.errorBackground");
                  _testStatusBar.tooltip         = result.run_error_summary ??
                    "Tests failed — open Tests panel for details";
                  _testStatusBar.show();
                }
                const summary =
                  result.run_error_summary?.split("\n")[0] ?? "see Tests panel";
                flash(`$(testing-error-icon) Tests failing · ${summary}`, 7000);
              } else {
                flash(
                  `$(beaker) Test file written · ${fileName} — run results not available`,
                  5000,
                );
              }
            } catch (error: unknown) {
              _testTree?.removeFile(targetFile);
              flash(`$(error) Test run failed: ${getErrorMessage(error)}`, 6000);
            }
          },
        );
      },
    ),
  );

  // ── removeTestResult ───────────────────────────────────────────────────────
  context.subscriptions.push(
    vscode.commands.registerCommand(
      "codeAuditor.removeTestResult",
      (filePath?: string) => {
        if (!filePath) return;
        _testTree?.removeFile(filePath);
      },
    ),
  );

  // ── clearTestResults ───────────────────────────────────────────────────────
  context.subscriptions.push(
    vscode.commands.registerCommand("codeAuditor.clearTestResults", () => {
      _testTree?.clearAll();
      _testStatusBar?.hide();
    }),
  );
}
