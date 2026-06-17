import { useProjectStore } from "../store/projectStore";

type VsCodeApi = { postMessage: (message: unknown) => void };

declare global {
  interface Window {
    acquireVsCodeApi?: () => VsCodeApi;
  }
}

let vscodeApi: VsCodeApi | null = null;

export function postToExtension(type: string, payload?: unknown) {
  try {
    if (!vscodeApi && typeof window !== "undefined" && window.acquireVsCodeApi) {
      vscodeApi = window.acquireVsCodeApi();
    }
    vscodeApi?.postMessage({ type, payload });
  } catch {
    // Browser dashboard mode: no VS Code API is expected.
  }
}

let inboundBound = false;

/**
 * Listen for messages the VS Code host posts into the webview. Today the only
 * inbound message is `projectContext`, which carries the active workspace root
 * and editor cursor state so chat requests can be project-aware. Safe no-op in
 * browser dev mode (no host ever posts).
 */
export function bindExtensionInbound(): void {
  if (inboundBound || typeof window === "undefined") return;
  inboundBound = true;

  window.addEventListener("message", (event: MessageEvent) => {
    const data = event.data;
    if (!data || typeof data !== "object" || data.type !== "projectContext") return;

    const p = data.payload ?? {};
    useProjectStore.getState().set({
      projectPath: p.projectPath ?? p.project_path ?? undefined,
      activeFile: p.activeFile ?? p.active_file ?? undefined,
      cursorLine: p.cursorLine ?? p.cursor_line ?? undefined,
      activeFunction: p.activeFunction ?? p.active_function ?? undefined,
      selectedText: p.selectedText ?? p.selected_text ?? undefined,
    });
  });

  // Tell the host the webview is ready to receive context.
  postToExtension("webviewReady");
}