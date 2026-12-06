import { Component, inject, signal } from "@angular/core";
import { ActivatedRoute, Router } from "@angular/router";
import { Capacitor } from "@capacitor/core";
import { Camera, CameraResultType, CameraSource } from "@capacitor/camera";
import { UI } from "../shared/ui";
import { Store } from "../core/store";
@Component({
  standalone: true,
  imports: [...UI],
  templateUrl: "./task-detail.html",
})
export class TaskDetail {
  store = inject(Store);
  route = inject(ActivatedRoute);
  router = inject(Router);
  id = this.route.snapshot.paramMap.get("id") || "";
  photo = signal("");
  processing = signal(false);
  returnOpen = false;
  reason = "";
  get task() {
    return this.store.task(this.id);
  }
  get member() {
    return this.store.user()?.role === "member";
  }
  get editable() {
    return this.store.user()?.role === "head" &&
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
        const scale = Math.min(1, 800 / Math.max(bitmap.width, bitmap.height));
        const canvas = document.createElement("canvas");
        canvas.width = Math.max(1, Math.round(bitmap.width * scale));
        canvas.height = Math.max(1, Math.round(bitmap.height * scale));
        const context = canvas.getContext("2d");
        if (!context) throw new Error("Canvas unavailable");
        context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
        let proof = canvas.toDataURL("image/jpeg", 0.72);
        for (const quality of [0.6, 0.5, 0.4]) {
          if (proof.length < 1_400_000) break;
          proof = canvas.toDataURL("image/jpeg", quality);
        }
        if (proof.length >= 1_400_000) {
          throw new Error("The image is too large after compression.");
        }
        this.photo.set(proof);
      } finally {
        if ("close" in bitmap && typeof bitmap.close === "function") bitmap.close();
      }
    } catch (error) {
      this.store.toast(error instanceof Error && error.message.includes("too large")
        ? error.message
        : "This image could not be opened. Try a JPG or PNG.");
    } finally {
      this.processing.set(false);
      input.value = "";
    }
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
    try {
      const p = await Camera.getPhoto({
        quality: 65,
        resultType: CameraResultType.DataUrl,
        source: CameraSource.Camera,
        width: 800,
      });
      if (p.dataUrl) this.photo.set(p.dataUrl);
    } catch {
      this.store.toast(
        "Camera unavailable or canceled. You can choose an image instead.",
      );
    }
  }
  get native() {
    return Capacitor.isNativePlatform();
  }
}
