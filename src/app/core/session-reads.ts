// Session-scoped read cancellation and serialized IndexedDB persistence (AUD-17 / QA-SEC-03).
// Keeps in-flight reads tied to their initiating session/token and write epoch so late
// responses or errors after sign-out, account switch, or local writes are discarded.

export interface ReadScope {
  sessionEpoch: number;
  writeEpoch: number;
  userId: string;
  token: string;
  controller: AbortController;
}

export class SessionReadGuard {
  private sessionEpoch = 0;
  private writeEpoch = 0;
  private activeReads = new Set<AbortController>();
  private refreshReads = new Set<AbortController>();

  currentSessionEpoch(): number {
    return this.sessionEpoch;
  }

  currentWriteEpoch(): number {
    return this.writeEpoch;
  }

  beginRefreshRead(userId: string, token: string): ReadScope {
    const controller = new AbortController();
    this.activeReads.add(controller);
    this.refreshReads.add(controller);
    return {
      sessionEpoch: this.sessionEpoch,
      writeEpoch: this.writeEpoch,
      userId,
      token,
      controller,
    };
  }

  beginSessionRead(userId: string, token: string): ReadScope {
    const controller = new AbortController();
    this.activeReads.add(controller);
    return {
      sessionEpoch: this.sessionEpoch,
      writeEpoch: this.writeEpoch,
      userId,
      token,
      controller,
    };
  }

  endRead(scope: ReadScope): void {
    this.activeReads.delete(scope.controller);
    this.refreshReads.delete(scope.controller);
  }

  isRefreshCurrent(scope: ReadScope, currentUserId: string, currentToken: string): boolean {
    return (
      !scope.controller.signal.aborted &&
      scope.sessionEpoch === this.sessionEpoch &&
      scope.writeEpoch === this.writeEpoch &&
      !!scope.userId &&
      scope.userId === currentUserId &&
      !!scope.token &&
      scope.token === currentToken
    );
  }

  isSessionCurrent(scope: ReadScope, currentUserId: string, currentToken: string): boolean {
    return (
      !scope.controller.signal.aborted &&
      scope.sessionEpoch === this.sessionEpoch &&
      !!scope.userId &&
      scope.userId === currentUserId &&
      !!scope.token &&
      scope.token === currentToken
    );
  }

  invalidateWrites(): void {
    this.writeEpoch += 1;
    for (const ctrl of [...this.refreshReads]) {
      this.refreshReads.delete(ctrl);
      this.activeReads.delete(ctrl);
      ctrl.abort();
    }
  }

  invalidateSession(): void {
    this.sessionEpoch += 1;
    this.writeEpoch += 1;
    for (const ctrl of [...this.activeReads]) {
      this.activeReads.delete(ctrl);
      this.refreshReads.delete(ctrl);
      ctrl.abort();
    }
  }
}

// Serializes asynchronous state + storage commits in strict FIFO order so an earlier
// background read cannot finish persisting after a newer logout, login, or write.
export class PersistQueue {
  private tail: Promise<void> = Promise.resolve();

  run<T>(task: () => Promise<T>): Promise<T> {
    const result = this.tail.then(task, task);
    this.tail = result.then(
      () => undefined,
      () => undefined,
    );
    return result;
  }
}
