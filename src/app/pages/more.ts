import { Component, inject } from "@angular/core";
import { Router } from "@angular/router";
import { UI } from "../shared/ui";
import { Store } from "../core/store";
@Component({ standalone: true, imports: [...UI], templateUrl: "./more.html" })
export class More {
  store = inject(Store);
  router = inject(Router);
  async logout() {
    // hide the shell while the session resets so the sidebar does not flash another role's menu
    document.body.classList.add("signing-out");
    try {
      if (await this.store.logout()) await this.router.navigateByUrl("/login", { replaceUrl: true });
    } finally {
      document.body.classList.remove("signing-out");
    }
  }
  async reset() {
    if (
      confirm(
        "Clear the data saved on this device? Pending work that has not synced will be lost. Records already saved in the database are not affected.",
      )
    ) {
      try {
        await this.store.reset();
        await this.router.navigateByUrl("/login", { replaceUrl: true });
      } catch (error) {
        this.store.toast(error instanceof Error
          ? error.message
          : "Records could not be reset. Check browser storage and try again.");
      }
    }
  }
}
