import * as vscode from "vscode";

export interface ActiveEditorContext {
  workspacePath: string;
  filePath: string;
  fileName: string;
  languageId: string;
  cursorLine: number;
  cursorColumn: number;
  selectedText: string;
  visibleRangeStart: number;
  visibleRangeEnd: number;
}

export function getActiveEditorContext(): ActiveEditorContext {
  const editor = vscode.window.activeTextEditor;
  const workspaceFolder = vscode.workspace.workspaceFolders?.[0];

  if (!editor) {
    return {
      workspacePath: workspaceFolder?.uri.fsPath || "",
      filePath: "",
      fileName: "",
      languageId: "",
      cursorLine: 0,
      cursorColumn: 0,
      selectedText: "",
      visibleRangeStart: 0,
      visibleRangeEnd: 0,
    };
  }

  const document = editor.document;
  const selection = editor.selection;
  const visibleRange = editor.visibleRanges?.[0];

  return {
    workspacePath: workspaceFolder?.uri.fsPath || "",
    filePath: document.uri.fsPath,
    fileName: document.fileName.split(/[\\/]/).pop() || document.fileName,
    languageId: document.languageId,
    cursorLine: selection.active.line + 1,
    cursorColumn: selection.active.character + 1,
    selectedText: document.getText(selection),
    visibleRangeStart: visibleRange ? visibleRange.start.line + 1 : 0,
    visibleRangeEnd: visibleRange ? visibleRange.end.line + 1 : 0,
  };
}