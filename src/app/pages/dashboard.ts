import { Component, inject, signal, computed, OnInit } from "@angular/core";
import { UI } from "../shared/ui";
import { Store, Analytics } from "../core/store";

// Administrator analytics dashboard. Every number here comes from the
// data warehouse (committee_dw), filled by the ETL job, not from the live tables.
@Component({
  standalone: true,
  imports: [...UI],
  styles: [
    `
      .viz-root {
        --series-1: #17665d;
        --series-2: #c5e063;
        --single: #17665d;
        --chart-track: #eef3f0;
        --chart-grid: rgba(83, 117, 111, 0.18);
        --chart-grid-line: rgba(83, 117, 111, 0.12);
      }
      :host-context([data-theme="dark"]) .viz-root {
        --series-1: #4fb5a2;
        --series-2: #c5e063;
        --single: #4fb5a2;
        --chart-track: rgba(255, 255, 255, 0.08);
        --chart-grid: rgba(141, 157, 151, 0.22);
        --chart-grid-line: rgba(141, 157, 151, 0.14);
      }
      .viz-grid {
        display: grid;
        grid-template-columns: repeat(auto-fit, minmax(min(100%, 340px), 1fr));
        gap: 16px;
        margin-top: 16px;
      }
      @media (min-width: 1100px) {
        .viz-grid {
          grid-template-columns: repeat(3, minmax(0, 1fr));
          align-items: stretch;
          grid-template-rows: auto 1fr;
        }
        .viz-grid > .chart-card:nth-child(1) {
          grid-column: 1 / 3;
          grid-row: 1;
        }
        .viz-grid > .chart-card:nth-child(2) {
          grid-column: 1 / 3;
          grid-row: 2;
          display: flex;
          flex-direction: column;
        }
        .viz-grid > .chart-card:nth-child(3) {
          grid-column: 3;
          grid-row: 1 / 3;
        }
        .viz-grid > .chart-card:nth-child(2) .cols {
          height: auto;
          flex: 1;
          min-height: 240px;
        }
      }
      .col:hover {
        z-index: 3;
      }
      .col.labelled .val {
        z-index: 1;
      }
      .xlabels {
        padding-right: 10px;
      }
      .chart-card h2 {
        font-size: 1.15625rem;
        margin: 0 0 2px;
      }
      .chart-card .decision {
        font-size: 0.90625rem;
        color: var(--muted);
        margin: 0 0 14px;
      }
      .hbar {
        display: grid;
        grid-template-columns: minmax(90px, 140px) 1fr 64px;
        align-items: center;
        gap: 8px;
        font-size: 0.90625rem;
        margin: 8px 0;
      }
      .hbar .track {
        height: 12px;
        position: relative;
        background: var(--chart-track);
        border-radius: 999px;
        overflow: hidden;
      }
      .hbar .fill {
        height: 100%;
        border-radius: 999px;
        background: linear-gradient(90deg, #2e8a7e, #17665d);
        min-width: 8px;
      }
      .hbar .val,
      .col .val {
        font-variant-numeric: tabular-nums;
        color: var(--ink);
      }
      .cols {
        display: flex;
        align-items: flex-end;
        gap: 2px;
        height: 190px;
        border-bottom: 1px solid var(--chart-grid);
        padding-top: 18px;
        background: repeating-linear-gradient(to top, transparent 0, transparent 46px, var(--chart-grid-line) 46px, var(--chart-grid-line) 47px);
      }
      .col {
        flex: 1;
        display: flex;
        flex-direction: column;
        align-items: center;
        justify-content: flex-end;
        height: 100%;
        position: relative;
        cursor: default;
      }
      .col .bar {
        width: 62%;
        max-width: 22px;
        background: linear-gradient(to top, #9bbfa9, #2e8a7e);
        border-radius: 999px 999px 4px 4px;
        transition: filter 0.15s ease;
      }
      .col.labelled .bar {
        background: linear-gradient(to top, #17665d, #c5e063);
      }
      .col .val {
        font-size: 0.6875rem;
        font-weight: 650;
        position: absolute;
        top: -18px;
        opacity: 0;
        background: #0f3b36;
        color: #fff;
        padding: 1px 6px;
        border-radius: 999px;
        white-space: nowrap;
        z-index: 2;
      }
      .col:hover .val,
      .col.labelled .val {
        opacity: 1;
      }
      .col:hover .bar {
        filter: brightness(1.2);
      }
      .xlabels {
        display: flex;
        gap: 2px;
        font-size: 0.75rem;
        color: var(--muted);
        margin-top: 6px;
      }
      .xlabels span {
        flex: 1;
        text-align: center;
        white-space: nowrap;
        overflow: visible;
      }
      .xlabels span.skip3 {
        visibility: hidden;
      }
      .group {
        margin: 12px 0;
        font-size: 0.90625rem;
      }
      .group .pair {
        display: grid;
        grid-template-columns: 1fr 52px;
        gap: 6px;
        align-items: center;
        margin: 2px 0;
      }
      .group .seg {
        height: 10px;
        border-radius: 999px;
        min-width: 8px;
      }
      .legend {
        display: flex;
        flex-wrap: wrap;
        gap: 16px;
        font-size: 0.90625rem;
        margin-bottom: 8px;
      }
      .legend i {
        display: inline-block;
        width: 10px;
        height: 10px;
        border-radius: 50%;
        margin-right: 6px;
        vertical-align: -1px;
      }
      table.data {
        width: 100%;
        font-size: 0.90625rem;
        border-collapse: collapse;
      }
      table.data td,
      table.data th {
        text-align: left;
        padding: 4px 6px;
        border-bottom: 1px solid var(--chart-grid);
      }
      table.data td.num {
        text-align: right;
        font-variant-numeric: tabular-nums;
      }
    `,
  ],
  template: `
    <div class="page-heading">
      <div>
        <h1>Analytics dashboard</h1>
        <p>Data warehouse across all school years.</p>
      </div>
    </div>

    <div class="panel">
      <div class="form-grid">
        <label class="field"
          ><span>Committee</span>
          <select [(ngModel)]="committee" (ngModelChange)="load()">
            <option value="">All committees</option>
            @for (c of data()?.committees ?? []; track c) {
              <option [value]="c">{{ c }}</option>
            }
          </select>
        </label>
        <div class="field">
          <span>Warehouse refresh</span>
          <p style="margin: 6px 0 0; font-size: 13px">
            @if (data()?.run; as run) {
              ETL run #{{ run.run_id }} · {{ run.finished_at | manila }} ·
              {{ run.facts_task | number }} task facts,
              {{ run.facts_attendance | number }} attendance facts
            } @else {
              Not loaded yet
            }
          </p>
        </div>
      </div>
    </div>

    @if (error()) {
      <p class="danger-text" role="alert">{{ error() }}</p>
    }
    @if (loading()) {
      <p><ion-spinner name="dots" /> Loading warehouse data…</p>
    }

    @if (data(); as d) {
      <div class="viz-root viz-grid">
        <section class="panel chart-card" aria-labelledby="v1">
          <h2 id="v1">BI-V01 · Tasks by status</h2>
          <p class="decision">
            Decision: how much follow-up work is still open.
          </p>
          @for (s of d.status; track s.status) {
            <div class="hbar" [title]="s.status + ': ' + (s.tasks | number) + ' tasks'">
              <span>{{ s.status }}</span>
              <div class="track">
                <div class="fill" [style.width.%]="pct(s.tasks, maxStatus())"></div>
              </div>
              <span class="val">{{ s.tasks | number }}</span>
            </div>
          }
          <p class="decision" style="margin-top: 10px">
            {{ openShare() }}% of tasks are not finished yet.
          </p>
        </section>

        <section class="panel chart-card" aria-labelledby="v2">
          <h2 id="v2">BI-V02 · Attendance rate by month (%)</h2>
          <p class="decision">
            Decision: which months need reminders or a schedule change.
          </p>
          <div class="cols" role="img" [attr.aria-label]="'Attendance rate per month, lowest ' + lowestMonth()">
            @for (m of d.attendance; track m.month) {
              <div class="col" [class.labelled]="m.month === lowestMonth() || m.month === highestMonth()"
                   [title]="m.month + ': ' + m.rate + '%'">
                <span class="val">{{ m.rate }}%</span>
                <div class="bar" [style.height.%]="m.rate"></div>
              </div>
            }
          </div>
          <div class="xlabels">
            @for (m of d.attendance; track m.month; let i = $index) {
              <span [class.skip3]="i % 3 !== 0">{{ monthLabel(m.month) }}</span>
            }
          </div>
          <p class="decision" style="margin-top: 10px">
            Lowest: {{ lowestMonth() }} · Highest: {{ highestMonth() }}
          </p>
        </section>

        <section class="panel chart-card" aria-labelledby="v3">
          <h2 id="v3">BI-V03 · Backlog per committee (tasks)</h2>
          <p class="decision">
            Decision: where heads should check overdue work and pending reviews first.
          </p>
          <div class="legend">
            <span><i style="background: var(--series-1)"></i>Overdue</span>
            <span><i style="background: var(--series-2)"></i>Awaiting review</span>
          </div>
          @for (b of d.backlog; track b.committee) {
            <div class="group">
              <div>{{ b.committee }}</div>
              <div class="pair" [title]="b.committee + ' overdue: ' + b.overdue">
                <div class="seg" style="background: var(--series-1)" [style.width.%]="pct(b.overdue, maxBacklog())"></div>
                <span class="val">{{ b.overdue | number }}</span>
              </div>
              <div class="pair" [title]="b.committee + ' awaiting review: ' + b.awaiting_review">
                <div class="seg" style="background: var(--series-2)" [style.width.%]="pct(b.awaiting_review, maxBacklog())"></div>
                <span class="val">{{ b.awaiting_review | number }}</span>
              </div>
            </div>
          }
        </section>
      </div>

      <details class="panel space-top">
        <summary style="cursor: pointer; font-weight: 600">Table view</summary>
        <table class="data">
          <tr><th>Committee</th><th>Overdue</th><th>Awaiting review</th></tr>
          @for (b of d.backlog; track b.committee) {
            <tr><td>{{ b.committee }}</td><td class="num">{{ b.overdue }}</td><td class="num">{{ b.awaiting_review }}</td></tr>
          }
        </table>
        <table class="data" style="margin-top: 12px">
          <tr><th>Month</th><th>Attendance rate (%)</th></tr>
          @for (m of d.attendance; track m.month) {
            <tr><td>{{ m.month }}</td><td class="num">{{ m.rate }}</td></tr>
          }
        </table>
      </details>
    }
  `,
})
export class Dashboard implements OnInit {
  store = inject(Store);
  committee = "";
  data = signal<Analytics | null>(null);
  loading = signal(false);
  error = signal("");

  maxStatus = computed(() => Math.max(1, ...(this.data()?.status ?? []).map((s) => s.tasks)));
  maxBacklog = computed(() =>
    Math.max(1, ...(this.data()?.backlog ?? []).flatMap((b) => [b.overdue, b.awaiting_review])),
  );
  openShare = computed(() => {
    const s = this.data()?.status ?? [];
    const total = s.reduce((a, x) => a + x.tasks, 0);
    const open = s.filter((x) => x.status !== "Done").reduce((a, x) => a + x.tasks, 0);
    return total ? Math.round((open / total) * 1000) / 10 : 0;
  });
  private sortedMonths = computed(() => [...(this.data()?.attendance ?? [])].sort((a, b) => a.rate - b.rate));
  lowestMonth = computed(() => this.sortedMonths()[0]?.month ?? "-");
  highestMonth = computed(() => this.sortedMonths().at(-1)?.month ?? "-");

  // "2025-03" -> "Mar 25"
  monthLabel(ym: string): string {
    const [y, m] = ym.split("-").map(Number);
    return new Date(Date.UTC(y, m - 1, 1)).toLocaleString("en-PH", { month: "short", timeZone: "UTC" }) + " " + String(y).slice(2);
  }

  pct(value: number, max: number): number {
    return Math.round((value / max) * 1000) / 10;
  }

  ngOnInit(): void {
    void this.load();
  }

  async load(): Promise<void> {
    this.loading.set(true);
    this.error.set("");
    try {
      this.data.set(await this.store.analytics(this.committee));
    } catch (e) {
      this.error.set(e instanceof Error ? e.message : "Could not load the warehouse.");
    } finally {
      this.loading.set(false);
    }
  }
}
