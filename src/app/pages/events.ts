import { Component, inject } from "@angular/core";
import { Router } from "@angular/router";
import { UI } from "../shared/ui";
import { Store } from "../core/store";
import { uid } from "../core/models";
import type { Event as CommitteeEvent } from "../core/models";
import { fromManilaInput, toManilaInput } from "../core/datetime";
@Component({ standalone: true, imports: [...UI], templateUrl: "./events.html" })
export class Events {
  store = inject(Store);
  router = inject(Router);
  search = "";
  committee = "";
  open = false;
  editing = "";
  title = "";
  start = "";
  end = "";
  committeeId = this.store.committees()[0]?.id || "";
  get filtered() {
    return this.store
      .events()
      .filter(
        (e) =>
          (!this.committee || e.committeeId === this.committee) &&
          e.title.toLowerCase().includes(this.search.toLowerCase()),
      );
  }
  edit(event?: CommitteeEvent) {
    this.editing = event?.id || "";
    this.title = event?.title || "";
    this.committeeId = event?.committeeId || this.store.committees()[0]?.id || "";
    this.start = event ? toManilaInput(event.start) : "";
    this.end = event ? toManilaInput(event.end) : "";
    this.open = true;
  }
  canModify(event: CommitteeEvent) {
    return this.store.user()?.role === "head" &&
      Date.now() < Date.parse(event.start) &&
      !this.store.attendance().some((a) => a.eventId === event.id);
  }
  async remove(event: CommitteeEvent) {
    if (!this.canModify(event) ||
      !confirm(`Delete “${event.title}”? Its QR code will stop working. This cannot be undone.`)) return;
    await this.store.act({ type: "event.delete", id: event.id, revision: event.revision ?? 0 });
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
    const okay = await this.store.act(previous ? {
      type: "event.update", id: previous.id, revision: previous.revision ?? 0,
      title: this.title.trim(), start, end,
    } : {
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
    });
    if (okay) {
      this.open = false;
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
  day(v: string) { return this.fmt(v, { day: "numeric" }); }
  month(v: string) { return this.fmt(v, { month: "short" }); }
  weekday(v: string) { return this.fmt(v, { weekday: "short" }); }
  attended(e: { id: string }) {
    return this.store.attendance().filter((a) => a.eventId === e.id && a.validation === "accepted").length;
  }
  expected(e: { committeeId: string }) {
    return this.store.data().committees.find((c) => c.id === e.committeeId)?.memberIds.length || 0;
  }
}
