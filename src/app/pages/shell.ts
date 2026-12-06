import { Component, inject, computed, signal } from "@angular/core";
import { RouterOutlet, Router } from "@angular/router";
import { UI } from "../shared/ui";
import { Store } from "../core/store";
@Component({
  standalone: true,
  imports: [...UI, RouterOutlet],
  templateUrl: "./shell.html",
})
export class Shell {
  store = inject(Store);
  dark = signal(document.documentElement.dataset["theme"] === "dark");
  sidebarCollapsed = signal(localStorage.getItem("committee-sidebar") === "collapsed");
  notifOpen = signal(false);
  toggleNotif() {
    this.notifOpen.set(!this.notifOpen());
  }
  closeNotif() {
    this.notifOpen.set(false);
  }
  openNotif(route: string[]) {
    this.notifOpen.set(false);
    void this.router.navigate(route);
  }
  notifications = computed(() => {
    const role = this.store.user()?.role;
    const tasks = this.store.tasks();
    const taskItems = (role === "member"
      ? tasks.filter((t) => t.review === "Returned")
      : tasks.filter((t) => t.review === "Awaiting review")
    ).map((t) => ({
      id: "t-" + t.id,
      title: t.title,
      sub: role === "member"
        ? (t.reason ? `Returned: ${t.reason}` : this.store.committee(t.committeeId))
        : `${this.store.person(t.assignedTo)} · ${this.store.committee(t.committeeId)}`,
      tag: role === "member" ? "Returned" : "Awaiting review",
      tone: role === "member" ? "red" : "amber",
      route: ["/app/tasks", t.id],
    }));
    const flagItems = this.store.data().flags
      .filter((f) => !f.acknowledged)
      .map((f) => ({
        id: "f-" + f.id,
        title: f.target,
        sub: f.message,
        tag: "Review flag",
        tone: "amber",
        route: ["/app/sync"],
      }));
    return [...taskItems, ...flagItems].slice(0, 8);
  });
  toggleTheme() {
    const next = !this.dark();
    this.dark.set(next);
    document.documentElement.dataset["theme"] = next ? "dark" : "light";
    localStorage.setItem("theme", next ? "dark" : "light");
  }
  toggleSidebar() {
    const next = !this.sidebarCollapsed();
    this.sidebarCollapsed.set(next);
    localStorage.setItem("committee-sidebar", next ? "collapsed" : "expanded");
  }
  router = inject(Router);
  today = new Date().toLocaleDateString("en-PH", {
    weekday: "long",
    month: "long",
    day: "numeric",
    timeZone: "Asia/Manila",
  });
  initials = computed(
    () =>
      this.store
        .user()
        ?.name.split(" ")
        .map((n) => n[0])
        .slice(0, 2)
        .join("") || "",
  );
  // Bell count: reviews waiting (heads/admin) or returned tasks (members), plus unread flags.
  alerts = computed(() => {
    const role = this.store.user()?.role;
    const tasks = this.store.tasks();
    const work = role === "member"
      ? tasks.filter((t) => t.review === "Returned").length
      : tasks.filter((t) => t.review === "Awaiting review").length;
    return work + this.store.data().flags.filter((f) => !f.acknowledged).length;
  });
  find(text: string) {
    void this.router.navigate(["/app/tasks"], { queryParams: text.trim() ? { q: text.trim() } : {} });
  }
  roleLabel = computed(() => {
    const role = this.store.user()?.role;
    if (role === "member") return "Committee member";
    if (role === "head") return "Committee head";
    return "Administrator";
  });
  nav = computed(() => {
    const role = this.store.user()?.role;
    if (role === "member") {
      return [
        { path: "home", label: "Home", icon: "grid-outline" },
        { path: "tasks", label: "My tasks", icon: "checkbox-outline" },
        { path: "scan", label: "Scan QR", icon: "scan-outline" },
        { path: "attendance", label: "Attendance", icon: "calendar-outline" },
      ];
    }
    if (role === "head") {
      return [
        { path: "home", label: "Overview", icon: "grid-outline" },
        { path: "tasks", label: "Tasks", icon: "checkbox-outline" },
        { path: "events", label: "Events", icon: "calendar-outline" },
        { path: "reports", label: "Reports", icon: "bar-chart-outline" },
      ];
    }
    return [
      { path: "home", label: "Dashboard", icon: "grid-outline" },
      { path: "accounts", label: "Accounts", icon: "people-outline" },
      { path: "committees", label: "Committees", icon: "albums-outline" },
      { path: "tasks", label: "All tasks", icon: "checkbox-outline" },
      { path: "events", label: "Events", icon: "calendar-outline" },
      { path: "reports", label: "Reports", icon: "document-text-outline" },
      { path: "analytics", label: "Analytics", icon: "bar-chart-outline" },
      { path: "sync", label: "Audit log", icon: "shield-checkmark-outline" },
    ];
  });
  mobileNav = computed(() => {
    if (this.store.user()?.role !== "admin") {
      return [
        ...this.nav().slice(0, 4),
        { path: "more", label: "More", icon: "ellipsis-horizontal-outline" },
      ];
    }
    const visible = new Set(["home", "accounts", "analytics", "reports"]);
    return [
      ...this.nav().filter((item) => visible.has(item.path)),
      { path: "more", label: "More", icon: "ellipsis-horizontal-outline" },
    ];
  });

}
