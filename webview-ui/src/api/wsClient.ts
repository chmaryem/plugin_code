/**
 * Singleton WebSocket client for the webview dashboard.
 *
 * Connects to the backend /ws endpoint, auto-reconnects on drop,
 * and dispatches typed messages to registered handlers.
 *
 * Usage:
 *   const unsub = wsClient.on("history_update", (data) => { ... });
 *   wsClient.connect(backendUrl, accessToken);
 *   // later: unsub() to remove the handler
 */

type MessageHandler = (data: Record<string, unknown>) => void;

const RECONNECT_DELAY_MS = 5_000;

class WsClient {
  private ws: WebSocket | null = null;
  private currentUrl = "";
  private handlers = new Map<string, Set<MessageHandler>>();
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private intentionalClose = false;

  connect(backendHttpUrl: string, token: string): void {
    const wsBase = backendHttpUrl.replace(/^http/, "ws").replace(/\/+$/, "");
    const url = `${wsBase}/ws${token ? `?token=${encodeURIComponent(token)}` : ""}`;

    // Already connected to the same URL
    if (this.currentUrl === url && this.ws?.readyState === WebSocket.OPEN) return;

    this.currentUrl = url;
    this.intentionalClose = false;
    this._open();
  }

  disconnect(): void {
    this.intentionalClose = true;
    this._clearReconnect();
    if (this.ws) {
      this.ws.onclose = null;
      this.ws.close();
      this.ws = null;
    }
  }

  /**
   * Subscribe to a specific message type.
   * Returns an unsubscribe function.
   */
  on(type: string, handler: MessageHandler): () => void {
    if (!this.handlers.has(type)) {
      this.handlers.set(type, new Set());
    }
    this.handlers.get(type)!.add(handler);
    return () => {
      this.handlers.get(type)?.delete(handler);
    };
  }

  get isConnected(): boolean {
    return this.ws?.readyState === WebSocket.OPEN;
  }

  private _open(): void {
    if (!this.currentUrl) return;

    // Close any stale socket without triggering reconnect logic
    if (this.ws) {
      this.ws.onclose = null;
      this.ws.close();
      this.ws = null;
    }

    const ws = new WebSocket(this.currentUrl);
    this.ws = ws;

    ws.onmessage = (evt: MessageEvent) => {
      let data: Record<string, unknown>;
      try {
        data = JSON.parse(evt.data as string) as Record<string, unknown>;
      } catch {
        return;
      }
      const type = typeof data.type === "string" ? data.type : "";
      if (type) {
        this.handlers.get(type)?.forEach((h) => h(data));
      }
    };

    ws.onclose = () => {
      if (this.ws !== ws) return; // already replaced by a newer socket
      this.ws = null;
      if (!this.intentionalClose) {
        this.reconnectTimer = setTimeout(() => this._open(), RECONNECT_DELAY_MS);
      }
    };

    ws.onerror = () => {
      // onclose fires immediately after onerror — let it handle reconnect
    };
  }

  private _clearReconnect(): void {
    if (this.reconnectTimer !== null) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
  }
}

export const wsClient = new WsClient();
