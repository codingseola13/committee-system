import { Component, input, inject } from "@angular/core";
import { UI } from "./ui";
import type { Task } from "../core/models";
import { Store } from "../core/store";

@Component({
  selector: "app-task-card",
  standalone: true,
  imports: [...UI],
  template: ` <a
    class="task-card"
    [attr.data-state]="stateTone()"
    [routerLink]="['/app/tasks', task().id]"
  >
    <span class="task-symbol" [attr.data-state]="stateTone()">
      <ion-icon [name]="stateIcon()" />
    </span>
    <span class="task-body">
      <strong class="tc-title">{{ task().title }}</strong>
      <span class="task-meta">
        <span class="tc-committee">
          <i class="tc-dot" [style.background]="committeeColor()"></i>
          {{ store.committee(task().committeeId) }}
        </span>
        <span aria-hidden="true">·</span>
        <span class="tc-due" [class.overdue]="isOverdue()">
          <ion-icon name="calendar-outline" />
          {{ task().dueDate | manila: "date" }}
        </span>
        @if (store.user()?.role !== "member") {
          <span aria-hidden="true">·</span>
          <span class="tc-assignee">{{ store.person(task().assignedTo) }}</span>
        }
      </span>
    </span>
    <span class="task-aside">
      @if (store.pendingTask(task().id)) {
        <span class="pending-text">
          <ion-icon name="cloud-upload-outline" /> On device
        </span>
      }
      <span class="tc-status" [attr.data-state]="stateTone()">
        {{ stateLabel() }}
      </span>
      <ion-icon class="tc-go" name="chevron-forward-outline" />
    </span>
  </a>`,
})
export class TaskCard {
  task = input.required<Task>();
  store = inject(Store);

  stateLabel(): string {
    const t = this.task();
    return t.review === "Not submitted" ? t.status : t.review;
  }

  stateTone(): "approved" | "review" | "returned" | "ongoing" | "pending" {
    const t = this.task();
    if (t.review === "Approved") return "approved";
    if (t.review === "Returned") return "returned";
    if (t.review === "Awaiting review") return "review";
    if (t.status === "Ongoing") return "ongoing";
    return "pending";
  }

  stateIcon(): string {
    switch (this.stateTone()) {
      case "approved":
        return "checkmark-circle-outline";
      case "returned":
        return "alert-circle-outline";
      case "review":
        return "eye-outline";
      case "ongoing":
        return "pulse-outline";
      default:
        return "time-outline";
    }
  }

  committeeColor(): string {
    return (
      this.store.data().committees.find((c) => c.id === this.task().committeeId)
        ?.color || "#17665d"
    );
  }

  isOverdue(): boolean {
    const t = this.task();
    if (t.review === "Approved" || t.status === "Done") return false;
    return Date.parse(t.dueDate) < Date.now();
  }
}
