import {
  AfterViewInit,
  Component,
  inject,
  signal,
  ElementRef,
  ViewChild,
  OnDestroy,
} from "@angular/core";
import { UI } from "../shared/ui";
import { Store } from "../core/store";
import { classifyScanError, ScannerStageError } from "../core/scan-errors";
import { parseQrCode } from "../core/qr-payload";
@Component({ standalone: true, imports: [...UI], templateUrl: "./scan.html" })
export class Scan implements AfterViewInit, OnDestroy {
  store = inject(Store);
  @ViewChild("video") video?: ElementRef<HTMLVideoElement>;
  @ViewChild("canvas") canvas?: ElementRef<HTMLCanvasElement>;
  running = signal(false);
  starting = signal(false);
  result = signal("");
  provisional = signal(false);
  token = this.store.events()[0]?.qrToken || "";
  manualCode = "";
  error = signal("");
  private stream?: MediaStream;
  private frame = 0;
  private lastFrame = 0;
  private destroyed = false;
  private onVisibilityChange = () => {
    if (document.hidden && this.running()) this.stop();
  };
  ngAfterViewInit() {
    document.addEventListener("visibilitychange", this.onVisibilityChange);
    // MariBank-style direct launch: open rear camera automatically on entry.
    void this.start();
  }
  async start() {
    if (this.starting() || this.running() || this.destroyed) return;
    this.error.set("");
    this.starting.set(true);
    try {
      if (!navigator.mediaDevices?.getUserMedia)
        throw new ScannerStageError(
          "unsupported",
          "Camera access requires localhost or HTTPS in a supported browser. Ask your head for manual attendance.",
        );
      let decode: (typeof import("jsqr"))["default"];
      try {
        ({ default: decode } = await import("jsqr"));
      } catch (e) {
        throw new ScannerStageError("decoder", classifyScanError(e, this.store.online()));
      }
      if (this.destroyed) return;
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
      if (!video)
        throw new ScannerStageError("preview", "Camera preview was not ready. Try opening the scanner again.");
      video.srcObject = stream;
      await video.play();
      if (this.destroyed) {
        this.stop();
        return;
      }
      this.running.set(true);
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
    } catch (e) {
      this.stop();
      this.error.set(classifyScanError(e, this.store.online()));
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
  async check(raw = this.manualCode.trim() || this.token) {
    this.error.set("");
    this.result.set("");
    this.provisional.set(false);
    const parsed = parseQrCode(raw);
    if (parsed.kind === "invalid") {
      this.error.set(parsed.reason);
      return;
    }
    if (parsed.kind === "token") {
      const e = this.store.events().find((ev) => ev.qrToken === parsed.token);
      if (!e) {
        this.error.set(
          this.store.reachable()
            ? "QR not recognized for your committee."
            : "Event not cached. Ask your head to display the event QR or connect and sync first.",
        );
        return;
      }
      if (await this.store.attend(e, this.store.sessionId(), "QR", parsed.token)) {
        this.result.set(e.title);
        this.manualCode = "";
      }
      return;
    }
    const { payload } = parsed;
    const cached = this.store.events().find((ev) => ev.id === payload.eventId);
    if (cached) {
      if (cached.qrToken !== payload.qrToken) {
        this.error.set("This QR code does not match the event.");
        return;
      }
      if (await this.store.attend(cached, this.store.sessionId(), "QR", payload.qrToken)) {
        this.result.set(cached.title);
        this.manualCode = "";
      }
      return;
    }
    if (!this.store.memberCommittees().some((c) => c.id === payload.committeeId)) {
      this.error.set("This event QR belongs to another committee.");
      return;
    }
    if (await this.store.attendProvisional(payload)) {
      this.provisional.set(true);
      this.result.set(payload.title);
      this.manualCode = "";
    }
  }
  ngOnDestroy() {
    this.destroyed = true;
    document.removeEventListener("visibilitychange", this.onVisibilityChange);
    this.stop();
  }
}
