import { Component, computed, inject, signal } from "@angular/core";
import { UI } from "../shared/ui";
import { Store } from "../core/store";
import { uid } from "../core/models";
import type { Role, User } from "../core/models";

type AccountSortKey = "active" | "memberships";

@Component({
  standalone: true,
  imports: [...UI],
  templateUrl: "./accounts.html",
})
export class Accounts {
  store = inject(Store);
  search = "";
  filter = "";
  sortBy = signal<AccountSortKey | null>(null);
  sortDir = signal<"asc" | "desc">("asc");
  open = signal(false);
  editing = signal("");
  name = "";
  idPrefix = signal("2026-");
  idDigits = signal("");
  role = signal<Role>("member");
  active = true;
  startingCommitteeId = "";
  idTouched = false;
  createdBanner = signal<{
    name: string;
    studentId: string;
    roleLabel: string;
    committeeName: string;
  } | null>(null);
  copied = signal(false);

  toggleSort(key: AccountSortKey) {
    if (this.sortBy() !== key) {
      this.sortBy.set(key);
      // Account state starts Active-first (asc); Memberships starts Most-first (desc).
      this.sortDir.set(key === "memberships" ? "desc" : "asc");
      return;
    }
    const firstDir = key === "memberships" ? "desc" : "asc";
    if (this.sortDir() === firstDir) {
      this.sortDir.set(firstDir === "asc" ? "desc" : "asc");
      return;
    }
    this.sortBy.set(null);
  }

  sortAria(key: AccountSortKey): "ascending" | "descending" | "none" {
    if (this.sortBy() !== key) return "none";
    return this.sortDir() === "asc" ? "ascending" : "descending";
  }

  sortGlyph(key: AccountSortKey): string {
    if (this.sortBy() !== key) return "↕";
    return this.sortDir() === "asc" ? "↑" : "↓";
  }

  committeeNames(user: User): string {
    const names = [...new Set(user.committeeIds)].map((id) => this.store.committee(id));
    if (names.length <= 2) return names.join(", ");
    return `${names.slice(0, 2).join(", ")} +${names.length - 2} more`;
  }

  get rows() {
    const filtered = this.store
      .data()
      .users.filter(
        (u) =>
          (!this.filter || u.role === this.filter) &&
          (u.name + " " + u.studentId)
            .toLowerCase()
            .includes(this.search.toLowerCase()),
      );
    const key = this.sortBy();
    if (!key) return filtered;
    const dir = this.sortDir() === "asc" ? 1 : -1;
    return [...filtered].sort((a, b) => {
      let cmp = 0;
      if (key === "active") {
        // asc: Active (1) before Inactive (0) -> compare (b.active - a.active)
        cmp = (Number(b.active) - Number(a.active)) * dir;
      } else {
        cmp = (a.committeeIds.length - b.committeeIds.length) * dir;
      }
      return cmp !== 0 ? cmp : a.name.localeCompare(b.name);
    });
  }

  rolePrefix(role: Role = this.role()): string {
    if (role === "head") return "FAC-";
    if (role === "admin") return "ADM-";
    const year = new Date().getFullYear();
    return `${year}-`;
  }

  studentId = computed(() => {
    const digits = this.idDigits().trim();
    return digits ? `${this.idPrefix()}${digits}` : "";
  });

  // First lowest free IDs in the active prefix (not yet taken by any saved account).
  lowestFreeIds = computed(() => {
    const users = this.store.data().users;
    const prefix = this.idPrefix() || this.rolePrefix(this.role());
    const taken = new Set(users.map((u) => u.studentId.trim().toLowerCase()));
    const free: string[] = [];
    for (let n = 1; n <= 9999 && free.length < 6; n++) {
      const candidate = `${prefix}${String(n).padStart(3, "0")}`;
      if (!taken.has(candidate.toLowerCase())) {
        free.push(candidate);
      }
    }
    return free;
  });

  // Always show 3 fresh available IDs, rotating past whichever ID is currently entered in the box.
  suggestedIds = computed(() => {
    const current = this.studentId().trim().toLowerCase();
    return this.lowestFreeIds()
      .filter((id) => id.toLowerCase() !== current)
      .slice(0, 3);
  });

  nextSuggestedDigits = computed(() => {
    const first = this.lowestFreeIds()[0] || "";
    const parts = first.split("-");
    return parts[1] || "013";
  });

  idError = computed(() => {
    const digits = this.idDigits().trim();
    if (!digits) return "";
    if (!/^\d+$/.test(digits)) {
      return "Numbers only (0-9). Letters and symbols are not allowed.";
    }
    if (digits.length < 3 || digits.length > 4) {
      return `Enter 3 or 4 digits (for example ${this.nextSuggestedDigits()}).`;
    }
    if (Number(digits) <= 0) {
      return "ID number must be between 001 and 9999.";
    }
    return "";
  });

  takenBy = computed<User | null>(() => {
    const clean = this.studentId().trim().toLowerCase();
    if (!clean || this.idError()) return null;
    const editingId = this.editing();
    return (
      this.store
        .data()
        .users.find(
          (u) => u.id !== editingId && u.studentId.trim().toLowerCase() === clean,
        ) || null
    );
  });

  get sameNameUser(): User | null {
    const clean = this.name.trim().toLowerCase();
    if (!clean) return null;
    const editingId = this.editing();
    return (
      this.store
        .data()
        .users.find(
          (u) => u.id !== editingId && u.name.trim().toLowerCase() === clean,
        ) || null
    );
  }

  onRoleChange(nextRole: Role) {
    const changed = nextRole !== this.role();
    this.role.set(nextRole);
    if (nextRole === "admin") this.startingCommitteeId = "";
    this.idPrefix.set(this.rolePrefix(nextRole));
    if (!this.editing() && (changed || !this.idTouched)) {
      this.idTouched = false;
      this.applySuggested(this.lowestFreeIds()[0] || "");
    }
  }

  onIdKeydown(event: KeyboardEvent) {
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    const allowed = [
      "Backspace",
      "Delete",
      "Tab",
      "ArrowLeft",
      "ArrowRight",
      "Home",
      "End",
      "Enter",
    ];
    if (allowed.includes(event.key)) return;
    if (!/^[0-9]$/.test(event.key)) {
      event.preventDefault();
    }
  }

  onIdDigitsInput(event: Event) {
    const input = event.target as HTMLInputElement;
    const digitsOnly = (input.value || "").replace(/\D+/g, "").slice(0, 4);
    if (input.value !== digitsOnly) input.value = digitsOnly;
    this.idDigits.set(digitsOnly);
    this.idTouched = true;
  }

  private applySuggested(fullId: string) {
    const m = fullId.match(/^([A-Z0-9]+-)(\d+)$/i);
    if (m) {
      this.idPrefix.set(m[1].toUpperCase());
      this.idDigits.set(m[2]);
    } else {
      this.idDigits.set("");
    }
  }

  pickId(id: string) {
    this.applySuggested(id);
    this.idTouched = true;
  }

  async copyCreatedId() {
    const info = this.createdBanner();
    if (!info) return;
    const text = `${info.name} (${info.roleLabel}) · ID: ${info.studentId}`;
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      // Clipboard may be unavailable in restricted contexts; fall back silently.
    }
    this.copied.set(true);
    setTimeout(() => this.copied.set(false), 2500);
  }

  edit(user?: User) {
    this.editing.set(user?.id || "");
    this.name = user?.name || "";
    this.role.set(user?.role || "member");
    this.active = user?.active ?? true;
    this.startingCommitteeId = "";
    this.idTouched = !!user;
    if (user) {
      const m = user.studentId.trim().match(/^([A-Za-z0-9]+-)(\d+)$/);
      if (m) {
        this.idPrefix.set(m[1].toUpperCase());
        this.idDigits.set(m[2].slice(0, 4));
      } else {
        this.idPrefix.set(this.rolePrefix(user.role));
        this.idDigits.set(user.studentId.replace(/\D+/g, "").slice(0, 4));
      }
    } else {
      this.idPrefix.set(this.rolePrefix(this.role()));
      this.applySuggested(this.lowestFreeIds()[0] || "");
    }
    this.open.set(true);
  }

  async remove() {
    const user = this.store.data().users.find((u) => u.id === this.editing());
    if (!user || !confirm(`Permanently delete “${user.name}”? Only accounts without related history can be deleted.`)) return;
    if (await this.store.act({ type: "user.delete", id: user.id })) this.open.set(false);
  }

  async save() {
    if (this.idError() || this.takenBy() || !this.studentId()) return;
    const editingId = this.editing();
    const isNew = !editingId;
    const old = this.store.data().users.find((u) => u.id === editingId);
    const id = editingId || uid("user");
    const cleanName = this.name.trim();
    const cleanStudentId = this.studentId().trim();
    const currentRole = this.role();
    const saved = await this.store.act({
      type: "user.save",
      user: {
        id,
        name: cleanName,
        studentId: cleanStudentId,
        role: currentRole,
        active: this.active,
        committeeIds: old?.committeeIds || [],
      },
    });
    if (!saved) return;

    let committeeName = "";
    if (isNew && this.active && currentRole !== "admin" && this.startingCommitteeId) {
      const assigned = await this.store.act({
        type: "membership",
        committeeId: this.startingCommitteeId,
        userId: id,
        add: true,
        role: currentRole === "head" ? "head" : "member",
      });
      if (assigned) committeeName = this.store.committee(this.startingCommitteeId);
    }

    if (isNew) {
      this.copied.set(false);
      this.createdBanner.set({
        name: cleanName,
        studentId: cleanStudentId,
        roleLabel:
          currentRole === "head"
            ? "Committee head"
            : currentRole === "admin"
              ? "Administrator"
              : "Member",
        committeeName,
      });
    }
    this.open.set(false);
  }

  // stable color per person for avatar circles
  tone(userId: string) {
    let h = 0;
    for (const ch of userId) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
    return h % 5;
  }
}
