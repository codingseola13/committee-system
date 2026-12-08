import { Component, inject, signal } from "@angular/core";
import { UI } from "../shared/ui";
import { Store } from "../core/store";
import {
  buildAttendanceReportData,
  type EventAttendanceSummary,
} from "../core/domain";
import type { ExportRow, PdfMetric, PdfSection } from "../core/export";

export type ReportPreset = "summary" | "tasks" | "attendance" | "backlog";

export interface GeneratedReport {
  id: string;
  preset: ReportPreset;
  name: string;
  type: string;
  format: "PDF" | "CSV";
  generatedAt: string;
  generatedBy: string;
  scope: string;
  committee: string;
  from: string;
  to: string;
}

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
  exporting = signal<string>("");
  recent = signal<GeneratedReport[]>([]);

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

  get backlogTasks() {
    const now = Date.now();
    return this.tasks.filter(
      (t) =>
        t.review === "Awaiting review" ||
        t.review === "Returned" ||
        (t.review !== "Approved" && t.status !== "Done" && Date.parse(t.dueDate) < now),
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

  private pendingAttendanceIds(): Set<string> {
    const ids = new Set<string>();
    for (const a of this.store.attendance()) {
      if (this.store.pendingAttendance(a.id)) ids.add(a.id);
    }
    return ids;
  }

  get attendanceReport() {
    const data = this.store.data();
    return buildAttendanceReportData({
      events: this.events,
      committees: data.committees,
      users: data.users,
      attendance: this.store.attendance(),
      pendingAttendanceIds: this.pendingAttendanceIds(),
      formatDate: (iso) => this.fmtDate(iso),
    });
  }

  absentPreview(s: EventAttendanceSummary): string {
    if (!s.finalized || !s.absentMembers.length) return "";
    const names = s.absentMembers.slice(0, 4).map((m) => m.name);
    const extra = s.absentMembers.length - names.length;
    return extra > 0 ? `${names.join(", ")} +${extra} more` : names.join(", ");
  }

  rateClass(s: EventAttendanceSummary): string {
    if (s.rateValue === null) return "";
    if (!s.finalized) return "pill pill-blue";
    if (s.rateValue >= 75) return "pill pill-green";
    if (s.rateValue >= 40) return "pill pill-amber";
    return "pill pill-red";
  }

  private fmtDate(iso: string) {
    return new Intl.DateTimeFormat("en-US", {
      month: "short",
      day: "numeric",
      year: "numeric",
      timeZone: "Asia/Manila",
    }).format(new Date(iso));
  }

  private buildPreset(preset: ReportPreset): {
    file: string;
    heading: string;
    typeLabel: string;
    metrics: PdfMetric[];
    rows: ExportRow[];
    sections?: PdfSection[];
    footnote: string;
  } {
    const att = this.attendanceReport;
    const closedRates = att.summaries
      .filter((s) => s.finalized && s.rateValue !== null)
      .map((s) => s.rateValue as number);
    const avgRate = closedRates.length
      ? `${Math.round(closedRates.reduce((a, b) => a + b, 0) / closedRates.length)}%`
      : "N/A";

    if (preset === "tasks") {
      return {
        file: "committask-task-progress",
        heading: "Task Progress Report",
        typeLabel: "Tasks",
        metrics: [
          { label: "Total tasks", value: this.tasks.length, sub: "In selected range", tone: "neutral" },
          { label: "Ongoing", value: this.count("Ongoing"), sub: "Active work", tone: "teal" },
          { label: "Awaiting review", value: this.reviewed("Awaiting review"), sub: "Needs approval", tone: "amber" },
          { label: "Approved", value: this.reviewed("Approved"), sub: "Completed", tone: "green" },
        ],
        rows: this.tasks.map((t) => ({
          Task: t.title,
          Committee: this.store.committee(t.committeeId),
          Assignee: this.store.person(t.assignedTo),
          Due: this.fmtDate(t.dueDate),
          Status: t.status,
          Review: t.review,
        })),
        footnote:
          "Task totals reflect cached committee records and may include locally queued updates.",
      };
    }

    if (preset === "attendance") {
      const totalPresent = att.summaries.reduce((sum, s) => sum + s.presentCount, 0);
      return {
        file: "committask-event-attendance",
        heading: "Event Attendance & Absence Report",
        typeLabel: "Attendance",
        metrics: [
          {
            label: "Events",
            value: att.summaries.length,
            sub: `${att.closedEventCount} closed`,
            tone: "neutral",
          },
          {
            label: "Present",
            value: totalPresent,
            sub: "Confirmed time-ins",
            tone: "teal",
          },
          {
            label: "Absences",
            value: att.totalFinalizedAbsences,
            sub: att.closedEventCount ? "Closed events only" : "No closed events yet",
            tone: att.totalFinalizedAbsences > 0 ? "red" : "green",
          },
          {
            label: "Closed turnout",
            value: avgRate,
            sub: "Closed events avg",
            tone:
              avgRate === "N/A"
                ? "neutral"
                : parseInt(avgRate, 10) >= 75
                  ? "green"
                  : "amber",
          },
        ],
        rows: att.csvAttendanceRows,
        sections: [
          {
            title: "Event Attendance Overview",
            subtitle:
              "Confirmed QR and manual check-ins vs expected committee members. Absences finalize only after an event closes.",
            rows: att.pdfOverviewRows,
            emptyText: "No events matched the selected filters.",
          },
          {
            title: "Members Who Did Not Time In (Closed Events)",
            subtitle:
              "Finalized absences after event close. Upcoming and open events are excluded.",
            rows: att.absentByEventRows,
            emptyText: att.closedEventCount
              ? "Full attendance across all closed events in this range."
              : "No closed events in this range yet; upcoming and open events do not record absences.",
          },
          {
            title: "Member Attendance Standing (Closed Events)",
            subtitle:
              "Calculated from closed events only; sorted by highest absences first.",
            rows: att.memberStandingRows,
            emptyText:
              "No closed events in this range yet. Member standing updates once an event closes.",
          },
        ],
        footnote:
          "Attendance rate = confirmed valid time-ins divided by current committee members. Absences and member standing are finalized only after an event's attendance window closes; upcoming and open events show live check-ins and are excluded from absence totals and standing. Pending and review-flagged entries are excluded.",
      };
    }

    if (preset === "backlog") {
      const overdue = this.tasks.filter(
        (t) =>
          t.review !== "Approved" &&
          t.status !== "Done" &&
          Date.parse(t.dueDate) < Date.now(),
      ).length;
      return {
        file: "committask-review-backlog",
        heading: "Overdue & Review Backlog",
        typeLabel: "Backlog",
        metrics: [
          { label: "Needs action", value: this.backlogTasks.length, sub: "Open follow-ups", tone: "amber" },
          { label: "Overdue", value: overdue, sub: "Past due date", tone: overdue > 0 ? "red" : "green" },
          { label: "Awaiting review", value: this.reviewed("Awaiting review"), sub: "Proof submitted", tone: "amber" },
          { label: "Returned", value: this.reviewed("Returned"), sub: "Needs revision", tone: "red" },
        ],
        rows: this.backlogTasks.map((t) => ({
          Task: t.title,
          Committee: this.store.committee(t.committeeId),
          Assignee: this.store.person(t.assignedTo),
          Due: this.fmtDate(t.dueDate),
          State:
            t.review === "Not submitted"
              ? Date.parse(t.dueDate) < Date.now()
                ? "Overdue"
                : t.status
              : t.review,
        })),
        footnote:
          "Lists unapproved tasks that are past due, awaiting committee head review, or returned for revision.",
      };
    }

    // Default: Committee Summary Report
    return {
      file: "committask-committee-summary",
      heading: "Committee Summary Report",
      typeLabel: "Summary",
      metrics: [
        { label: "Pending", value: this.count("Pending"), sub: "Not started", tone: "neutral" },
        { label: "Ongoing", value: this.count("Ongoing"), sub: "In progress", tone: "teal" },
        { label: "Approved", value: this.reviewed("Approved"), sub: `${this.tasks.length} total tasks`, tone: "green" },
        {
          label: "Closed turnout",
          value: avgRate,
          sub: `${att.totalFinalizedAbsences} absences across ${att.closedEventCount} closed`,
          tone: avgRate === "N/A" ? "neutral" : parseInt(avgRate, 10) >= 75 ? "green" : "amber",
        },
      ],
      rows: att.csvAttendanceRows,
      sections: [
        {
          title: "Event Attendance Summary",
          subtitle:
            "Turnout per event in the selected range. Absences finalize only after event close.",
          rows: att.pdfOverviewRows,
          emptyText: "No events matched the selected filters.",
        },
        {
          title: "Member Attendance Standing (Closed Events)",
          subtitle:
            "Who attended and who missed closed events in this scope (most absences first).",
          rows: att.memberStandingRows,
          emptyText:
            "No closed events in this range yet. Upcoming and open events are excluded from standing.",
        },
      ],
      footnote:
        "Attendance rate = accepted time-ins / current expected members. Absences and standing count closed events only. Pending and flagged scans excluded. Task counts may include locally queued work.",
    };
  }

  async export(type: "pdf" | "csv", preset: ReportPreset = "summary") {
    if (!this.validRange) {
      this.store.toast("Choose a valid date range.");
      return;
    }
    const key = `${preset}-${type}`;
    this.exporting.set(key);
    try {
      const util = await import("../core/export");
      const built = this.buildPreset(preset);
      const scopeLabel = this.committee
        ? this.store.committee(this.committee)
        : "All accessible committees";
      const rangeLabel =
        this.from || this.to
          ? `${this.from || "Any date"} to ${this.to || "Any date"}`
          : "All dates";
      const nowManila = new Date().toLocaleString("en-PH", {
        timeZone: "Asia/Manila",
        dateStyle: "medium",
        timeStyle: "short",
      });
      const context = [
        `Scope: ${scopeLabel}`,
        `Date range: ${rangeLabel} (Asia/Manila)`,
        `Generated by: ${this.store.user()?.name || "CommitTask"}`,
        `Last sync: ${this.store.lastSync() ? this.fmtDate(this.store.lastSync()!) : "Not yet"} (${this.store.pending().length} pending)`,
      ];

      if (type === "pdf") {
        await util.downloadPdf(built.file, context, built.rows, built.heading, {
          subtitle: `${scopeLabel}  |  Generated ${nowManila} (Manila)`,
          metrics: built.metrics,
          sections: built.sections,
          footnote: built.footnote,
        });
      } else {
        const rows = built.rows.length
          ? built.rows
          : [{ Info: "No records matched the selected filters." }];
        const keys = [...new Set(rows.flatMap((r) => Object.keys(r)))];
        const firstKey = keys[0] || "Report";
        const csvRows: ExportRow[] = [
          {
            ...Object.fromEntries(keys.map((k) => [k, ""])),
            [firstKey]: `${built.heading} | ${context.join(" | ")}`,
          },
          ...rows.map((r) =>
            Object.fromEntries(keys.map((k) => [k, r[k] ?? ""])),
          ),
        ];
        util.downloadCsv(built.file, csvRows);
      }

      const item: GeneratedReport = {
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        preset,
        name: built.heading,
        type: built.typeLabel,
        format: type.toUpperCase() as "PDF" | "CSV",
        generatedAt: nowManila,
        generatedBy: this.store.user()?.name || "Current user",
        scope: scopeLabel,
        committee: this.committee,
        from: this.from,
        to: this.to,
      };
      this.recent.update((list) => [item, ...list].slice(0, 8));
      this.store.toast(`${built.heading} (${item.format}) downloaded.`);
    } catch {
      this.store.toast("Export failed. Try again or select the other format.");
    } finally {
      this.exporting.set("");
    }
  }

  async reExport(item: GeneratedReport) {
    this.committee = item.committee;
    this.from = item.from;
    this.to = item.to;
    await this.export(item.format === "PDF" ? "pdf" : "csv", item.preset);
  }
}
