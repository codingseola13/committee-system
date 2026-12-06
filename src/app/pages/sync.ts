import { Component, inject } from "@angular/core";
import { UI } from "../shared/ui";
import { Store } from "../core/store";
import { targetOf } from "../core/domain";
@Component({ standalone: true, imports: [...UI], templateUrl: "./sync.html" })
export class SyncPage {
  store = inject(Store);
  targetOf = targetOf;
  get flags() {
    return this.store.data().flags;
  }
  get status(): string {
    if (this.store.syncing()) return "Syncing your work…";
    if (!this.store.online()) return "Working offline.";
    if (!this.store.reachable()) return "Server unavailable.";
    if (this.store.pending().length) return "Waiting to sync changes.";
    return "Up to date.";
  }
  async acknowledge(id: string) {
    await this.store.act({ type: "flag.acknowledge", id });
  }
}
