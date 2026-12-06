import { Component, inject } from "@angular/core";
import { Router, ActivatedRoute } from "@angular/router";
import { UI } from "../shared/ui";
import { Store } from "../core/store";
import { uid } from "../core/models";
import { fromManilaInput, toManilaInput } from "../core/datetime";
@Component({
  standalone: true,
  imports: [...UI],
  template: ` <a class="back-link" routerLink="/app/tasks"
      ><ion-icon name="arrow-back-outline" />Back to tasks</a
    >
    <div class="page-heading">
      <div>
        <h1>{{ editing ? "Edit assignment" : "A clear assignment." }}</h1>
        <p>{{ editing ? "Update an unsubmitted task safely." : "Give a committee member their next step." }}</p>
      </div>
    </div>
    <form class="panel" style="max-width:740px" (ngSubmit)="submit()">
      <label class="field"
        ><span>Committee</span
        ><select
          name="committee"
          [(ngModel)]="committeeId"
          (change)="assignee = ''"
          [disabled]="!!editing"
          required
        >
          <option value="" disabled>Select a committee</option>
          @for (c of store.committees(); track c.id) {
            <option [value]="c.id">{{ c.name }}</option>
          }
        </select></label
      ><label class="field"
        ><span>Task title</span
        ><input
          name="title"
          [(ngModel)]="title"
          maxlength="160"
          required
          placeholder="e.g. Prepare the registration materials"
      /></label>
      <div class="form-grid">
        <label class="field"
          ><span>Assign to</span
          ><select name="assignee" [(ngModel)]="assignee" [disabled]="!!editing && task?.status !== 'Pending'" required>
            <option value="" disabled>Select a member</option>
            @for (u of members; track u.id) {
              <option [value]="u.id">{{ u.name }}</option>
            }
          </select></label
        ><label class="field"
          ><span>Due date and time · Manila</span
          ><input name="due" type="datetime-local" [(ngModel)]="due" required
        /></label>
      </div>
      @if (editing) {
        <div class="info-note">Only tasks without submitted proof may be edited. Reassignment is available before work starts.</div>
      }
      @if (!store.reachable()) {
        <div class="info-note warning">
          <ion-icon name="cloud-upload-outline" />{{editing ? 'Editing requires a connection. Reconnect before saving.' : 'This task will stay on your device until sync. The member cannot see it before then.'}}
        </div>
      }
      @if(editing && !task) {<div class="info-note warning">This task is unavailable. Return to your task list.</div>}
      <div class="form-actions">
        <a class="btn secondary" routerLink="/app/tasks">Cancel</a
        ><button
          class="btn"
          [disabled]="
            store.saving() ||
            store.syncing() ||
            !title.trim() ||
            !assignee ||
            !due || (editing && !task)
          "
        >
          {{ editing ? "Save changes" : "Assign task" }}<ion-icon name="arrow-forward-outline" />
        </button>
      </div>
    </form>`,
})
export class TaskForm {
  store = inject(Store);
  router = inject(Router);
  route = inject(ActivatedRoute);
  editing = this.route.snapshot.paramMap.get("id") || "";
  task = this.editing ? this.store.task(this.editing) : undefined;
  committeeId = this.store.committees()[0]?.id || "";
  title = "";
  assignee = "";
  due = "";
  constructor() {
    if (this.task) {
      this.committeeId = this.task.committeeId;
      this.title = this.task.title;
      this.assignee = this.task.assignedTo;
      this.due = toManilaInput(this.task.dueDate);
    }
  }
  get members() {
    const ids =
      this.store.data().committees.find((c) => c.id === this.committeeId)
        ?.memberIds || [];
    return this.store
      .data()
      .users.filter((u) => ids.includes(u.id) && u.active);
  }
  async submit() {
    if (this.editing && !this.task) {
      this.store.toast("This task is no longer available. Return to your task list.");
      return;
    }
    if (!this.due || !this.assignee || !this.title.trim()) return;
    try {
      const dueDate = fromManilaInput(this.due);
      const command = this.editing && this.task
        ? {
            type: "task.update" as const,
            id: this.task.id,
            revision: this.task.revision,
            title: this.title.trim(),
            dueDate,
            assignedTo: this.assignee,
          }
        : {
            type: "task.create" as const,
            task: {
              id: uid("task"),
              title: this.title.trim(),
              committeeId: this.committeeId,
              assignedTo: this.assignee,
              assignedBy: this.store.sessionId(),
              dueDate,
              status: "Pending" as const,
              review: "Not submitted" as const,
              updatedAt: new Date().toISOString(),
              revision: 0,
            },
          };
      if (await this.store.act(command))
        await this.router.navigateByUrl(this.editing ? `/app/tasks/${this.editing}` : "/app/tasks");
    } catch (error) {
      this.store.toast(error instanceof Error ? error.message : "Invalid due date.");
    }
  }
}
