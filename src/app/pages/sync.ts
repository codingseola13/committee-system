import { Component, inject, signal } from "@angular/core";
import { UI } from "../shared/ui";
import { Store } from "../core/store";
import { targetOf } from "../core/domain";
@Component({ standalone: true, imports: [...UI], templateUrl: "./sync.html" })
export class SyncPage {
  store = inject(Store);
  targetOf = targetOf;
  password = "";
  reauthing = signal(false);
  get flags() {
    return this.store.data().flags;
  }
  get status(): string {
    if (this.store.syncing()) return "Syncing your work…";
    if (!this.store.online()) return "Working offline.";
    if (this.store.needsOnlineSignIn()) return "Sign in online to sync.";
    if (!this.store.reachable()) return "Server unavailable.";
    if (this.store.pending().length) return "Waiting to sync changes.";
    return "Up to date.";
  }
  async reconnect() {
    if (this.reauthing() || !this.password) return;
    this.reauthing.set(true);
    try {
      if (await this.store.reauthenticate(this.password)) {
        this.password = "";
      }
    } finally {
      this.reauthing.set(false);
    }
  }
  async acknowledge(id: string) {
    await this.store.act({ type: "flag.acknowledge", id });
  }
  async dismiss(id: string) {
    await this.store.dismissQueued(id);
  }
}
