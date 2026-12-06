import { Component, inject } from "@angular/core";
import { UI } from "../shared/ui";
import { Store } from "../core/store";
@Component({
  standalone: true,
  imports: [...UI],
  template: ` <div class="page-heading">
      <div>
        <h1>
          {{
            store.user()?.role === "member"
              ? "Every time you showed up."
              : "Attendance records"
          }}
        </h1>
        <p>
          {{
            store.user()?.role === "member"
              ? "Your personal attendance history, always within reach."
              : "Traceable QR and manual time-in records."
          }}
        </p>
      </div>
      <div class="head-actions">
        <button class="btn secondary" type="button" [disabled]="!rows.length" (click)="export('csv')"><ion-icon name="download-outline" />CSV</button>
        <button class="btn secondary" type="button" [disabled]="!rows.length" (click)="export('pdf')"><ion-icon name="document-text-outline" />Export PDF</button>
        @if (store.user()?.role === "member") {
          <a class="btn" routerLink="/app/scan"
            ><ion-icon name="scan-outline" />Scan QR</a
          >
        }
      </div>
    </div>
    <div class="filters">
      <ion-searchbar
        placeholder="Search event"
        [value]="search"
        (ionInput)="search = $event.detail.value || ''"
        aria-label="Search attendance"
      /><select [(ngModel)]="method" aria-label="Attendance method">
        <option value="">All methods</option>
        <option value="QR">QR scans</option>
        <option value="manual">Manual entries</option>
      </select>
    </div>
    <div class="panel">
      <div class="table-wrap">
        <table class="data-table stack-table stack-2">
          <thead>
            <tr>
              <th>Event / committee</th>
              @if (store.user()?.role !== "member") {
                <th>Member</th>
              }
              <th>Time-in · Manila</th>
              <th>Method</th>
              <th>Record state</th>
            </tr>
          </thead>
          <tbody>
            @for (a of rows; track a.id) {
              <tr>
                <td>
                  <strong>{{ title(a.eventId) }}</strong
                  ><br /><small class="muted">{{ committee(a.eventId) }}</small>
                </td>
                @if (store.user()?.role !== "member") {
                  <td data-label="Member">{{ store.person(a.userId) }}</td>
                }
                <td data-label="Time-in · Manila">{{ a.timeIn | manila }}</td>
                <td data-label="Method">
                  <span class="badge" [class.warning]="a.method === 'manual'">{{
                    a.method
                  }}</span>
                  @if (a.method === "manual") {
                    <br /><small class="muted"
                      >By {{ store.person(a.enteredBy) }}</small
                    >
                  }
                </td>
                <td data-label="Record state">
                  <span
                    class="badge"
                    [class.success]="
                      !store.pendingAttendance(a.id) &&
                      a.validation === 'accepted'
                    "
                    [class.warning]="
                      store.pendingAttendance(a.id) || a.validation === 'review'
                    "
                    >{{
                      store.pendingAttendance(a.id)
                        ? "Pending sync"
                        : a.validation === "review"
                          ? "Needs review"
                          : "Confirmed"
                    }}</span
                  >
                </td>
              </tr>
            } @empty {
              <tr>
                <td colspan="5">
                  <div class="empty" style="border:0">
                    <ion-icon name="calendar-outline" />
                    <h2>No attendance to show.</h2>
                    <p>Try another filter or scan the QR at your next event.</p>
                  </div>
                </td>
              </tr>
            }
          </tbody>
        </table>
      </div>
    </div>
    <div class="info-note">
      <ion-icon name="information-circle-outline" />Manual entries identify the
      head who recorded them. Pending time-ins are not confirmed until the
      record is synchronized.
    </div>`,
})
export class AttendancePage {
  store = inject(Store);
  search = "";
  method = "";
  title(id: string) {
    return this.store.data().events.find((e) => e.id === id)?.title || "Event";
  }
  committee(id: string) {
    return this.store.committee(
      this.store.data().events.find((e) => e.id === id)?.committeeId || "",
    );
  }
  state(a: { id: string; validation: string }) {
    return this.store.pendingAttendance(a.id)
      ? "Pending sync"
      : a.validation === "review"
        ? "Needs review"
        : "Confirmed";
  }
  async export(type: "pdf" | "csv") {
    const member = this.store.user()?.role === "member";
    const when = (iso: string) =>
      new Date(iso).toLocaleString("en-PH", { timeZone: "Asia/Manila" });
    const rows = this.rows.map((a, i) => ({
      "No.": i + 1,
      Event: this.title(a.eventId),
      Committee: this.committee(a.eventId),
      ...(member ? {} : { Member: this.store.person(a.userId) }),
      "Time-in (Manila)": when(a.timeIn),
      Method: a.method,
      "Entered by": a.method === "manual" ? this.store.person(a.enteredBy) : "",
      "Record state": this.state(a),
    }));
    const who = this.store.user();
    const context = [
      member ? `Member: ${who?.name} (${who?.studentId})` : `Prepared by: ${who?.name} (${who?.studentId})`,
      `Records: ${rows.length}${this.method ? ` | Method filter: ${this.method}` : ""}${this.search ? ` | Search: ${this.search}` : ""}`,
      `Generated: ${new Date().toLocaleString("en-PH", { timeZone: "Asia/Manila" })} (Asia/Manila)`,
      `Pending sync records are not confirmed until the app syncs.`,
    ];
    try {
      const util = await import("../core/export");
      const name = member ? "my-attendance-history" : "attendance-records";
      if (type === "pdf")
        await util.downloadPdf(name, context, rows, member ? "Attendance history" : "Attendance records");
      else
        util.downloadCsv(name, [
          { ...Object.fromEntries(Object.keys(rows[0] || {}).map((k) => [k, ""])), "No.": "", Event: context.join(" | ") },
          ...rows,
        ]);
      this.store.toast("Download requested. Check your browser downloads.");
    } catch {
      this.store.toast("Export failed. Try again or pick the other format.");
    }
  }
  get rows() {
    return this.store
      .attendance()
      .filter(
        (a) =>
          (!this.method || a.method === this.method) &&
          this.title(a.eventId)
            .toLowerCase()
            .includes(this.search.toLowerCase()),
      )
      .sort((a, b) => Date.parse(b.timeIn) - Date.parse(a.timeIn));
  }
}
