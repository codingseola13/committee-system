import { Component, inject } from "@angular/core";
import { UI } from "../shared/ui";
import { Store } from "../core/store";
import { uid } from "../core/models";
@Component({
  standalone: true,
  imports: [...UI],
  templateUrl: "./committees.html",
})
export class Committees {
  store = inject(Store);
  selected = "";
  addId = "";
  creating = false;
  editing = "";
  description = "";
  name = "";
  head = "";
  get committee() {
    return this.store.committees().find((c) => c.id === this.selected);
  }
  get members() {
    return this.store
      .data()
      .users.filter((u) => this.committee?.memberIds.includes(u.id));
  }
  get eligible() {
    return this.store
      .data()
      .users.filter(
        (u) =>
          u.role === "member" &&
          u.active &&
          !this.committee?.memberIds.includes(u.id),
      );
  }
  async add() {
    if (
      this.addId &&
      (await this.store.act({
        type: "membership",
        committeeId: this.selected,
        userId: this.addId,
        add: true,
      }))
    )
      this.addId = "";
  }
  async remove(id: string) {
    const member = this.store.data().users.find((user) => user.id === id);
    const committee = this.committee;
    if (!member || !committee) return;
    if (confirm(
      `Remove ${member.name} from ${committee.name}? Existing tasks and attendance will stay in the history.`,
    )) {
      await this.store.act({
        type: "membership",
        committeeId: this.selected,
        userId: id,
        add: false,
      });
    }
  }
  edit(id = "") {
    const c = this.store.committees().find((item) => item.id === id);
    this.editing = id;
    this.name = c?.name || "";
    this.description = c?.description || "";
    this.head = c?.headId || "";
    this.creating = true;
  }
  async deleteCommittee(id: string) {
    const committee = this.store.committees().find((item) => item.id === id);
    if (!committee || !confirm(`Delete “${committee.name}”? Only empty committees without tasks or events may be deleted.`)) return;
    await this.store.act({ type: "committee.delete", id, revision: committee.revision ?? 0 });
  }
  async create() {
    if (
      await this.store.act(this.editing ? {
        type: "committee.update", id: this.editing,
        revision: this.store.committees().find((c) => c.id === this.editing)?.revision ?? 0,
        name: this.name.trim(), description: this.description.trim(),
      } : {
        type: "committee.create",
        committee: {
          id: uid("committee"),
          name: this.name.trim(),
          headId: this.head,
          memberIds: [],
          description: this.description.trim(),
          color: "#17665d",
        },
      })
    ) {
      this.creating = false;
      this.editing = "";
      this.name = "";
      this.description = "";
      this.head = "";
    }
  }
  progress(committeeId: string) {
    const tasks = this.store.tasks().filter((t) => t.committeeId === committeeId);
    const approved = tasks.filter((t) => t.review === "Approved").length;
    return { total: tasks.length, approved, open: tasks.filter((t) => t.status !== "Done").length,
      pct: tasks.length ? Math.round((approved / tasks.length) * 100) : 0 };
  }
  // stable color per person for avatar circles
  tone(userId: string) {
    let h = 0;
    for (const ch of userId) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
    return h % 5;
  }
  initials(userId: string) {
    return this.store.person(userId).split(" ").map((n) => n[0]).slice(0, 2).join("");
  }
}
