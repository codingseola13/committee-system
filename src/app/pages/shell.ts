import { Component, HostListener, inject, computed, effect, signal } from "@angular/core";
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
  constructor() {
    effect(() => {
      if (this.store.adminOfflineLocked()) this.notifOpen.set(false);
    });
  }
  toggleNotif() {
    if (this.store.adminOfflineLocked()) return;
    this.notifOpen.set(!this.notifOpen());
  }
  resumeFromSimulatedOffline() {
    this.store.setOffline(false);
    void this.store.sync();
  }
  async logoutAdmin() {
    document.body.classList.add("signing-out");
    try {
      if (await this.store.logout()) {
        await this.router.navigateByUrl("/login", { replaceUrl: true });
      }
    } finally {
      document.body.classList.remove("signing-out");
    }
  }
  closeNotif() {
    this.notifOpen.set(false);
  }
  @HostListener("document:keydown.escape")
  onEscape() {
    if (this.notifOpen()) this.closeNotif();
  }
  openNotif(route: string[]) {
    this.notifOpen.set(false);
    void this.router.navigate(route);
  }
  notifications = computed(() => {
    const isAdmin = this.store.user()?.role === "admin";
    const isHead = this.store.isAnyHead();
    const tasks = this.store.tasks();
    const taskItems = tasks
      .filter((t) =>
        (isAdmin || this.store.isHeadOf(t.committeeId))
          ? t.review === "Awaiting review"
          : t.assignedTo === this.store.sessionId() && t.review === "Returned",
      )
      .map((t) => {
        const isReview = isAdmin || this.store.isHeadOf(t.committeeId);
        return {
          id: "t-" + t.id,
          title: t.title,
          sub: isReview
            ? `${this.store.person(t.assignedTo)} · ${this.store.committee(t.committeeId)}`
            : (t.reason ? `Returned: ${t.reason}` : this.store.committee(t.committeeId)),
          tag: isReview ? "Awaiting review" : "Returned",
          tone: isReview ? "amber" : "red",
          route: ["/app/tasks", t.id],
        };
      });
    const collabItems = (isAdmin || isHead)
      ? this.store
          .collaborations()
          .filter((c) => c.status === "pending" && (isAdmin || this.store.isHeadOf(c.partnerCommitteeId)))
          .map((c) => ({
            id: "c-" + c.id,
            title: `Collaboration request (${c.resourceType})`,
            sub: `${this.store.committee(c.ownerCommitteeId)} → ${this.store.committee(c.partnerCommitteeId)}`,
            tag: "Pending approval",
            tone: "amber",
            route: ["/app/committees"],
          }))
      : [];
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
    return [...taskItems, ...collabItems, ...flagItems].slice(0, 8);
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
    const isAdmin = this.store.user()?.role === "admin";
    const isHead = this.store.isAnyHead();
    const tasks = this.store.tasks();
    const work = tasks.filter((t) =>
      (isAdmin || this.store.isHeadOf(t.committeeId))
        ? t.review === "Awaiting review"
        : t.assignedTo === this.store.sessionId() && t.review === "Returned",
    ).length;
    const pendingCollabs = (isAdmin || isHead)
      ? this.store.collaborations().filter(
          (c) => c.status === "pending" && (isAdmin || this.store.isHeadOf(c.partnerCommitteeId)),
        ).length
      : 0;
    return work + pendingCollabs + this.store.data().flags.filter((f) => !f.acknowledged).length;
  });
  find(text: string) {
    if (this.store.adminOfflineLocked()) return;
    void this.router.navigate(["/app/tasks"], { queryParams: text.trim() ? { q: text.trim() } : {} });
  }
  roleLabel = computed(() => {
    const role = this.store.user()?.role;
    if (role === "member") return "Committee member";
    if (role === "head") return "Committee head";
    return "Administrator";
  });
  taskBadgeCount = computed(() => {
    if (this.store.adminOfflineLocked()) return 0;
    const role = this.store.user()?.role;
    if (role === "admin") {
      return this.store.data().meta?.taskTotals?.total ?? this.store.tasks().length;
    }
    return this.store.tasks().length;
  });
  nav = computed(() => {
    const role = this.store.user()?.role;
    if (role === "admin") {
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
    }
    const isHead = this.store.isAnyHead();
    const isMember = this.store.isAnyMember();
    if (isHead && isMember) {
      return [
        { path: "home", label: "Overview", icon: "grid-outline" },
        { path: "tasks", label: "Tasks", icon: "checkbox-outline" },
        { path: "events", label: "Events", icon: "calendar-outline" },
        { path: "scan", label: "Scan QR", icon: "scan-outline" },
        { path: "attendance", label: "Attendance", icon: "calendar-outline" },
        { path: "reports", label: "Reports", icon: "bar-chart-outline" },
      ];
    }
    if (isHead) {
      return [
        { path: "home", label: "Overview", icon: "grid-outline" },
        { path: "tasks", label: "Tasks", icon: "checkbox-outline" },
        { path: "events", label: "Events", icon: "calendar-outline" },
        { path: "reports", label: "Reports", icon: "bar-chart-outline" },
      ];
    }
    return [
      { path: "home", label: "Home", icon: "grid-outline" },
      { path: "tasks", label: "My tasks", icon: "checkbox-outline" },
      { path: "scan", label: "Scan QR", icon: "scan-outline" },
      { path: "attendance", label: "Attendance", icon: "calendar-outline" },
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
