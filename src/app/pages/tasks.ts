import { Component, OnDestroy, OnInit, effect, inject, signal } from "@angular/core";
import { takeUntilDestroyed } from "@angular/core/rxjs-interop";
import { ActivatedRoute, Router } from "@angular/router";
import type { Task } from "../core/models";
import { UI } from "../shared/ui";
import { TaskCard } from "../shared/task-card";
import { Store, type AdminTasksPage } from "../core/store";
import { LatestRequestRunner } from "../core/latest-request";
@Component({
  standalone: true,
  imports: [...UI, TaskCard],
  template: ` <div class="page-heading">
      <div>
        <h1>
          {{ store.user()?.role === "member" ? "My tasks" : store.user()?.role === "admin" ? "All tasks" : "Tasks" }}
        </h1>
      </div>
      @if (store.isAnyHead()) {
        <a class="btn" routerLink="/app/tasks/new"
          ><ion-icon name="add-outline" />Assign task</a
        >
      }
    </div>
    @if (isAllView) {
      <div class="filters">
        <ion-searchbar
          [value]="allQ()"
          (ionInput)="onAllSearch($event.detail.value || '')"
          placeholder="Search"
          enterkeyhint="search"
          aria-label="Search all tasks by title or ID"
        /><select
          [ngModel]="allStatus()"
          (ngModelChange)="onAllStatusChange($event)"
          [class.filter-active]="allStatus() !== 'All'"
          aria-label="Filter status"
        >
          <option value="All">All statuses</option>
          <option value="Pending">Pending</option>
          <option value="Ongoing">Ongoing</option>
          <option value="Done">Done</option>
        </select><select
          [ngModel]="allCommittee()"
          (ngModelChange)="onAllCommitteeChange($event)"
          [class.filter-active]="!!allCommittee()"
          aria-label="Filter committee"
        >
          <option value="">All committees</option>
          @for (c of allData()?.committees || []; track c) {
            <option [value]="c">{{ c }}</option>
          }
        </select>
      </div>
    } @else {
      <ion-segment
        [value]="status()"
        (ionChange)="status.set($any($event.detail.value) || 'All')"
      >
        @for (s of ["All", "Pending", "Ongoing", "Done"]; track s) {
          <ion-segment-button [value]="s"
            ><ion-label>{{ s }}</ion-label></ion-segment-button
          >
        }
      </ion-segment>
      <div class="filters">
        <ion-searchbar
          [value]="search()"
          (ionInput)="search.set($event.detail.value || '')"
          placeholder="Search"
          enterkeyhint="search"
          aria-label="Search committee tasks"
        /><select
          [ngModel]="committee()"
          (ngModelChange)="committee.set($event)"
          [class.filter-active]="!!committee()"
          aria-label="Filter committee"
        >
          <option value="">All committees</option>
          @for (c of store.committees(); track c.id) {
            <option [value]="c.id">{{ c.name }}</option>
          }</select
        ><select
          [ngModel]="review()"
          (ngModelChange)="review.set($event)"
          [class.filter-active]="!!review()"
          aria-label="Filter review state"
        >
          <option value="">All review states</option>
          @for (
            r of ["Not submitted", "Awaiting review", "Approved", "Returned"];
            track r
          ) {
            <option>{{ r }}</option>
          }
        </select>
      </div>
    }
    <div class="section-title list-toolbar">
      <span class="small muted">
        @if (isAllView) {
          @if (allData(); as page) {
            {{ page.total | number }} {{ page.total === 1 ? "record" : "records" }} · live database
          } @else {
            Live database workload
          }
        } @else {
          {{ filtered.length }} {{ filtered.length === 1 ? "task" : "tasks" }} · {{ sortSummary }}
        }
      </span>
      <div class="toolbar-right">
        @if (hasActiveFilters) {
          <button
            type="button"
            class="text-link icon-button"
            (click)="resetFilters()"
          >
            Reset filters
          </button>
        }
        <div class="view-toggle" role="group" aria-label="Choose view">
          <button type="button" [class.on]="view() === 'list'" [attr.aria-pressed]="view() === 'list'" (click)="setView('list')"><ion-icon name="list-outline" />List</button>
          <button type="button" [class.on]="view() === 'board'" [attr.aria-pressed]="view() === 'board'" (click)="setView('board')"><ion-icon name="grid-outline" />Board</button>
          @if (store.user()?.role === "admin") {
            <button type="button" [class.on]="view() === 'all'" [attr.aria-pressed]="view() === 'all'" (click)="setView('all')"><ion-icon name="server-outline" />All records</button>
          }
        </div>
      </div>
    </div>
    @if (isAllView) {
      @if (!allError()) {
        @if (allData(); as page) {
          <div class="stat-tiles report-tiles" style="margin-bottom:14px">
            <div class="tile tile-mint"><span class="tile-badge"><ion-icon name="server-outline" /></span><strong>{{ page.total | number }}</strong><span class="tile-label">Total records</span><small>Live database workload</small></div>
            <div class="tile tile-sand"><span class="tile-badge"><ion-icon name="time-outline" /></span><strong>{{ page.summary.pending | number }}</strong><span class="tile-label">Pending</span><small>Not started yet</small></div>
            <div class="tile tile-sky"><span class="tile-badge"><ion-icon name="pulse-outline" /></span><strong>{{ page.summary.ongoing | number }}</strong><span class="tile-label">Ongoing</span><small>In progress</small></div>
            <div class="tile tile-peach"><span class="tile-badge"><ion-icon name="checkmark-circle-outline" /></span><strong>{{ page.summary.done | number }}</strong><span class="tile-label">Done</span><small>Completed tasks</small></div>
          </div>
        }
      }
      <div class="panel" style="padding:16px;margin-bottom:14px">
        @if (allError()) {
          <div class="info-note"><ion-icon name="cloud-offline-outline" />{{ allError() }}</div>
        } @else if (allLoading() && !allData()) {
          <p class="small muted">Loading task records…</p>
        } @else if (allData(); as page) {
          <div class="section-title" style="margin:6px 0 10px">
            <span class="small muted">
              {{ page.total | number }} total · Pending {{ page.summary.pending | number }} · Ongoing {{ page.summary.ongoing | number }} · Done {{ page.summary.done | number }}
            </span>
            <span class="small muted">Page {{ page.page | number }} of {{ page.totalPages | number }}</span>
          </div>
          <div class="table-wrap">
            <table class="task-table all-records-table">
              <thead><tr><th>ID</th><th>Task</th><th>Committee</th><th>Year</th><th>Assigned to</th><th>Status</th><th>Review</th><th>Due</th></tr></thead>
              <tbody>
                @for (row of page.items; track row.id) {
                  <tr>
                    <td><span class="task-key">{{ row.id }}</span></td>
                    <td>{{ row.title }}</td>
                    <td>{{ row.committee }}</td>
                    <td>{{ row.schoolYear }}</td>
                    <td>{{ row.assignee || "Unassigned" }}</td>
                    <td>{{ row.status }}</td>
                    <td>{{ row.review }}</td>
                    <td class="due">{{ row.due | manila: "date" }}</td>
                  </tr>
                } @empty {
                  <tr><td colspan="8" class="small muted">No matching records.</td></tr>
                }
              </tbody>
            </table>
          </div>
          <div class="section-title" style="margin-top:12px">
            <button type="button" class="btn secondary" [disabled]="page.page <= 1 || allLoading()" (click)="goPage(page.page - 1)">Previous</button>
            <span class="small muted">Showing {{ page.items.length }} of {{ page.total | number }}</span>
            <button type="button" class="btn secondary" [disabled]="page.page >= page.totalPages || allLoading()" (click)="goPage(page.page + 1)">Next</button>
          </div>
        }
      </div>
    } @else {
    @if (store.data().meta?.tasksTruncated) {
      <div class="info-note">
        <ion-icon name="information-circle-outline" />Showing the {{ store.tasks().length | number }} most relevant tasks (open work first) out of {{ store.data().meta?.taskTotals?.total | number }}. Use the filters, or open Analytics for full totals.
      </div>
    }
    @if (!filtered.length) {
      <div class="task-list">
        <div class="empty">
          <ion-icon name="checkbox-outline" />
          <h2>No tasks match these filters.</h2>
          <p>Clear the filters, or sync to download your latest assignments.</p>
          <button class="btn secondary" (click)="store.sync()">Sync now</button>
        </div>
      </div>
    } @else if (view() === "board") {
      <p class="board-hint small muted">Drag cards across columns. Moving to review opens proof upload.</p>
      <div class="board">
        @for (col of board; track col.key) {
          <section
            class="board-col"
            [class.drop-ok]="dragging && canDrop(col.key)"
            [class.drop-over]="dragging && over === col.key && canDrop(col.key)"
            [class.drop-no]="dragging && over === col.key && !canDrop(col.key)"
            [attr.aria-label]="col.label"
            [attr.data-k]="col.key"
            (dragover)="onOver($event, col.key)"
            (dragleave)="over = ''"
            (drop)="onDrop($event, col.key)"
          >
            <header><span class="board-dot" [attr.data-k]="col.key"></span>{{ col.label }}<span class="board-count">{{ col.tasks.length }}</span></header>
            @for (task of col.tasks; track task.id) {
              <a
                class="board-card"
                draggable="true"
                [class.dragging]="dragging?.id === task.id"
                [routerLink]="['/app/tasks', task.id]"
                [style.--accent]="color(task.committeeId)"
                (dragstart)="onStart($event, task)"
                (dragend)="onEnd()"
              >
                <span class="board-committee"><i class="bc-dot"></i>{{ store.committee(task.committeeId) }}</span>
                <strong>{{ task.title }}</strong>
                <span class="board-meta"><span class="mini-avatar" [attr.data-tone]="tone(task.assignedTo)">{{ initials(task.assignedTo) }}</span>{{ store.person(task.assignedTo) }}</span>
                <span class="board-due" [class.late]="late(task)"><ion-icon name="calendar-outline" />{{ task.dueDate | manila: "date" }}</span>
              </a>
            } @empty {
              <p class="board-empty">{{ dragging && canDrop(col.key) ? "Drop here" : "Nothing here." }}</p>
            }
          </section>
        }
      </div>
    } @else {
      <div class="panel task-table-wrap">
        <div class="table-wrap">
          <table class="task-table main-task-table">
            <thead><tr>@if (isHead) {<th class="col-check"><input type="checkbox" aria-label="Select all tasks" [checked]="allSelected" (change)="toggleAll($any($event.target).checked)" /></th>}<th class="col-key">Key</th><th class="col-task">Task</th><th class="col-committee">Committee</th><th class="col-assignee">Assigned to</th><th class="col-status">Status</th><th class="col-progress">Progress</th><th class="col-due" [attr.aria-sort]="sortAria('due')"><button type="button" class="th-sort" [class.active]="sortBy()==='due'" (click)="toggleSort('due')">Due<span class="sort-ind" aria-hidden="true">{{ sortGlyph('due') }}</span></button></th><th class="col-urgency" [attr.aria-sort]="sortAria('urgency')"><button type="button" class="th-sort" [class.active]="sortBy()==='urgency'" (click)="toggleSort('urgency')">Urgency<span class="sort-ind" aria-hidden="true">{{ sortGlyph('urgency') }}</span></button></th><th class="col-open"><span class="sr-only">Open</span></th></tr></thead>
            <tbody>
              @for (task of filtered; track task.id) {
                <tr [style.--accent]="color(task.committeeId)" [class.selected]="selected.has(task.id)" (click)="open(task.id)">
                  @if (isHead) {<td class="col-check" (click)="$event.stopPropagation()"><input type="checkbox" [attr.aria-label]="'Select '+task.title" [checked]="selected.has(task.id)" (change)="toggle(task.id)" /></td>}
                  <td class="col-key"><span class="task-key">{{ key(task) }}</span></td>
                  <td class="col-task" [title]="task.title"><a class="task-link" [routerLink]="['/app/tasks', task.id]">{{ task.title }}</a><span class="task-sub committee-name"><span class="cell-ellipsis">{{ store.committee(task.committeeId) }}</span></span></td>
                  <td class="col-committee" [title]="store.committee(task.committeeId)"><span class="committee-name"><span class="cell-ellipsis">{{ store.committee(task.committeeId) }}</span></span></td>
                  <td class="col-assignee" [title]="store.person(task.assignedTo)"><span class="person"><span class="mini-avatar" [attr.data-tone]="tone(task.assignedTo)">{{ initials(task.assignedTo) }}</span><span class="cell-ellipsis">{{ store.person(task.assignedTo) }}</span></span></td>
                  <td class="col-status"><span class="pill" [class.pill-green]="task.review === 'Approved'" [class.pill-amber]="task.review === 'Awaiting review'" [class.pill-red]="task.review === 'Returned'" [class.pill-blue]="task.review === 'Not submitted' && task.status === 'Ongoing'">{{ label(task) }}</span></td>
                  <td class="col-progress"><span class="progress-cell"><span class="progress-track"><span [style.width.%]="progress(task)"></span></span><span class="progress-num">{{ progress(task) }}%</span></span></td>
                  <td class="col-due due" [class.late]="late(task)">{{ task.dueDate | manila: "date" }}</td>
                  <td class="col-urgency"><span class="urgency" [attr.data-u]="urgency(task).k"><ion-icon [name]="urgency(task).k === 'late' ? 'alert-circle-outline' : 'time-outline'" />{{ urgency(task).label }}</span></td>
                  <td class="col-open chev"><ion-icon name="chevron-forward-outline" /></td>
                </tr>
              }
            </tbody>
          </table>
        </div>
      </div>
      @if (selected.size) {
        <div class="select-bar" role="toolbar" aria-label="Selected tasks">
          <button type="button" class="sb-clear" (click)="clear()" aria-label="Clear selection"><ion-icon name="close-outline" /></button>
          <span class="sb-count">{{ selected.size }} {{ selected.size === 1 ? "task" : "tasks" }} selected</span>
          @if (canEditSel) {<button type="button" (click)="editSel()"><ion-icon name="create-outline" />Edit</button>}
          @if (canDeleteSel) {<button type="button" class="sb-del" (click)="deleteSel()"><ion-icon name="trash-outline" />Delete</button>}
        </div>
      }
      <div class="task-list task-cards">
        @for (task of filtered; track task.id) {
          <app-task-card [task]="task" />
        }
      </div>
    }
    }`,
})
export class Tasks implements OnInit, OnDestroy {
  store = inject(Store);
  route = inject(ActivatedRoute);
  router = inject(Router);
  search = signal(this.route.snapshot.queryParamMap.get("q") || "");
  status = signal(this.route.snapshot.queryParamMap.get("status") || "All");
  review = signal(this.route.snapshot.queryParamMap.get("review") || "");
  committee = signal("");
  sortBy = signal<"due" | "urgency" | null>(null);
  sortDir = signal<"asc" | "desc">("asc");
  view = signal<"list" | "board" | "all">(this.initialView());
  allData = signal<AdminTasksPage | null>(null);
  allLoading = signal(false);
  allError = signal("");
  allQ = signal(
    this.view() === "all" && this.store.user()?.role === "admin"
      ? this.route.snapshot.queryParamMap.get("q") || ""
      : "",
  );
  allStatus = signal("All");
  allCommittee = signal("");
  allPage = 1;
  private allRunner = new LatestRequestRunner<AdminTasksPage>({
    setLoading: (loading) => this.allLoading.set(loading),
    setError: (error) => this.allError.set(error),
    setData: (page) => this.allData.set(page),
  });
  private lastLiveVersion = 0;
  constructor() {
    effect(() => {
      const v = this.store.liveVersion();
      if (v > this.lastLiveVersion) {
        this.lastLiveVersion = v;
        if (this.isAllView && this.store.reachable() && !this.allLoading()) {
          void this.fetchAll();
        }
      }
    });
    // Top-bar search and notification popover can update query params while this page stays open.
    this.route.queryParamMap.pipe(takeUntilDestroyed()).subscribe((m) => {
      if (m.has("q")) {
        const nextQ = m.get("q") || "";
        if (this.isAllView) {
          this.allQ.set(nextQ);
          this.allPage = 1;
          void this.fetchAll();
        } else {
          this.search.set(nextQ);
        }
      }
      if (m.has("status")) {
        const nextStatus = m.get("status") || "All";
        if (this.isAllView) {
          this.allStatus.set(nextStatus);
          this.allPage = 1;
          void this.fetchAll();
        } else {
          this.status.set(nextStatus);
        }
      }
      if (m.has("review")) {
        this.review.set(m.get("review") || "");
        if (this.view() === "all") this.setView("list");
      }
    });
  }
  get isAllView(): boolean {
    return this.view() === "all" && this.store.user()?.role === "admin";
  }
  get hasActiveFilters(): boolean {
    if (this.isAllView) {
      return !!(this.allQ() || this.allStatus() !== "All" || this.allCommittee());
    }
    return !!(this.search() || this.committee() || this.review() || this.status() !== "All");
  }
  resetFilters() {
    const clearParams = () => {
      const m = this.route.snapshot.queryParamMap;
      if (m.has("q") || m.has("status") || m.has("review")) {
        void this.router.navigate([], {
          relativeTo: this.route,
          queryParams: {},
          replaceUrl: true,
        });
      }
    };
    if (this.isAllView) {
      this.allQ.set("");
      this.allStatus.set("All");
      this.allCommittee.set("");
      this.allPage = 1;
      clearParams();
      void this.fetchAll();
      return;
    }
    this.search.set("");
    this.committee.set("");
    this.review.set("");
    this.status.set("All");
    clearParams();
  }
  private initialView(): "list" | "board" | "all" {
    const saved = localStorage.getItem("committee-task-view");
    if (saved === "board") return "board";
    if (saved === "all" && this.store.user()?.role === "admin") return "all";
    return "list";
  }
  ngOnInit() {
    if (this.view() === "all" && this.store.user()?.role !== "admin") {
      this.view.set("list");
    } else if (this.isAllView && !this.allData() && !this.allLoading()) {
      void this.fetchAll();
    }
  }
  ngOnDestroy() {
    this.allRunner.destroy();
  }
  setView(v: "list" | "board" | "all") {
    if (v === "all" && this.store.user()?.role !== "admin") return;
    if (v !== "all") this.allRunner.invalidate(false);
    this.view.set(v);
    localStorage.setItem("committee-task-view", v);
    if (v === "all" && !this.allData()) void this.fetchAll();
  }
  onAllSearch(value: string) {
    this.allQ.set(value);
    this.allPage = 1;
    this.allRunner.schedule(() => this.loadAllPage(), 300);
  }
  onAllStatusChange(value: string) {
    this.allStatus.set(value || "All");
    this.allPage = 1;
    void this.fetchAll();
  }
  onAllCommitteeChange(value: string) {
    this.allCommittee.set(value || "");
    this.allPage = 1;
    void this.fetchAll();
  }
  private loadAllPage(): Promise<AdminTasksPage> {
    return this.store.adminTasks({
      q: this.allQ(),
      status: this.allStatus(),
      committee: this.allCommittee(),
      page: this.allPage,
      pageSize: 25,
    });
  }
  fetchAll(): Promise<void> {
    return this.allRunner.run(() => this.loadAllPage());
  }
  goPage(p: number) {
    this.allPage = p;
    void this.fetchAll();
  }
  label(t: Task) {
    return t.review === "Not submitted" ? (t.status === "Pending" ? "Not started" : t.status === "Ongoing" ? "In progress" : "Done") : t.review;
  }
  // How far along the task is, from its status and review state.
  progress(t: Task) {
    if (t.review === "Approved") return 100;
    if (t.review === "Awaiting review") return 90;
    if (t.review === "Returned") return 60;
    if (t.status === "Done") return 80;
    return t.status === "Ongoing" ? 40 : 0;
  }
  late(t: Task) {
    return t.status !== "Done" && Date.parse(t.dueDate) < Date.now();
  }
  color(id: string) {
    return this.store.data().committees.find((c) => c.id === id)?.color || "#17665d";
  }
  initials(userId: string) {
    return this.store.person(userId).split(" ").map((n) => n[0]).slice(0, 2).join("");
  }
  // stable color per person for avatar circles
  tone(userId: string) {
    let h = 0;
    for (const ch of userId) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
    return h % 5;
  }
  open(id: string) {
    void this.router.navigate(["/app/tasks", id]);
  }
  // ---- row selection (list view)
  selected = new Set<string>();
  key(t: Task) {
    return /^t\d+$/i.test(t.id) ? "TSK-" + t.id.replace(/\D/g, "").padStart(2, "0") : "TSK-" + t.id.replace(/[^a-z0-9]/gi, "").slice(-4).toUpperCase();
  }
  urgency(t: Task): { k: string; label: string; rank: number } {
    if (t.status === "Done") return { k: "done", label: "Finished", rank: 3 };
    const days = Math.ceil((Date.parse(t.dueDate) - Date.now()) / 86400000);
    if (days < 0) return { k: "late", label: "Overdue", rank: 0 };
    if (days <= 2) return { k: "soon", label: "Due soon", rank: 1 };
    return { k: "ok", label: "On schedule", rank: 2 };
  }
  toggleSort(key: "due" | "urgency") {
    if (this.sortBy() !== key) {
      this.sortBy.set(key);
      // Due defaults to latest-first on first click (since default view is already earliest-first); Urgency starts most-urgent-first.
      this.sortDir.set(key === "due" ? "desc" : "asc");
      return;
    }
    const firstDir = key === "due" ? "desc" : "asc";
    if (this.sortDir() === firstDir) {
      this.sortDir.set(firstDir === "asc" ? "desc" : "asc");
      return;
    }
    this.sortBy.set(null);
  }
  sortAria(key: "due" | "urgency"): "ascending" | "descending" | "none" {
    if (this.sortBy() !== key) return "none";
    return this.sortDir() === "asc" ? "ascending" : "descending";
  }
  sortGlyph(key: "due" | "urgency"): string {
    if (this.sortBy() !== key) return "↕";
    return this.sortDir() === "asc" ? "↑" : "↓";
  }
  get sortSummary(): string {
    const key = this.sortBy();
    if (key === "due") {
      return this.sortDir() === "desc" ? "latest due date first" : "nearest due date first";
    }
    if (key === "urgency") {
      return this.sortDir() === "asc" ? "most urgent first" : "least urgent first";
    }
    return "nearest due date first";
  }
  get allSelected() {
    const f = this.filtered;
    return f.length > 0 && f.every((t) => this.selected.has(t.id));
  }
  toggle(id: string) {
    this.selected.has(id) ? this.selected.delete(id) : this.selected.add(id);
  }
  toggleAll(on: boolean) {
    this.selected.clear();
    if (on) this.filtered.forEach((t) => this.selected.add(t.id));
  }
  clear() {
    this.selected.clear();
  }
  get selTasks() {
    return this.store.tasks().filter((t) => this.selected.has(t.id));
  }
  get isHead() {
    return this.store.isAnyHead();
  }
  get canEditSel() {
    const t = this.selTasks;
    return t.length === 1 && this.store.isHeadOf(t[0].committeeId) && t[0].review === "Not submitted" && !t[0].proof;
  }
  get canDeleteSel() {
    const t = this.selTasks;
    return t.length > 0 && t.every((x) => this.store.isHeadOf(x.committeeId) && x.status === "Pending" && x.review === "Not submitted" && !x.proof);
  }
  editSel() {
    const t = this.selTasks[0];
    if (t) void this.router.navigate(["/app/tasks", t.id, "edit"]);
  }
  async deleteSel() {
    const list = this.selTasks;
    if (!list.length || !confirm(`Delete ${list.length} ${list.length === 1 ? "task" : "tasks"}? The assignments will be removed permanently. This cannot be undone.`)) return;
    for (const t of list) {
      const fresh = this.store.task(t.id);
      if (fresh && !(await this.store.act({ type: "task.delete", id: fresh.id, revision: fresh.revision }))) break;
    }
    this.selected.clear();
  }
  // ---- drag and drop (moves follow the real task rules)
  dragging: Task | null = null;
  over = "";
  colOf(t: Task): string {
    return t.review === "Approved" ? "approved" : t.review === "Awaiting review" ? "review" : t.status === "Pending" ? "todo" : "doing";
  }
  // Which target columns are valid for both the task state and the current user's committee role.
  canDrop(target: string): boolean {
    const t = this.dragging;
    const role = this.store.user()?.role;
    if (!t || !role || role === "admin") return false;
    const from = this.colOf(t);
    if (from === "todo" && target === "doing") {
      return this.store.isMemberOf(t.committeeId) && t.assignedTo === this.store.sessionId();
    }
    if (from === "doing" && target === "review") {
      return this.store.isMemberOf(t.committeeId) && t.assignedTo === this.store.sessionId();
    }
    if (from === "review" && (target === "approved" || target === "doing")) {
      return this.store.isHeadOf(t.committeeId);
    }
    return false;
  }
  onStart(e: DragEvent, t: Task) {
    this.dragging = t;
    e.dataTransfer?.setData("text/plain", t.id);
    if (e.dataTransfer) e.dataTransfer.effectAllowed = "move";
  }
  onEnd() {
    this.dragging = null;
    this.over = "";
  }
  onOver(e: DragEvent, key: string) {
    if (!this.dragging) return;
    this.over = key;
    if (this.canDrop(key)) e.preventDefault();
  }
  async onDrop(e: DragEvent, key: string) {
    e.preventDefault();
    const t = this.dragging;
    this.onEnd();
    if (!t) return;
    const from = this.colOf(t);
    if (from === key) return;
    const role = this.store.user()?.role;
    if (from === "todo" && key === "doing") {
      if (!this.store.isMemberOf(t.committeeId) || t.assignedTo !== this.store.sessionId()) {
        return this.store.toast("Only the assigned member can start this task.");
      }
      await this.store.act({ type: "task.start", id: t.id, revision: t.revision });
    } else if (from === "doing" && key === "review") {
      if (!this.store.isMemberOf(t.committeeId) || t.assignedTo !== this.store.sessionId()) {
        return this.store.toast("Only the assigned member can submit this task.");
      }
      this.store.toast("Add a proof photo to send this task for review.");
      void this.router.navigate(["/app/tasks", t.id]);
    } else if (from === "review" && key === "approved") {
      if (!this.store.isHeadOf(t.committeeId)) return this.store.toast("Only the committee head can approve.");
      await this.store.act({ type: "task.review", id: t.id, revision: t.revision, decision: "Approved", reason: "" });
    } else if (from === "review" && key === "doing") {
      if (!this.store.isHeadOf(t.committeeId)) return this.store.toast("Only the committee head can return a task.");
      const reason = (window.prompt("Why is this task being returned? (a short note for the member)") || "").trim();
      if (reason.length < 3) return this.store.toast("A short return reason is needed.");
      await this.store.act({ type: "task.review", id: t.id, revision: t.revision, decision: "Returned", reason });
    } else {
      this.store.toast("That move is not allowed. Tasks move forward one step at a time.");
    }
  }
  get board() {
    const cols = [
      { key: "todo", label: "To do", tasks: [] as Task[] },
      { key: "doing", label: "In progress", tasks: [] as Task[] },
      { key: "review", label: "Awaiting review", tasks: [] as Task[] },
      { key: "approved", label: "Approved", tasks: [] as Task[] },
    ];
    for (const t of this.filtered) {
      const k = t.review === "Approved" ? 3 : t.review === "Awaiting review" ? 2 : t.status === "Pending" ? 0 : 1;
      cols[k].tasks.push(t);
    }
    return cols;
  }
  get filtered() {
    const status = this.status();
    const review = this.review();
    const committee = this.committee();
    const q = this.search().toLowerCase();
    const key = this.sortBy();
    const dir = this.sortDir() === "asc" ? 1 : -1;
    return this.store
      .tasks()
      .filter(
        (t) =>
          (status === "All" || t.status === status) &&
          (!review || t.review === review) &&
          (!committee || t.committeeId === committee) &&
          t.title.toLowerCase().includes(q),
      )
      .sort((a, b) => {
        if (key === "urgency") {
          const cmp = (this.urgency(a).rank - this.urgency(b).rank) * dir;
          if (cmp !== 0) return cmp;
        }
        const dueCmp = Date.parse(a.dueDate) - Date.parse(b.dueDate);
        return key === "due" ? dueCmp * dir : dueCmp;
      });
  }
}
