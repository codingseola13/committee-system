// Client-side SSE (fetch + Authorization header, zero tokens in URLs) with
// bounded exponential backoff, scoped Last-Event-ID catch-up, and fallback polling (DEC-03 / FB-01).

export interface SseFrame {
  id?: string;
  event: string;
  data: string;
}

export class SseParser {
  private buffer = "";

  feed(chunk: string): SseFrame[] {
    this.buffer += chunk.replace(/\r\n/g, "\n").replace(/\r/g, "\n");
    const frames: SseFrame[] = [];
    let idx: number;
    while ((idx = this.buffer.indexOf("\n\n")) !== -1) {
      const raw = this.buffer.slice(0, idx);
      this.buffer = this.buffer.slice(idx + 2);
      if (!raw.trim()) continue;
      let id = "";
      let event = "message";
      const dataLines: string[] = [];
      for (const line of raw.split("\n")) {
        if (line.startsWith(":")) continue; // SSE comment / heartbeat
        if (line.startsWith("id:")) id = line.slice(3).trim();
        else if (line.startsWith("event:")) event = line.slice(6).trim();
        else if (line.startsWith("data:")) dataLines.push(line.slice(5).trimStart());
      }
      if (dataLines.length) {
        frames.push({ ...(id ? { id } : {}), event, data: dataLines.join("\n") });
      }
    }
    return frames;
  }
}

export interface LiveSyncOptions {
  streamUrl: () => string;
  getToken: () => string;
  canConnect: () => boolean;
  onInvalidate: () => void;
  onPoll: () => void;
  onReconnect?: () => void;
  onAuthError: (status: 401 | 403, reason?: string, token?: string) => void;
  onConnectedChange?: (connected: boolean) => void;
  fetchImpl?: typeof fetch;
  reconnectMinMs?: number;
  reconnectMaxMs?: number;
  pollIntervalMs?: number;
  debounceMs?: number;
}

export class LiveSyncController {
  private active = false;
  private connected = false;
  private activeToken = "";
  private lastEventId = "";
  private hadConnectionLoss = false;
  private controller: AbortController | null = null;
  private reconnectTimer: ReturnType<typeof setTimeout> | undefined;
  private pollTimer: ReturnType<typeof setInterval> | undefined;
  private debounceTimer: ReturnType<typeof setTimeout> | undefined;
  private reconnectDelay: number;

  private readonly opts: LiveSyncOptions;
  private readonly reconnectMinMs: number;
  private readonly reconnectMaxMs: number;
  private readonly pollIntervalMs: number;
  private readonly debounceMs: number;
  private readonly fetchImpl: typeof fetch;

  constructor(opts: LiveSyncOptions) {
    this.opts = opts;
    this.reconnectMinMs = opts.reconnectMinMs ?? 2_000;
    this.reconnectMaxMs = opts.reconnectMaxMs ?? 30_000;
    this.pollIntervalMs = opts.pollIntervalMs ?? 25_000;
    this.debounceMs = opts.debounceMs ?? 250;
    this.reconnectDelay = this.reconnectMinMs;
    this.fetchImpl = opts.fetchImpl ?? ((...args) => fetch(...args));
  }

  start(): void {
    const token = this.opts.getToken();
    if (!this.opts.canConnect() || !token) {
      this.stop();
      return;
    }
    if (this.active && this.activeToken === token) return;
    if (this.active) this.stop();
    this.active = true;
    this.activeToken = token;
    this.reconnectDelay = this.reconnectMinMs;
    void this.connectLoop();
  }

  syncSession(token: string): void {
    if (!token || !this.opts.canConnect()) {
      this.stop();
      return;
    }
    if (this.active && this.activeToken !== token) {
      this.stop();
    }
    this.start();
  }

  stop(): void {
    this.active = false;
    this.activeToken = "";
    this.lastEventId = "";
    this.hadConnectionLoss = false;
    this.setConnected(false);
    clearTimeout(this.reconnectTimer);
    this.reconnectTimer = undefined;
    clearTimeout(this.debounceTimer);
    this.debounceTimer = undefined;
    this.stopFallbackPolling();
    if (this.controller) {
      this.controller.abort();
      this.controller = null;
    }
  }

  private setConnected(value: boolean): void {
    if (this.connected === value) return;
    this.connected = value;
    this.opts.onConnectedChange?.(value);
  }

  private startFallbackPolling(): void {
    if (this.pollTimer || !this.active || this.pollIntervalMs <= 0) return;
    this.pollTimer = setInterval(() => {
      if (
        !this.active ||
        this.connected ||
        !this.opts.canConnect() ||
        !this.activeToken ||
        this.opts.getToken() !== this.activeToken
      ) {
        return;
      }
      this.opts.onPoll();
    }, this.pollIntervalMs);
  }

  private stopFallbackPolling(): void {
    if (!this.pollTimer) return;
    clearInterval(this.pollTimer);
    this.pollTimer = undefined;
  }

  private scheduleInvalidate(): void {
    const expectedToken = this.activeToken;
    clearTimeout(this.debounceTimer);
    this.debounceTimer = setTimeout(() => {
      this.debounceTimer = undefined;
      if (
        this.active &&
        this.opts.canConnect() &&
        expectedToken &&
        this.opts.getToken() === expectedToken
      ) {
        this.opts.onInvalidate();
      }
    }, this.debounceMs);
  }

  private scheduleReconnect(): void {
    if (!this.active) return;
    this.startFallbackPolling();
    clearTimeout(this.reconnectTimer);
    const delay = this.reconnectDelay;
    this.reconnectDelay = Math.min(this.reconnectDelay * 2, this.reconnectMaxMs);
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = undefined;
      if (this.active) void this.connectLoop();
    }, delay);
  }

  private async connectLoop(): Promise<void> {
    if (!this.active || !this.opts.canConnect()) return;
    const token = this.opts.getToken();
    if (!token || token !== this.activeToken) {
      this.stop();
      return;
    }

    const ctrl = new AbortController();
    this.controller = ctrl;

    try {
      const response = await this.fetchImpl(this.opts.streamUrl(), {
        method: "GET",
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: "text/event-stream",
          ...(this.lastEventId ? { "Last-Event-ID": this.lastEventId } : {}),
        },
        cache: "no-store",
        signal: ctrl.signal,
      });

      if (!this.active || ctrl.signal.aborted || this.activeToken !== token) return;

      if (response.status === 401 || response.status === 403) {
        this.stop();
        this.opts.onAuthError(response.status, undefined, token);
        return;
      }
      if (!response.ok || !response.body) {
        this.hadConnectionLoss = true;
        this.setConnected(false);
        this.scheduleReconnect();
        return;
      }

      const reconnected = this.hadConnectionLoss;
      this.hadConnectionLoss = false;
      this.setConnected(true);
      this.stopFallbackPolling();
      this.reconnectDelay = this.reconnectMinMs;

      // Catch up on any mutations missed while the stream was briefly disconnected.
      if (reconnected) {
        if (this.opts.onReconnect) this.opts.onReconnect();
        else this.scheduleInvalidate();
      }

      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      const parser = new SseParser();

      while (this.active && !ctrl.signal.aborted && this.activeToken === token) {
        const { done, value } = await reader.read();
        if (!this.active || ctrl.signal.aborted || this.activeToken !== token) return;
        if (done) break;
        const frames = parser.feed(decoder.decode(value, { stream: true }));
        for (const frame of frames) {
          if (frame.id) this.lastEventId = frame.id;
          if (frame.event === "invalidate") {
            this.scheduleInvalidate();
          } else if (frame.event === "revoked") {
            let reason = "disabled";
            try {
              reason = JSON.parse(frame.data)?.reason || reason;
            } catch {}
            this.stop();
            this.opts.onAuthError(403, reason, token);
            return;
          }
        }
      }
      if (this.active && !ctrl.signal.aborted && this.activeToken === token) {
        this.hadConnectionLoss = true;
      }
    } catch {
      if (!this.active || ctrl.signal.aborted || this.activeToken !== token) return;
      this.hadConnectionLoss = true;
    } finally {
      if (this.controller === ctrl) this.controller = null;
      this.setConnected(false);
    }

    if (this.active && this.activeToken === token) this.scheduleReconnect();
  }
}
