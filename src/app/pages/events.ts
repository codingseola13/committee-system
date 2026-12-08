import { Component, ViewChild, inject, signal } from "@angular/core";
import { Router } from "@angular/router";
import { IonModal } from "@ionic/angular";
import { UI } from "../shared/ui";
import { Store } from "../core/store";
import { uid } from "../core/models";
import type { Event as CommitteeEvent } from "../core/models";
import { fromManilaInput, toManilaInput } from "../core/datetime";

interface CalendarCell {
  key: string; // YYYY-MM-DD in Asia/Manila
  day: number;
  inMonth: boolean;
  isToday: boolean;
  isSelected: boolean;
  colors: string[];
  count: number;
}

@Component({ standalone: true, imports: [...UI], templateUrl: "./events.html" })
export class Events {
  @ViewChild(IonModal) modal?: IonModal;
  store = inject(Store);
  router = inject(Router);
  search = "";
  committee = "";
  open = signal(false);
  editing = "";
  title = "";
  start = "";
  end = "";
  committeeId = this.store.headedCommittees()[0]?.id || "";

  // Interactive Month Calendar state (Asia/Manila date keys YYYY-MM-DD)
  private readonly initialManila = this.manilaParts(new Date().toISOString());
  viewYear = signal(this.initialManila.year);
  viewMonth = signal(this.initialManila.month); // 0-indexed
  selectedDate = signal<string>("");

  private manilaDateKey(iso: string): string {
    return new Intl.DateTimeFormat("en-CA", {
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      timeZone: "Asia/Manila",
    }).format(new Date(iso));
  }

  private manilaParts(iso: string): { year: number; month: number; day: number; key: string } {
    const key = this.manilaDateKey(iso);
    const [y, m, d] = key.split("-").map(Number);
    return { year: y, month: m - 1, day: d, key };
  }

  get baseFiltered(): CommitteeEvent[] {
    return this.store
      .events()
      .filter(
        (e) =>
          (!this.committee || e.committeeId === this.committee) &&
          e.title.toLowerCase().includes(this.search.toLowerCase()),
      );
  }

  get filtered(): CommitteeEvent[] {
    const picked = this.selectedDate();
    if (!picked) return this.baseFiltered;
    return this.baseFiltered.filter((e) => this.manilaDateKey(e.start) === picked);
  }

  get timelineGroups(): Array<{
    key: "live" | "upcoming" | "past";
    label: string;
    items: CommitteeEvent[];
  }> {
    const live: CommitteeEvent[] = [];
    const upcoming: CommitteeEvent[] = [];
    const past: CommitteeEvent[] = [];
    for (const e of this.filtered) {
      const st = this.store.eventStatus(e);
      if (st === "Open now") live.push(e);
      else if (st === "Upcoming") upcoming.push(e);
      else past.push(e);
    }
    live.sort((a, b) => Date.parse(a.start) - Date.parse(b.start));
    upcoming.sort((a, b) => Date.parse(a.start) - Date.parse(b.start));
    past.sort((a, b) => Date.parse(b.start) - Date.parse(a.start));
    const groups: Array<{ key: "live" | "upcoming" | "past"; label: string; items: CommitteeEvent[] }> = [];
    if (live.length) groups.push({ key: "live", label: "Happening now", items: live });
    if (upcoming.length) groups.push({ key: "upcoming", label: "Upcoming", items: upcoming });
    if (past.length) groups.push({ key: "past", label: "Past events", items: past });
    return groups;
  }

  get monthLabel(): string {
    return new Intl.DateTimeFormat("en-US", {
      month: "long",
      year: "numeric",
    }).format(new Date(this.viewYear(), this.viewMonth(), 1));
  }

  get selectedDateLabel(): string {
    const key = this.selectedDate();
    if (!key) return "";
    const [y, m, d] = key.split("-").map(Number);
    return new Intl.DateTimeFormat("en-US", {
      month: "short",
      day: "numeric",
      year: "numeric",
    }).format(new Date(y, m - 1, d));
  }

  get monthEventCount(): number {
    const prefix = `${this.viewYear()}-${String(this.viewMonth() + 1).padStart(2, "0")}-`;
    return this.baseFiltered.filter((e) => this.manilaDateKey(e.start).startsWith(prefix)).length;
  }

  get calendarCells(): CalendarCell[] {
    const y = this.viewYear();
    const m = this.viewMonth();
    const todayKey = this.manilaDateKey(new Date().toISOString());
    const selected = this.selectedDate();

    const byDate = new Map<string, string[]>();
    for (const e of this.baseFiltered) {
      const k = this.manilaDateKey(e.start);
      const list = byDate.get(k) || [];
      const c = this.color(e.committeeId);
      if (!list.includes(c)) list.push(c);
      byDate.set(k, list);
    }

    const firstDow = (new Date(y, m, 1).getDay() + 6) % 7; // Mon=0 .. Sun=6
    const daysInMonth = new Date(y, m + 1, 0).getDate();
    const prevDays = new Date(y, m, 0).getDate();
    const cells: CalendarCell[] = [];

    const makeKey = (yr: number, mo: number, dy: number) =>
      `${yr}-${String(mo + 1).padStart(2, "0")}-${String(dy).padStart(2, "0")}`;

    for (let i = firstDow - 1; i >= 0; i--) {
      const dy = prevDays - i;
      const dt = new Date(y, m - 1, dy);
      const key = makeKey(dt.getFullYear(), dt.getMonth(), dt.getDate());
      const cols = byDate.get(key) || [];
      cells.push({
        key,
        day: dy,
        inMonth: false,
        isToday: key === todayKey,
        isSelected: key === selected,
        colors: cols.slice(0, 3),
        count: cols.length,
      });
    }
    for (let dy = 1; dy <= daysInMonth; dy++) {
      const key = makeKey(y, m, dy);
      const cols = byDate.get(key) || [];
      cells.push({
        key,
        day: dy,
        inMonth: true,
        isToday: key === todayKey,
        isSelected: key === selected,
        colors: cols.slice(0, 3),
        count: cols.length,
      });
    }
    const remainder = cells.length % 7 === 0 ? 0 : 7 - (cells.length % 7);
    for (let dy = 1; dy <= remainder; dy++) {
      const dt = new Date(y, m + 1, dy);
      const key = makeKey(dt.getFullYear(), dt.getMonth(), dt.getDate());
      const cols = byDate.get(key) || [];
      cells.push({
        key,
        day: dy,
        inMonth: false,
        isToday: key === todayKey,
        isSelected: key === selected,
        colors: cols.slice(0, 3),
        count: cols.length,
      });
    }
    return cells;
  }

  prevMonth() {
    const m = this.viewMonth();
    if (m === 0) {
      this.viewYear.update((y) => y - 1);
      this.viewMonth.set(11);
    } else {
      this.viewMonth.set(m - 1);
    }
  }

  nextMonth() {
    const m = this.viewMonth();
    if (m === 11) {
      this.viewYear.update((y) => y + 1);
      this.viewMonth.set(0);
    } else {
      this.viewMonth.set(m + 1);
    }
  }

  goToday() {
    const p = this.manilaParts(new Date().toISOString());
    this.viewYear.set(p.year);
    this.viewMonth.set(p.month);
    this.selectedDate.set("");
  }

  pickDate(cell: CalendarCell) {
    if (this.selectedDate() === cell.key) {
      this.selectedDate.set("");
      return;
    }
    this.selectedDate.set(cell.key);
    if (!cell.inMonth) {
      const [y, m] = cell.key.split("-").map(Number);
      this.viewYear.set(y);
      this.viewMonth.set(m - 1);
    }
  }

  edit(event?: CommitteeEvent) {
    this.editing = event?.id || "";
    this.title = event?.title || "";
    this.committeeId = event?.committeeId || this.store.headedCommittees()[0]?.id || "";
    this.start = event ? toManilaInput(event.start) : "";
    this.end = event ? toManilaInput(event.end) : "";
    this.open.set(true);
  }

  canModify(event: CommitteeEvent) {
    return (
      this.store.isHeadOf(event.committeeId) &&
      !this.store.pendingEvent(event.id) &&
      Date.now() < Date.parse(event.start) &&
      !this.store.attendance().some((a) => a.eventId === event.id) &&
      !this.store.pendingOfflineAttendance().some((p) => p.eventId === event.id)
    );
  }

  async remove(event: CommitteeEvent) {
    if (
      !this.canModify(event) ||
      !confirm(`Delete “${event.title}”? Its QR code will stop working. This cannot be undone.`)
    )
      return;
    await this.store.act({ type: "event.delete", id: event.id, revision: event.revision ?? 0 });
  }

  get minStart(): string {
    return toManilaInput(new Date().toISOString());
  }

  get scheduleError(): string {
    if (!this.start || !this.end) return "";
    try {
      const start = Date.parse(fromManilaInput(this.start));
      const end = Date.parse(fromManilaInput(this.end));
      if (end <= start) return "The closing time must be later than the opening time.";
      if (start <= Date.now()) return "The event must start in the future.";
    } catch {
      return "Choose valid Manila dates and times.";
    }
    return "";
  }

  async save() {
    if (!this.start || !this.end || !this.title.trim()) return;
    if (this.scheduleError) {
      this.store.toast(this.scheduleError);
      return;
    }
    try {
      const id = uid("event");
      const start = fromManilaInput(this.start);
      const end = fromManilaInput(this.end);
      const previous = this.store.event(this.editing);
      if (this.editing && !previous) throw new Error("Event no longer available. Refresh the list.");
      const okay = await this.store.act(
        previous
          ? {
              type: "event.update",
              id: previous.id,
              revision: previous.revision ?? 0,
              title: this.title.trim(),
              start,
              end,
            }
          : {
              type: "event.create",
              event: {
                id,
                title: this.title.trim(),
                committeeId: this.committeeId,
                date: start,
                start,
                end,
                qrToken: uid("qr"),
                createdBy: this.store.sessionId(),
              },
            },
      );
      if (okay) {
        this.open.set(false);
        await this.modal?.dismiss().catch(() => undefined);
        if (!previous) await this.router.navigateByUrl("/app/events/" + id);
      }
    } catch (error) {
      this.store.toast(error instanceof Error ? error.message : "Invalid date or time.");
    }
  }

  color(id: string) {
    return this.store.data().committees.find((c) => c.id === id)?.color || "#17665d";
  }

  private fmt(value: string, o: Intl.DateTimeFormatOptions) {
    return new Intl.DateTimeFormat("en", { ...o, timeZone: "Asia/Manila" }).format(new Date(value));
  }

  day(v: string) {
    return this.fmt(v, { day: "numeric" });
  }

  month(v: string) {
    return this.fmt(v, { month: "short" });
  }

  weekday(v: string) {
    return this.fmt(v, { weekday: "short" });
  }

  attended(e: { id: string }) {
    return this.store.attendance().filter((a) => a.eventId === e.id && a.validation === "accepted").length;
  }

  expected(e: { committeeId: string }) {
    return this.store.data().committees.find((c) => c.id === e.committeeId)?.memberIds.length || 0;
  }
}
