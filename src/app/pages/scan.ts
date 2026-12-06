import {
  Component,
  inject,
  signal,
  ElementRef,
  ViewChild,
  OnDestroy,
} from "@angular/core";
import { UI } from "../shared/ui";
import { Store } from "../core/store";
@Component({ standalone: true, imports: [...UI], templateUrl: "./scan.html" })
export class Scan implements OnDestroy {
  store = inject(Store);
  @ViewChild("video") video?: ElementRef<HTMLVideoElement>;
  @ViewChild("canvas") canvas?: ElementRef<HTMLCanvasElement>;
  running = signal(false);
  starting = signal(false);
  result = signal("");
  token = "committee-demo-e1";
  error = signal("");
  private stream?: MediaStream;
  private frame = 0;
  private lastFrame = 0;
  private destroyed = false;
  async start() {
    if (this.starting() || this.running() || this.destroyed) return;
    this.error.set("");
    this.starting.set(true);
    try {
      if (!navigator.mediaDevices?.getUserMedia)
        throw new Error("Use localhost or HTTPS to access the camera.");
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: "environment", width: { ideal: 800 } },
        audio: false,
      });
      if (this.destroyed) {
        stream.getTracks().forEach((t) => t.stop());
        return;
      }
      this.stream = stream;
      const video = this.video?.nativeElement;
      if (!video) throw new Error("Camera preview was not ready.");
      video.srcObject = stream;
      await video.play();
      if (this.destroyed) {
        this.stop();
        return;
      }
      this.running.set(true);
      const { default: decode } = await import("jsqr");
      const scan = (time: number) => {
        if (!this.running()) return;
        const v = this.video?.nativeElement;
        const c = this.canvas?.nativeElement;
        if (!v || !c) {
          this.stop();
          return;
        }
        if (v.readyState >= 2 && v.videoWidth > 0 && v.videoHeight > 0 && time - this.lastFrame > 250) {
          this.lastFrame = time;
          c.width = 640;
          c.height = Math.round((v.videoHeight * 640) / v.videoWidth);
          const ctx = c.getContext("2d", { willReadFrequently: true });
          if (!ctx) {
            this.stop();
            this.error.set("Camera frames could not be read. Try restarting the scanner.");
            return;
          }
          ctx.drawImage(v, 0, 0, c.width, c.height);
          const data = ctx.getImageData(0, 0, c.width, c.height);
          const found = decode(data.data, data.width, data.height, {
            inversionAttempts: "dontInvert",
          });
          if (found) {
            this.stop();
            void this.check(found.data);
            return;
          }
        }
        this.frame = requestAnimationFrame(scan);
      };
      if (this.running() && !this.destroyed) {
        this.frame = requestAnimationFrame(scan);
      }
    } catch {
      this.stop();
      this.error.set(
        "Camera unavailable or permission denied. Check browser permissions, or ask your head for manual attendance.",
      );
    } finally {
      this.starting.set(false);
    }
  }
  stop() {
    cancelAnimationFrame(this.frame);
    this.stream?.getTracks().forEach((track) => track.stop());
    this.stream = undefined;
    if (this.video) this.video.nativeElement.srcObject = null;
    this.running.set(false);
  }
  async check(token = this.token) {
    this.error.set("");
    this.result.set("");
    const e = this.store.events().find((e) => e.qrToken === token);
    if (!e) {
      this.error.set(
        this.store.reachable()
          ? "QR not recognized for your committee."
          : "Event not cached. Connect and sync its information first.",
      );
      return;
    }
    if (await this.store.attend(e, this.store.sessionId(), "QR", token))
      this.result.set(e.title);
  }
  ngOnDestroy() {
    this.destroyed = true;
    this.stop();
  }
}
