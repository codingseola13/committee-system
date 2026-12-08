import { Component, inject } from "@angular/core";
import { UI } from "../shared/ui";
import { Store } from "../core/store";
import { uid } from "../core/models";
import type { Collaboration, CommitteeRole } from "../core/models";
import { headsOf } from "../core/domain";
@Component({
  standalone: true,
  imports: [...UI],
  templateUrl: "./committees.html",
})
export class Committees {
  store = inject(Store);
  selected = "";
  addId = "";
  addRole: CommitteeRole = "member";
  creating = false;
  editing = "";
  description = "";
  name = "";
  head = "";
  get committee() {
    return this.store.committees().find((c) => c.id === this.selected);
  }
  get heads() {
    const c = this.committee;
    if (!c) return [];
    const ids = headsOf(c);
    return this.store.data().users.filter((u) => ids.includes(u.id));
  }
  get members() {
    return this.store
      .data()
      .users.filter((u) => this.committee?.memberIds.includes(u.id));
  }
  get eligible() {
    const c = this.committee;
    if (!c) return [];
    const headIds = headsOf(c);
    return this.store
      .data()
      .users.filter(
        (u) =>
          u.role !== "admin" &&
          u.active &&
          !c.memberIds.includes(u.id) &&
          !headIds.includes(u.id),
      );
  }
  get canAssignHeadRole(): boolean {
    return this.store.user()?.role === "admin";
  }
  iconFor(name: string): string {
    const n = name.toLowerCase();
    if (n.includes("event") || n.includes("logistic")) return "calendar-outline";
    if (n.includes("creative") || n.includes("media") || n.includes("publicity")) return "camera-outline";
    if (n.includes("outreach") || n.includes("community")) return "people-circle-outline";
    if (n.includes("finance") || n.includes("budget")) return "bar-chart-outline";
    if (n.includes("doc") || n.includes("secretar")) return "document-text-outline";
    if (n.includes("tech") || n.includes("it")) return "server-outline";
    if (n.includes("reg")) return "qr-code-outline";
    return "albums-outline";
  }
  get collaborations(): Collaboration[] {
    return this.store.collaborations();
  }
  canApproveCollab(c: Collaboration): boolean {
    if (c.status !== "pending") return false;
    if (this.store.user()?.role === "admin") return true;
    return (
      (this.store.isHeadOf(c.partnerCommitteeId) && !c.partnerApprovedBy) ||
      (this.store.isHeadOf(c.ownerCommitteeId) && !c.ownerApprovedBy)
    );
  }
  canManageCollab(c: Collaboration): boolean {
    return (
      this.store.user()?.role === "admin" ||
      this.store.isHeadOf(c.ownerCommitteeId) ||
      this.store.isHeadOf(c.partnerCommitteeId)
    );
  }
  collabResourceTitle(c: Collaboration): string {
    if (c.resourceType === "task") {
      return this.store.task(c.resourceId)?.title || `Task ${c.resourceId}`;
    }
    return this.store.event(c.resourceId)?.title || `Event ${c.resourceId}`;
  }
  collabStatusLabel(status: Collaboration["status"]): string {
    return status[0].toUpperCase() + status.slice(1);
  }
  async respondCollab(c: Collaboration, decision: "approved" | "rejected" | "revoked") {
    await this.store.act({
      type: "collaboration.respond",
      id: c.id,
      revision: c.revision,
      decision,
    });
  }
  async add() {
    const role: CommitteeRole = this.canAssignHeadRole ? this.addRole : "member";
    if (
      this.addId &&
      (await this.store.act({
        type: "membership",
        committeeId: this.selected,
        userId: this.addId,
        add: true,
        role,
      }))
    ) {
      this.addId = "";
      this.addRole = "member";
    }
  }
  async remove(id: string, role: CommitteeRole = "member") {
    const member = this.store.data().users.find((user) => user.id === id);
    const committee = this.committee;
    if (!member || !committee) return;
    if (confirm(
      `Remove ${member.name} (${role}) from ${committee.name}? Existing tasks and attendance will stay in the history.`,
    )) {
      await this.store.act({
        type: "membership",
        committeeId: this.selected,
        userId: id,
        add: false,
        role,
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
