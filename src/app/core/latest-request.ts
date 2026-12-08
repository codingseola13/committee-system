export interface LatestRequestHooks<T> {
  setLoading: (loading: boolean) => void;
  setError: (error: string) => void;
  setData: (data: T) => void;
}

// Coordinates debounced and immediate async queries so stale responses arriving
// during a debounce window or after a newer filter change can never overwrite UI state.
export class LatestRequestRunner<T> {
  private seq = 0;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private readonly hooks: LatestRequestHooks<T>;
  private readonly defaultError: string;

  constructor(hooks: LatestRequestHooks<T>, defaultError = "Could not load records.") {
    this.hooks = hooks;
    this.defaultError = defaultError;
  }

  invalidate(loading = false): void {
    clearTimeout(this.timer);
    this.timer = undefined;
    this.seq++;
    this.hooks.setError("");
    this.hooks.setLoading(loading);
  }

  schedule(task: () => Promise<T>, delayMs: number): void {
    this.invalidate(true);
    const scheduledSeq = this.seq;
    this.timer = setTimeout(() => {
      this.timer = undefined;
      if (scheduledSeq !== this.seq) return;
      void this.run(task);
    }, delayMs);
  }

  async run(task: () => Promise<T>): Promise<void> {
    clearTimeout(this.timer);
    this.timer = undefined;
    const seq = ++this.seq;
    this.hooks.setLoading(true);
    this.hooks.setError("");
    try {
      const result = await task();
      if (seq !== this.seq) return;
      this.hooks.setData(result);
    } catch (e) {
      if (seq !== this.seq) return;
      this.hooks.setError(e instanceof Error ? e.message : this.defaultError);
    } finally {
      if (seq === this.seq) this.hooks.setLoading(false);
    }
  }

  destroy(): void {
    clearTimeout(this.timer);
    this.timer = undefined;
    this.seq++;
  }
}
