import { Component, inject, signal, effect } from "@angular/core";
import { takeUntilDestroyed } from "@angular/core/rxjs-interop";
import { ActivatedRoute } from "@angular/router";
import { UI } from "../shared/ui";
import { Store } from "../core/store";
import { attendanceRate } from "../core/domain";
import { encodeEventQr } from "../core/qr-payload";
import { uid } from "../core/models";
import type { Collaboration } from "../core/models";
@Component({
  standalone: true,
  imports: [...UI],
  templateUrl: "./event-detail.html",
})
export class EventDetail {
  store = inject(Store);
  route = inject(ActivatedRoute);
  id = signal(this.route.snapshot.paramMap.get("id") || "");
  qr = signal("");
  qrPayload = signal("");
  qrPresentOpen = signal(false);
  manual = signal(false);
  studentId = "";
  search = "";
  partnerCommitteeId = "";
  collabNote = "";
  constructor() {
    this.route.paramMap.pipe(takeUntilDestroyed()).subscribe((params) => {
      const next = params.get("id") || "";
      if (next !== this.id()) {
        this.id.set(next);
        this.qr.set("");
        this.qrPayload.set("");
        this.qrPresentOpen.set(false);
        this.manual.set(false);
        this.studentId = "";
        this.search = "";
        this.partnerCommitteeId = "";
        this.collabNote = "";
      }
    });
    effect((onCleanup) => {
      const current = this.event;
      const encoded = current ? encodeEventQr(current) : "";
      this.qrPayload.set(encoded);
      let cancelled = false;
      onCleanup(() => { cancelled = true; });
      if (!encoded) {
        this.qr.set("");
        return;
      }

      import("qrcode")
        .then((mod) => ((mod as any).default?.toDataURL ? (mod as any).default : mod).toDataURL(encoded, {
          width: 440,
          margin: 2,
          errorCorrectionLevel: "M",
          color: { dark: "#153f3d", light: "#ffffff" },
        }))
        .then((url) => {
          if (!cancelled) this.qr.set(url);
        })
        .catch(() => {
          if (!cancelled) this.store.toast("QR code could not be generated.");
        });
    });
  }
  get event() {
    return this.store.event(this.id());
  }
  get isOwnerHead() {
    const e = this.event;
    return !!e && this.store.isHeadOf(e.committeeId);
  }
  get isSharedView() {
    const e = this.event;
    return !!e && this.store.isSharedCollaboration("event", e.id);
  }
  get canRequestCollab() {
    const e = this.event;
    return !!e && (this.store.user()?.role === "admin" || this.isOwnerHead);
  }
  get collaborations(): Collaboration[] {
    const e = this.event;
    if (!e) return [];
    return this.store
      .collaborations()
      .filter((c) => c.resourceType === "event" && c.resourceId === e.id);
  }
  get availablePartners() {
    const e = this.event;
    if (!e) return [];
    const activePartners = new Set(
      this.collaborations
        .filter((c) => c.status === "pending" || c.status === "approved")
        .map((c) => c.partnerCommitteeId),
    );
    return this.store
      .committeeDirectory()
      .filter((c) => c.id !== e.committeeId && !activePartners.has(c.id));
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
  async requestCollab() {
    const e = this.event;
    if (!e || !this.partnerCommitteeId) return;
    if (
      await this.store.act({
        type: "collaboration.request",
        collaboration: {
          id: uid("collab"),
          resourceType: "event",
          resourceId: e.id,
          ownerCommitteeId: e.committeeId,
          partnerCommitteeId: this.partnerCommitteeId,
          note: this.collabNote.trim() || undefined,
        },
      })
    ) {
      this.partnerCommitteeId = "";
      this.collabNote = "";
    }
  }
  async respondCollab(c: Collaboration, decision: "approved" | "rejected" | "revoked") {
    await this.store.act({
      type: "collaboration.respond",
      id: c.id,
      revision: c.revision,
      decision,
    });
  }
  get rows() {
    return this.store
      .attendance()
      .filter(
        (a) =>
          a.eventId === this.id() &&
          this.store
            .person(a.userId)
            .toLowerCase()
            .includes(this.search.toLowerCase()),
      );
  }
  get pendingRows() {
    return this.store
      .pendingOfflineAttendance()
      .filter(
        (p) =>
          p.eventId === this.id() &&
          this.store
            .person(p.userId)
            .toLowerCase()
            .includes(this.search.toLowerCase()),
      );
  }
  get expected() {
    return (
      this.store.data().committees.find((c) => c.id === this.event?.committeeId)
        ?.memberIds || []
    );
  }
  get confirmed() {
    return this.store
      .attendance()
      .filter(
        (a) =>
          a.eventId === this.id() &&
          a.validation === "accepted" &&
          !this.store.pendingAttendance(a.id),
      );
  }
  get rate() {
    return attendanceRate(this.expected, this.confirmed);
  }
  get rateTone(): "good" | "mid" | "low" | "na" {
    const r = this.rate;
    if (r === null) return "na";
    if (r >= 75) return "good";
    if (r >= 40) return "mid";
    return "low";
  }
  get found() {
    return this.store
      .data()
      .users.find(
        (u) =>
          u.studentId.toLowerCase() === this.studentId.trim().toLowerCase() &&
          u.active &&
          this.expected.includes(u.id),
      );
  }
  async record() {
    const member = this.found,
      e = this.event;
    if (member && e && (await this.store.attend(e, member.id, "manual"))) {
      this.manual.set(false);
      this.studentId = "";
    }
  }
}
