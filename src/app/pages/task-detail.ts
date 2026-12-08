import { Component, inject, signal } from "@angular/core";
import { takeUntilDestroyed } from "@angular/core/rxjs-interop";
import { ActivatedRoute, Router } from "@angular/router";
import { Capacitor } from "@capacitor/core";
import { Camera, CameraResultType, CameraSource } from "@capacitor/camera";
import { UI } from "../shared/ui";
import { Store } from "../core/store";
import { validateProofDataUrl } from "../core/proof";
import { uid } from "../core/models";
import type { Collaboration } from "../core/models";
@Component({
  standalone: true,
  imports: [...UI],
  templateUrl: "./task-detail.html",
})
export class TaskDetail {
  store = inject(Store);
  route = inject(ActivatedRoute);
  router = inject(Router);
  id = signal(this.route.snapshot.paramMap.get("id") || "");
  photo = signal("");
  processing = signal(false);
  returnOpen = false;
  reason = "";
  partnerCommitteeId = "";
  collabNote = "";
  constructor() {
    this.route.paramMap.pipe(takeUntilDestroyed()).subscribe((params) => {
      const next = params.get("id") || "";
      if (next !== this.id()) {
        this.id.set(next);
        this.photo.set("");
        this.returnOpen = false;
        this.reason = "";
        this.partnerCommitteeId = "";
        this.collabNote = "";
      }
    });
  }
  get task() {
    return this.store.task(this.id());
  }
  get member() {
    const t = this.task;
    return !!t && this.store.isMemberOf(t.committeeId) && t.assignedTo === this.store.sessionId();
  }
  get isOwnerHead() {
    const t = this.task;
    return !!t && this.store.isHeadOf(t.committeeId);
  }
  get isSharedView() {
    const t = this.task;
    return !!t && this.store.isSharedCollaboration("task", t.id);
  }
  get canRequestCollab() {
    const t = this.task;
    return !!t && (this.store.user()?.role === "admin" || this.isOwnerHead);
  }
  get collaborations(): Collaboration[] {
    const t = this.task;
    if (!t) return [];
    return this.store
      .collaborations()
      .filter((c) => c.resourceType === "task" && c.resourceId === t.id);
  }
  get availablePartners() {
    const t = this.task;
    if (!t) return [];
    const activePartners = new Set(
      this.collaborations
        .filter((c) => c.status === "pending" || c.status === "approved")
        .map((c) => c.partnerCommitteeId),
    );
    return this.store
      .committeeDirectory()
      .filter((c) => c.id !== t.committeeId && !activePartners.has(c.id));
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
    const t = this.task;
    if (!t || !this.partnerCommitteeId) return;
    if (
      await this.store.act({
        type: "collaboration.request",
        collaboration: {
          id: uid("collab"),
          resourceType: "task",
          resourceId: t.id,
          ownerCommitteeId: t.committeeId,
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
  get editable() {
    return this.isOwnerHead &&
      this.task?.review === "Not submitted" && !this.task?.proof;
  }
  async remove() {
    const task = this.task;
    if (!task || task.status !== "Pending" || !this.editable ||
      !confirm(`Delete the task “${task.title}”? The assignment will be removed permanently. This cannot be undone.`)) return;
    if (await this.store.act({ type: "task.delete", id: task.id, revision: task.revision }))
      await this.router.navigateByUrl("/app/tasks");
  }
  async start() {
    const t = this.task;
    if (t)
      await this.store.act({
        type: "task.start",
        id: t.id,
        revision: t.revision,
      });
  }
  async submit() {
    const t = this.task;
    if (
      t &&
      this.photo() &&
      (await this.store.act({
        type: "task.submit",
        id: t.id,
        revision: t.revision,
        proof: this.photo(),
      }))
    )
      this.photo.set("");
  }
  async review(decision: "Approved" | "Returned") {
    const t = this.task;
    if (
      t &&
      (await this.store.act({
        type: "task.review",
        id: t.id,
        revision: t.revision,
        decision,
        reason: this.reason,
      }))
    ) {
      this.returnOpen = false;
      this.reason = "";
    }
  }
  async file(event: Event) {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    if (!file) return;
    if (!file.type.startsWith("image/")) {
      this.store.toast("Please choose an image file.");
      return;
    }
    if (file.size > 15 * 1024 * 1024) {
      this.store.toast("Choose an image smaller than 15 MB.");
      return;
    }
    this.processing.set(true);
    try {
      const bitmap = await this.readImage(file);
      try {
        const proof = this.compressBitmap(bitmap);
        this.photo.set(proof);
      } finally {
        if ("close" in bitmap && typeof bitmap.close === "function") bitmap.close();
      }
    } catch (error) {
      this.store.toast(error instanceof Error && error.message.includes("1 MB")
        ? error.message
        : "This image could not be opened. Try a JPG or PNG.");
    } finally {
      this.processing.set(false);
      input.value = "";
    }
  }
  private compressBitmap(bitmap: ImageBitmap | HTMLImageElement): string {
    const scale = Math.min(1, 800 / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const context = canvas.getContext("2d");
    if (!context) throw new Error("Canvas unavailable");
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    let proof = canvas.toDataURL("image/jpeg", 0.72);
    for (const quality of [0.6, 0.5, 0.4]) {
      if (validateProofDataUrl(proof).ok) break;
      proof = canvas.toDataURL("image/jpeg", quality);
    }
    const check = validateProofDataUrl(proof);
    if (!check.ok) throw new Error(check.error);
    return proof;
  }
  private async decodeDataUrl(dataUrl: string): Promise<HTMLImageElement> {
    const image = new Image();
    image.src = dataUrl;
    await image.decode();
    return image;
  }
  private async readImage(file: File): Promise<ImageBitmap | HTMLImageElement> {
    if (typeof createImageBitmap === "function") return createImageBitmap(file);

    const url = URL.createObjectURL(file);
    try {
      const image = new Image();
      image.src = url;
      await image.decode();
      return image;
    } finally {
      URL.revokeObjectURL(url);
    }
  }

  async nativePhoto() {
    let dataUrl = "";
    try {
      const p = await Camera.getPhoto({
        quality: 65,
        resultType: CameraResultType.DataUrl,
        source: CameraSource.Camera,
        width: 800,
      });
      dataUrl = p.dataUrl || "";
    } catch {
      this.store.toast(
        "Camera unavailable or canceled. You can choose an image instead.",
      );
      return;
    }
    if (!dataUrl) return;
    const direct = validateProofDataUrl(dataUrl);
    if (direct.ok) {
      this.photo.set(dataUrl);
      return;
    }
    if (!dataUrl.startsWith("data:image/")) {
      this.store.toast(direct.error);
      return;
    }
    this.processing.set(true);
    try {
      const image = await this.decodeDataUrl(dataUrl);
      this.photo.set(this.compressBitmap(image));
    } catch (error) {
      this.store.toast(error instanceof Error ? error.message : direct.error);
    } finally {
      this.processing.set(false);
    }
  }
  get native() {
    return Capacitor.isNativePlatform();
  }
}
