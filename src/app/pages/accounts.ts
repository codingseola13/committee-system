import { Component, inject } from "@angular/core";
import { UI } from "../shared/ui";
import { Store } from "../core/store";
import { uid } from "../core/models";
import type { Role, User } from "../core/models";
@Component({
  standalone: true,
  imports: [...UI],
  templateUrl: "./accounts.html",
})
export class Accounts {
  store = inject(Store);
  search = "";
  filter = "";
  open = false;
  editing = "";
  name = "";
  studentId = "";
  role: Role = "member";
  active = true;
  get rows() {
    return this.store
      .data()
      .users.filter(
        (u) =>
          (!this.filter || u.role === this.filter) &&
          (u.name + " " + u.studentId)
            .toLowerCase()
            .includes(this.search.toLowerCase()),
      );
  }
  edit(user?: User) {
    this.editing = user?.id || "";
    this.name = user?.name || "";
    this.studentId = user?.studentId || "";
    this.role = user?.role || "member";
    this.active = user?.active ?? true;
    this.open = true;
  }
  async remove() {
    const user = this.store.data().users.find((u) => u.id === this.editing);
    if (!user || !confirm(`Permanently delete “${user.name}”? Only accounts without related history can be deleted.`)) return;
    if (await this.store.act({ type: "user.delete", id: user.id })) this.open = false;
  }
  async save() {
    const old = this.store.data().users.find((u) => u.id === this.editing);
    if (
      await this.store.act({
        type: "user.save",
        user: {
          id: this.editing || uid("user"),
          name: this.name.trim(),
          studentId: this.studentId.trim(),
          role: this.role,
          active: this.active,
          committeeIds: old?.committeeIds || [],
        },
      })
    )
      this.open = false;
  }
  // stable color per person for avatar circles
  tone(userId: string) {
    let h = 0;
    for (const ch of userId) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
    return h % 5;
  }
}
