import { BackendClient } from "../backendClient";

export type ConnectionState = "checking" | "connected" | "offline" | "generating";

export class ConnectionStateManager {
  private _state: ConnectionState = "checking";
  private _prevState: ConnectionState = "checking";
  private _timer?: NodeJS.Timeout;
  private _lastCheck = 0;
  private static readonly MIN_INTERVAL_MS = 14_000;

  constructor(
    private readonly client: BackendClient,
    private readonly onChange: (state: ConnectionState) => void,
  ) {}

  start(): void {
    this._check();
    this._timer = setInterval(() => this._check(), 15_000);
  }

  stop(): void {
    if (this._timer) { clearInterval(this._timer); this._timer = undefined; }
  }

  setGenerating(on: boolean): void {
    if (on) {
      this._prevState = this._state === "generating" ? this._prevState : this._state;
      this._emit("generating");
    } else {
      this._emit(this._prevState === "checking" ? "connected" : this._prevState);
    }
  }

  private async _check(): Promise<void> {
    if (this._state === "generating") { return; }
    const now = Date.now();
    if (now - this._lastCheck < ConnectionStateManager.MIN_INTERVAL_MS) { return; }
    this._lastCheck = now;
    const health = await this.client.checkHealth();
    this._emit(health ? "connected" : "offline");
  }

  private _emit(s: ConnectionState): void {
    if (s !== this._state) {
      this._state = s;
      this.onChange(s);
    }
  }
}
