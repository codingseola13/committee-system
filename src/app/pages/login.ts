import { Component, inject, signal } from "@angular/core";
import { Router } from "@angular/router";
import { UI } from "../shared/ui";
import { Store } from "../core/store";
@Component({ standalone: true, imports: [...UI], templateUrl: "./login.html" })
export class Login {
  store = inject(Store);
  router = inject(Router);
  id = "";
  password = "";
  visible = false;
  busy = signal(false);
  dark = signal(document.documentElement.dataset["theme"] === "dark");
  toggleTheme() {
    const next = !this.dark();
    this.dark.set(next);
    document.documentElement.dataset["theme"] = next ? "dark" : "light";
    localStorage.setItem("theme", next ? "dark" : "light");
  }
  async submit(): Promise<void> {
    if (this.busy()) return;
    this.busy.set(true);
    try {
      if (await this.store.login(this.id, this.password)) {
        await this.router.navigateByUrl("/app/home", { replaceUrl: true });
      }
    } catch {
      this.store.toast("Sign-in could not finish. Please try again.");
    } finally {
      this.busy.set(false);
    }
  }
}
