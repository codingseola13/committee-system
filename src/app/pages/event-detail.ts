import { Component, inject, signal, effect } from "@angular/core";
import { ActivatedRoute } from "@angular/router";
import { UI } from "../shared/ui";
import { Store } from "../core/store";
import { attendanceRate } from "../core/domain";
@Component({
  standalone: true,
  imports: [...UI],
  templateUrl: "./event-detail.html",
})
export class EventDetail {
  store = inject(Store);
  route = inject(ActivatedRoute);
  id = this.route.snapshot.paramMap.get("id") || "";
  qr = signal("");
  manual = false;
  studentId = "";
  search = "";
  constructor() {
    effect((onCleanup) => {
      const token = this.event?.qrToken;
      let cancelled = false;
      onCleanup(() => { cancelled = true; });
      if (!token) return;

      import("qrcode")
        .then((mod) => ((mod as any).default?.toDataURL ? (mod as any).default : mod).toDataURL(token, {
          width: 360,
          margin: 2,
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
    return this.store.event(this.id);
  }
  get rows() {
    return this.store
      .attendance()
      .filter(
        (a) =>
          a.eventId === this.id &&
          this.store
            .person(a.userId)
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
          a.eventId === this.id &&
          a.validation === "accepted" &&
          !this.store.pendingAttendance(a.id),
      );
  }
  get rate() {
    return attendanceRate(this.expected, this.confirmed);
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
      this.manual = false;
      this.studentId = "";
    }
  }
}
