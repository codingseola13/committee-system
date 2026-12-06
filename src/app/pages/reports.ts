import { Component, inject, signal } from "@angular/core";
import { UI } from "../shared/ui";
import { Store } from "../core/store";
import { attendanceRate } from "../core/domain";
import type { ExportRow } from "../core/export";
@Component({
  standalone: true,
  imports: [...UI],
  templateUrl: "./reports.html",
})
export class Reports {
  store = inject(Store);
  committee = "";
  from = "";
  to = "";
  exporting = signal(false);
  get validRange() {
    return !this.from || !this.to || this.from <= this.to;
  }
  inRange(value: string) {
    const date = new Intl.DateTimeFormat("en-CA", {
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      timeZone: "Asia/Manila",
    }).format(new Date(value));
    return (!this.from || date >= this.from) && (!this.to || date <= this.to);
  }
  get tasks() {
    return this.store
      .tasks()
      .filter(
        (t) =>
          (!this.committee || t.committeeId === this.committee) &&
          this.inRange(t.dueDate),
      );
  }
  count(status: string) {
    return this.tasks.filter((t) => t.status === status).length;
  }
  reviewed(value: string) {
    return this.tasks.filter((t) => t.review === value).length;
  }
  get events() {
    return this.store
      .events()
      .filter(
        (e) =>
          (!this.committee || e.committeeId === this.committee) &&
          this.inRange(e.start),
      );
  }
  records(id: string) {
    return this.store
      .attendance()
      .filter(
        (a) =>
          a.eventId === id &&
          a.validation === "accepted" &&
          !this.store.pendingAttendance(a.id),
      );
  }
  methodCount(id: string, method: string) {
    return this.records(id).filter((a) => a.method === method).length;
  }
  expected(id: string) {
    return (
      this.store.data().committees.find((c) => c.id === id)?.memberIds || []
    );
  }
  rate(eventId: string, committeeId: string) {
    const rate = attendanceRate(
      this.expected(committeeId),
      this.records(eventId),
    );
    return rate === null ? "N/A" : rate + "%";
  }
  get rows(): ExportRow[] {
    return [
      {
        Metric: "Tasks by due date",
        Pending: this.count("Pending"),
        Ongoing: this.count("Ongoing"),
        Done: this.count("Done"),
        Approved: this.reviewed("Approved"),
        "Awaiting review": this.reviewed("Awaiting review"),
        Returned: this.reviewed("Returned"),
      },
      ...this.events.map((e) => ({
        Metric: e.title,
        Committee: this.store.committee(e.committeeId),
        Expected: this.expected(e.committeeId).length,
        Confirmed: this.records(e.id).length,
        QR: this.records(e.id).filter((a) => a.method === "QR").length,
        Manual: this.records(e.id).filter((a) => a.method === "manual").length,
        Rate: this.rate(e.id, e.committeeId),
      })),
    ];
  }
  async export(type: "pdf" | "csv") {
    if (!this.validRange) {
      this.store.toast("Choose a valid date range.");
      return;
    }
    this.exporting.set(true);
    try {
      const util = await import("../core/export");
      const context = [
        `Scope: ${this.committee ? this.store.committee(this.committee) : "All accessible committees"}`,
        `Range: ${this.from || "Any date"} to ${this.to || "Any date"}; timezone Asia/Manila`,
        `Generated: ${new Date().toLocaleString("en-PH", { timeZone: "Asia/Manila" })}`,
        `Cache last synced: ${this.store.lastSync() || "Not yet"}; pending actions: ${this.store.pending().length}`,
        `Attendance: accepted time-ins / current expected members. Pending and flagged scans excluded. Task counts may include locally queued work.`,
      ];
      if (type === "pdf")
        await util.downloadPdf("committee-report", context, this.rows);
      else {
        const keys = [...new Set(this.rows.flatMap((r) => Object.keys(r)))];
        const rows = [
          {
            ...Object.fromEntries(keys.map((k) => [k, ""])),
            Metric: context.join(" | "),
          },
          ...this.rows.map((r) =>
            Object.fromEntries(keys.map((k) => [k, r[k] ?? ""])),
          ),
        ];
        util.downloadCsv("committee-report", rows);
      }
      this.store.toast(
        "Report download requested. Check your browser downloads.",
      );
    } catch {
      this.store.toast("Export failed. Try again or select the other format.");
    } finally {
      this.exporting.set(false);
    }
  }
}
