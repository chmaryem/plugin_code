import * as vscode from "vscode";
import { BackendClient } from "../backendClient";
import { CodeAuditorSidebarProvider } from "../sidebar/CodeAuditorSidebarProvider";

/**
 * ChatSidebarProvider — routeur statique léger (nettoyage SMA — Phase 5).
 *
 * Historiquement un WebviewViewProvider complet, mais son `viewType`
 * ("codeAuditorChatSidebar") n'a JAMAIS été enregistré : l'unique UI de chat
 * vivante est `CodeAuditorSidebarProvider` (onglet "chat" du panneau).
 *
 * Seule la méthode statique `show()` restait utilisée — par chatCommands.ts et
 * fixCommands.ts — comme point d'entrée pour ouvrir le chat et y injecter une
 * question (explain/fix d'un diagnostic ou d'une issue watch). Toute l'ancienne
 * implémentation d'instance (~880 lignes de code mort : resolveWebviewView,
 * streaming, historique, HTML…) a été retirée. Elle vivait en double du vrai
 * provider et n'était jamais instanciée (aucun `new ChatSidebarProvider`).
 */
export class ChatSidebarProvider {
  /**
   * Ouvre le panneau Code Auditor, focus l'onglet Chat, et — si `text` est
   * fourni — déclenche une question dans le chat (avec un libellé d'affichage
   * optionnel). Délègue entièrement à `CodeAuditorSidebarProvider`.
   */
  public static show(
    _extensionUri: vscode.Uri,
    _client:       BackendClient,
    text?:         string,
    displayText?:  string,
  ): void {
    vscode.commands.executeCommand("workbench.view.extension.codeAuditorPanel");
    if (text) {
      setTimeout(() => {
        CodeAuditorSidebarProvider.instance?.focusTab("chat");
        CodeAuditorSidebarProvider.instance?.postMessage({
          command:     "triggerAsk",
          text,
          displayText: displayText || text,
        });
      }, 300);
    } else {
      setTimeout(() => CodeAuditorSidebarProvider.instance?.focusTab("chat"), 100);
    }
  }
}
