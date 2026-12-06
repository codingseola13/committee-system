import { Component, inject } from "@angular/core";
import { ActivatedRoute, Router } from "@angular/router";
import type { Task } from "../core/models";
import { UI } from "../shared/ui";
import { TaskCard } from "../shared/task-card";
import { Store, type AdminTasksPage } from "../core/store";
@Component({
  standalone: true,
  imports: [...UI, TaskCard],
  template: ` <div class="page-heading">
      <div>
        <h1>
          {{ store.user()?.role === "member" ? "My tasks" : store.user()?.role === "admin" ? "All tasks" : "Tasks" }}
        </h1>
        <p>Track assignments, proof submissions, and approvals.</p>
      </div>
      @if (store.user()?.role === "head") {
        <a class="btn" routerLink="/app/tasks/new"
          ><ion-icon name="add-outline" />Assign task</a
        >
      }
    </div>
    <ion-segment
      [value]="status"
      (ionChange)="status = $any($event.detail.value)"
    >
      @for (s of ["All", "Pending", "Ongoing", "Done"]; track s) {
        <ion-segment-button [value]="s"
          ><ion-label>{{ s }}</ion-label></ion-segment-button
        >
      }
    </ion-segment>
    <div class="filters">
      <ion-searchbar
        [value]="search"
        (ionInput)="search = $event.detail.value || ''"
        placeholder="Search tasks"
        aria-label="Search tasks"
      /><select [(ngModel)]="committee" aria-label="Filter committee">
        <option value="">All committees</option>
        @for (c of store.committees(); track c.id) {
          <option [value]="c.id">{{ c.name }}</option>
        }</select
      ><select [(ngModel)]="review" aria-label="Filter review state">
        <option value="">All review states</option>
        @for (
          r of ["Not submitted", "Awaiting review", "Approved", "Returned"];
          track r
        ) {
          <option>{{ r }}</option>
        }
      </select>
    </div>
    <div class="section-title list-toolbar">
      <span class="small muted"
        >{{ filtered.length }} {{ filtered.length === 1 ? "task" : "tasks" }} · nearest due date first</span
      >
      <div class="toolbar-right">
        @if (search || committee || review || status !== "All") {
          <button
            class="text-link icon-button"
            (click)="search = ''; committee = ''; review = ''; status = 'All'"
          >
            Reset filters
          </button>
        }
        <div class="view-toggle" role="group" aria-label="Choose view">
          <button type="button" [class.on]="view === 'list'" [attr.aria-pressed]="view === 'list'" (click)="setView('list')"><ion-icon name="list-outline" />List</button>
          <button type="button" [class.on]="view === 'board'" [attr.aria-pressed]="view === 'board'" (click)="setView('board')"><ion-icon name="grid-outline" />Board</button>
          @if (store.user()?.role === "admin") {
            <button type="button" [class.on]="view === 'all'" [attr.aria-pressed]="view === 'all'" (click)="setView('all')"><ion-icon name="server-outline" />All records</button>
          }
        </div>
      </div>
    </div>
    @if (view === "all" && store.user()?.role === "admin") {
      @if (allData) {
        <div class="stat-tiles report-tiles" style="margin-bottom:14px">
          <div class="tile tile-mint"><span class="tile-badge"><ion-icon name="server-outline" /></span><strong>{{ allData.total | number }}</strong><span class="tile-label">Total records</span><small>Live database workload</small></div>
          <div class="tile tile-sand"><span class="tile-badge"><ion-icon name="time-outline" /></span><strong>{{ allData.summary.pending | number }}</strong><span class="tile-label">Pending</span><small>Not started yet</small></div>
          <div class="tile tile-sky"><span class="tile-badge"><ion-icon name="pulse-outline" /></span><strong>{{ allData.summary.ongoing | number }}</strong><span class="tile-label">Ongoing</span><small>In progress</small></div>
          <div class="tile tile-peach"><span class="tile-badge"><ion-icon name="checkmark-circle-outline" /></span><strong>{{ allData.summary.done | number }}</strong><span class="tile-label">Done</span><small>Completed tasks</small></div>
        </div>
      }
      <div class="panel" style="padding:16px;margin-bottom:14px">
        <div class="filters" style="margin-bottom:10px">
          <ion-searchbar
            [value]="allQ"
            (ionInput)="allQ = $event.detail.value || ''; allPage = 1; fetchAll()"
            placeholder="Search all 15,000+ tasks by title or ID"
            aria-label="Search all tasks"
          />
          <select [(ngModel)]="allStatus" (ngModelChange)="allPage = 1; fetchAll()" aria-label="Filter status">
            <option value="All">All statuses</option>
            <option value="Pending">Pending</option>
            <option value="Ongoing">Ongoing</option>
            <option value="Done">Done</option>
          </select>
          <select [(ngModel)]="allCommittee" (ngModelChange)="allPage = 1; fetchAll()" aria-label="Filter committee">
            <option value="">All committees</option>
            @for (c of allData?.committees || []; track c) {
              <option [value]="c">{{ c }}</option>
            }
          </select>
        </div>
        @if (allError) {
          <div class="info-note"><ion-icon name="cloud-offline-outline" />{{ allError }}</div>
        } @else if (allLoading && !allData) {
          <p class="small muted">Loading task records…</p>
        } @else if (allData) {
          <div class="section-title" style="margin:6px 0 10px">
            <span class="small muted">
              {{ allData.total | number }} total · Pending {{ allData.summary.pending | number }} · Ongoing {{ allData.summary.ongoing | number }} · Done {{ allData.summary.done | number }}
            </span>
            <span class="small muted">Page {{ allData.page | number }} of {{ allData.totalPages | number }}</span>
          </div>
          <div class="table-wrap">
            <table class="task-table">
              <thead><tr><th>ID</th><th>Task</th><th>Committee</th><th>Year</th><th>Assigned to</th><th>Status</th><th>Review</th><th>Due</th></tr></thead>
              <tbody>
                @for (row of allData.items; track row.id) {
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
            <button type="button" class="btn secondary" [disabled]="allData.page <= 1 || allLoading" (click)="goPage(allData.page - 1)">Previous</button>
            <span class="small muted">Showing {{ allData.items.length }} of {{ allData.total | number }}</span>
            <button type="button" class="btn secondary" [disabled]="allData.page >= allData.totalPages || allLoading" (click)="goPage(allData.page + 1)">Next</button>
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
    } @else if (view === "board") {
      <p class="board-hint small muted">Drag a card to the next column to move it forward. Sending work for review needs a proof photo, so that one opens the task.</p>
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
          <table class="task-table">
            <thead><tr>@if (isHead) {<th class="col-check"><input type="checkbox" aria-label="Select all tasks" [checked]="allSelected" (change)="toggleAll($any($event.target).checked)" /></th>}<th class="col-key">Key</th><th class="col-task">Task</th><th class="col-committee">Committee</th><th class="col-assignee">Assigned to</th><th class="col-status">Status</th><th class="col-progress">Progress</th><th class="col-due">Due</th><th class="col-urgency">Urgency</th><th class="col-open"><span class="sr-only">Open</span></th></tr></thead>
            <tbody>
              @for (task of filtered; track task.id) {
                <tr [style.--accent]="color(task.committeeId)" [class.selected]="selected.has(task.id)" (click)="open(task.id)">
                  @if (isHead) {<td class="col-check" (click)="$event.stopPropagation()"><input type="checkbox" [attr.aria-label]="'Select '+task.title" [checked]="selected.has(task.id)" (change)="toggle(task.id)" /></td>}
                  <td class="col-key"><span class="task-key">{{ key(task) }}</span></td>
                  <td class="col-task"><a class="task-link" [routerLink]="['/app/tasks', task.id]">{{ task.title }}</a><span class="task-sub committee-name">{{ store.committee(task.committeeId) }}</span></td>
                  <td class="col-committee"><span class="committee-name">{{ store.committee(task.committeeId) }}</span></td>
                  <td><span class="person"><span class="mini-avatar" [attr.data-tone]="tone(task.assignedTo)">{{ initials(task.assignedTo) }}</span>{{ store.person(task.assignedTo) }}</span></td>
                  <td><span class="pill" [class.pill-green]="task.review === 'Approved'" [class.pill-amber]="task.review === 'Awaiting review'" [class.pill-red]="task.review === 'Returned'" [class.pill-blue]="task.review === 'Not submitted' && task.status === 'Ongoing'">{{ label(task) }}</span></td>
                  <td class="col-progress"><span class="progress-cell"><span class="progress-track"><span [style.width.%]="progress(task)"></span></span><span class="progress-num">{{ progress(task) }}%</span></span></td>
                  <td class="due" [class.late]="late(task)">{{ task.dueDate | manila: "date" }}</td>
                  <td><span class="urgency" [attr.data-u]="urgency(task).k"><ion-icon [name]="urgency(task).k === 'late' ? 'alert-circle-outline' : 'time-outline'" />{{ urgency(task).label }}</span></td>
                  <td class="chev"><ion-icon name="chevron-forward-outline" /></td>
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
export class Tasks {
  store = inject(Store);
  route = inject(ActivatedRoute);
  search = this.route.snapshot.queryParamMap.get("q") || "";
  constructor() {
    // the top-bar search can change ?q= while this page is open
    this.route.queryParamMap.subscribe((m) => {
      if (m.has("q")) this.search = m.get("q") || "";
    });
  }
  status = this.route.snapshot.queryParamMap.get("status") || "All";
  review = this.route.snapshot.queryParamMap.get("review") || "";
  committee = "";
  router = inject(Router);
  view: "list" | "board" | "all" = (localStorage.getItem("committee-task-view") as "list" | "board" | "all") || "list";
  allData: AdminTasksPage | null = null;
  allLoading = false;
  allError = "";
  allQ = "";
  allStatus = "All";
  allCommittee = "";
  allPage = 1;
  setView(v: "list" | "board" | "all") {
    this.view = v;
    if (v === "all" && !this.allData) void this.fetchAll();
  }
  async fetchAll() {
    this.allLoading = true;
    this.allError = "";
    try {
      this.allData = await this.store.adminTasks({
        q: this.allQ,
        status: this.allStatus,
        committee: this.allCommittee,
        page: this.allPage,
        pageSize: 25,
      });
    } catch (e) {
      this.allError = e instanceof Error ? e.message : "Could not load records.";
    } finally {
      this.allLoading = false;
    }
  }
  goPage(p: number) {
    this.allPage = p;
    void this.fetchAll();
  }
  ngDoCheck() {
    localStorage.setItem("committee-task-view", this.view);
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
  urgency(t: Task): { k: string; label: string } {
    if (t.status === "Done") return { k: "done", label: "Finished" };
    const days = Math.ceil((Date.parse(t.dueDate) - Date.now()) / 86400000);
    if (days < 0) return { k: "late", label: "Overdue" };
    if (days <= 2) return { k: "soon", label: "Due soon" };
    return { k: "ok", label: "On schedule" };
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
    return this.store.user()?.role === "head";
  }
  get canEditSel() {
    const t = this.selTasks;
    return this.isHead && t.length === 1 && t[0].review === "Not submitted" && !t[0].proof;
  }
  get canDeleteSel() {
    const t = this.selTasks;
    return this.isHead && t.length > 0 && t.every((x) => x.status === "Pending" && x.review === "Not submitted" && !x.proof);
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
  // which target columns make sense for the card being dragged
  canDrop(target: string): boolean {
    const t = this.dragging;
    if (!t) return false;
    const from = this.colOf(t);
    return (
      (from === "todo" && target === "doing") ||
      (from === "doing" && target === "review") ||
      (from === "review" && (target === "approved" || target === "doing"))
    );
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
      if (role !== "member") return this.store.toast("Only the assigned member can start this task.");
      await this.store.act({ type: "task.start", id: t.id, revision: t.revision });
    } else if (from === "doing" && key === "review") {
      this.store.toast("Add a proof photo to send this task for review.");
      void this.router.navigate(["/app/tasks", t.id]);
    } else if (from === "review" && key === "approved") {
      if (role === "member") return this.store.toast("Only the committee head can approve.");
      await this.store.act({ type: "task.review", id: t.id, revision: t.revision, decision: "Approved", reason: "" });
    } else if (from === "review" && key === "doing") {
      if (role === "member") return this.store.toast("Only the committee head can return a task.");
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
    return this.store
      .tasks()
      .filter(
        (t) =>
          (this.status === "All" || t.status === this.status) &&
          (!this.review || t.review === this.review) &&
          (!this.committee || t.committeeId === this.committee) &&
          t.title.toLowerCase().includes(this.search.toLowerCase()),
      )
      .sort((a, b) => Date.parse(a.dueDate) - Date.parse(b.dueDate));
  }
}
