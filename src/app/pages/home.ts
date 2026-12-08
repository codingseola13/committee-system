import { Component, inject, computed } from "@angular/core";
import { UI } from "../shared/ui";
import { TaskCard } from "../shared/task-card";
import { Store } from "../core/store";
@Component({
  standalone: true,
  imports: [...UI, TaskCard],
  templateUrl: "./home.html",
})
export class Home {
  store = inject(Store);
  admin = computed(() => this.store.user()?.role === "admin");
  member = computed(() => this.store.isAnyMember() && !this.store.isAnyHead() && !this.admin());
  // Admin lists are capped, so counts come from the server's SQL totals when available.
  totals = computed(() => (this.admin() ? this.store.data().meta?.taskTotals : undefined));
  count = (pick: (t: { status: string; review: string }) => boolean) => this.store.tasks().filter(pick).length;
  total = computed(() => this.totals()?.total ?? this.store.tasks().length);
  approved = computed(() => this.totals()?.approved ?? this.count((t) => t.review === "Approved"));
  review = computed(() => this.totals()?.awaiting ?? this.count((t) => t.review === "Awaiting review"));
  ongoing = computed(() => this.totals()?.ongoing ?? this.count((t) => t.status === "Ongoing"));
  pending = computed(() => this.totals()?.pending ?? this.count((t) => t.status === "Pending"));
  today = new Intl.DateTimeFormat("en-PH", { weekday: "long", month: "long", day: "numeric", timeZone: "Asia/Manila" }).format(new Date());
  firstName = computed(() => (this.store.user()?.name || "").split(" ")[0]);
  done = computed(() => this.totals()?.done ?? this.count((t) => t.status === "Done"));
  distribution = computed(() => {
    const total = Math.max(this.total(), 1);
    return [
      { label: "In progress", count: this.ongoing(), color: "#2e8a7e" },
      { label: "Done", count: this.done(), color: "#17665d" },
      { label: "Not started", count: this.pending(), color: "#9bbfa9" },
    ].map((s) => ({ ...s, pct: Math.round((s.count / total) * 100) }));
  });
  // Per committee: how many tasks are open, late, or waiting for review.
  workload = computed(() => {
    const now = Date.now();
    return this.store.committees().map((c) => {
      const tasks = this.store.tasks().filter((t) => t.committeeId === c.id);
      const active = tasks.filter((t) => t.status !== "Done").length;
      const overdue = tasks.filter((t) => t.status !== "Done" && Date.parse(t.dueDate) < now).length;
      const waiting = tasks.filter((t) => t.review === "Awaiting review").length;
      return {
        id: c.id, name: c.name, color: c.color, members: c.memberIds.length, active, overdue,
        state: overdue > 0 ? "Behind" : waiting > 0 ? "Needs review" : "On track",
      };
    });
  });
  percent = computed(() =>
    Math.round(
      (this.approved() / Math.max(this.total(), 1)) * 100,
    ),
  );
  highlight = computed(() =>
    this.member()
      ? this.store
          .tasks()
          .filter((t) => t.review !== "Approved")
          .slice(0, 3)
      : [...this.store.tasks()]
          .sort(
            (a, b) =>
              Number(b.review === "Awaiting review") -
              Number(a.review === "Awaiting review"),
          )
          .slice(0, 4),
  );
  events = computed(() =>
    this.store
      .events()
      .filter((e) => Date.parse(e.end) > Date.now())
      .slice(0, 2),
  );
  // ---- planner: two weeks of events, one row per committee
  private key(d: Date | string) {
    return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Manila" }).format(new Date(d));
  }
  plannerDays = computed(() => {
    const todayKey = this.key(new Date());
    const base = new Date(todayKey + "T12:00:00+08:00");
    return Array.from({ length: 14 }, (_, i) => {
      const d = new Date(base.getTime() + (i - 2) * 86400000);
      const dow = new Intl.DateTimeFormat("en", { weekday: "short", timeZone: "Asia/Manila" }).format(d);
      return {
        key: this.key(d),
        dow,
        num: new Intl.DateTimeFormat("en", { day: "numeric", timeZone: "Asia/Manila" }).format(d),
        weekend: dow === "Sat" || dow === "Sun",
        today: this.key(d) === todayKey,
      };
    });
  });
  plannerMonth = computed(() => {
    const d = this.plannerDays();
    const f = (k: string) => new Intl.DateTimeFormat("en", { month: "long", year: "numeric", timeZone: "Asia/Manila" }).format(new Date(k + "T12:00:00+08:00"));
    return f(d[0].key) === f(d[13].key) ? f(d[0].key) : f(d[0].key) + " - " + f(d[13].key);
  });
  planner = computed(() => {
    const days = this.plannerDays();
    const events = this.store.events();
    const tasks = this.store.tasks();
    return this.store.committees().map((c) => ({
      id: c.id,
      name: c.name,
      color: c.color,
      events: events
        .filter((e) => e.committeeId === c.id)
        .map((e) => ({ e, col: days.findIndex((d) => d.key === this.key(e.start)) }))
        .filter((x) => x.col >= 0)
        .map((x) => ({
          id: x.e.id,
          title: x.e.title,
          col: x.col + 1,
          span: Math.min(2, 14 - x.col),
          time: new Intl.DateTimeFormat("en", { hour: "numeric", minute: "2-digit", timeZone: "Asia/Manila" }).format(new Date(x.e.start)),
          status: this.store.eventStatus(x.e),
        })),
      due: days.map((d) => tasks.filter((t) => t.committeeId === c.id && t.status !== "Done" && this.key(t.dueDate) === d.key).length),
    }));
  });
  // bars for the "Task progress" card: share of each committee's tasks approved
  progressBars = computed(() => {
    const bars = this.store.committees().map((c) => {
      const tasks = this.store.tasks().filter((t) => t.committeeId === c.id);
      const pct = tasks.length ? Math.round((tasks.filter((t) => t.review === "Approved").length * 100) / tasks.length) : 0;
      return { id: c.id, name: c.name, short: c.name.split(/[ &]+/)[0], pct };
    });
    const top = Math.max(...bars.map((b) => b.pct), 0);
    return bars.map((b) => ({ ...b, top: b.pct === top && top > 0, scaled: top ? Math.max(8, Math.round((b.pct / top) * 100)) : 8 }));
  });
  day(value: string) {
    return new Intl.DateTimeFormat("en", {
      day: "numeric",
      timeZone: "Asia/Manila",
    }).format(new Date(value));
  }
  // Each committee keeps its own color, used as the accent on its events.
  accent(committeeId: string) {
    return this.store.data().committees.find((c) => c.id === committeeId)?.color || "#17665d";
  }
  weekday(value: string) {
    return new Intl.DateTimeFormat("en", {
      weekday: "short",
      timeZone: "Asia/Manila",
    }).format(new Date(value));
  }
  month(value: string) {
    return new Intl.DateTimeFormat("en", {
      month: "short",
      timeZone: "Asia/Manila",
    }).format(new Date(value));
  }
}
