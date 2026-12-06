import { Component, input, inject } from "@angular/core";
import { UI } from "./ui";
import type { Task } from "../core/models";
import { Store } from "../core/store";
@Component({
  selector: "app-task-card",
  standalone: true,
  imports: [...UI],
  template: ` <a class="task-card" [routerLink]="['/app/tasks', task().id]">
    <span class="task-symbol" [class.done]="task().review === 'Approved'"
      ><ion-icon
        [name]="
          task().review === 'Approved'
            ? 'checkmark-outline'
            : 'document-text-outline'
        "
    /></span>
    <span class="task-body"
      ><span class="eyebrow">{{ store.committee(task().committeeId) }}</span
      ><strong>{{ task().title }}</strong
      ><span class="task-meta"
        >{{ task().dueDate | manila: "date" }} <span>·</span>
        {{
          store.user()?.role === "member"
            ? task().status
            : store.person(task().assignedTo)
        }}</span
      ><span class="task-flags"
        ><span
          class="badge"
          [class.success]="task().review === 'Approved'"
          [class.warning]="
            task().review === 'Returned' || task().review === 'Awaiting review'
          "
          >{{
            task().review === "Not submitted" ? task().status : task().review
          }}</span
        >
        @if (store.pendingTask(task().id)) {
          <span class="pending-text"
            ><ion-icon name="cloud-upload-outline" /> On device</span
          >
        }
      </span></span
    >
    <ion-icon class="muted" name="chevron-forward-outline" />
  </a>`,
})
export class TaskCard {
  task = input.required<Task>();
  store = inject(Store);
}
