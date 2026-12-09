import {
  AfterViewInit,
  Component,
  ElementRef,
  OnDestroy,
  ViewChild,
  inject,
  signal,
} from "@angular/core";
import type { IonModal } from "@ionic/angular";
import { UI } from "../shared/ui";
import { Store } from "../core/store";
import { classifyScanError, ScannerStageError } from "../core/scan-errors";
import { parseQrCode } from "../core/qr-payload";

interface ExtendedTrackCapabilities extends MediaTrackCapabilities {
  focusMode?: string[];
  exposureMode?: string[];
  whiteBalanceMode?: string[];
  torch?: boolean;
  zoom?: { min: number; max: number; step?: number };
}

interface NativeBarcodeDetector {
  detect(source: ImageBitmapSource): Promise<Array<{ rawValue?: string }>>;
}

interface NativeBarcodeDetectorCtor {
  new (options?: { formats?: string[] }): NativeBarcodeDetector;
  getSupportedFormats?: () => Promise<string[]>;
}

const SECONDARY_LENS_RE = /\b(macro|ultra|wide|0\.[56]x?|tele|depth|bokeh|mono|ir|aux)\b/i;
const FRONT_LENS_RE = /\b(front|user|selfie|facetime)\b/i;
const PRIMARY_REAR_RE = /\b(back|rear|environment|camera2\s*0|main|1x)\b/i;

function scoreCamera(device: MediaDeviceInfo, index: number): number {
  const label = (device.label || "").toLowerCase();
  let score = 0;
  if (FRONT_LENS_RE.test(label)) score -= 100;
  if (PRIMARY_REAR_RE.test(label)) score += 30;
  if (/camera2\s*0\b|\bcamera\s*0\b/.test(label)) score += 20;
  if (SECONDARY_LENS_RE.test(label)) score -= 25;
  // Earlier rear cameras on Android are usually the primary sensor.
  score -= index * 0.5;
  return score;
}

@Component({ standalone: true, imports: [...UI], templateUrl: "./scan.html" })
export class Scan implements AfterViewInit, OnDestroy {
  store = inject(Store);
  private videoElement?: HTMLVideoElement;
  @ViewChild("video")
  set video(ref: ElementRef<HTMLVideoElement> | undefined) {
    this.videoElement = ref?.nativeElement;
    if (this.videoElement && this.stream && !this.running() && !this.destroyed) {
      void this.attachAndRunLoop(this.sessionSeq);
    }
  }
  @ViewChild("canvas") canvas?: ElementRef<HTMLCanvasElement>;
  @ViewChild("scanModal") scanModal?: IonModal;

  scannerOpen = signal(false);
  running = signal(false);
  starting = signal(false);
  result = signal("");
  provisional = signal(false);
  error = signal("");

  // Camera lens, focus, zoom, and torch state for sharper Android scanning
  cameras = signal<MediaDeviceInfo[]>([]);
  activeCameraIndex = signal(0);
  torchSupported = signal(false);
  torchOn = signal(false);
  zoomSteps = signal<number[]>([]);
  activeZoom = signal(1);
  focusPoint = signal<{ x: number; y: number } | null>(null);
  focusHint = signal("");

  token = this.store.events()[0]?.qrToken || "";
  manualCode = "";

  private stream?: MediaStream;
  private decodeJsQr?: (typeof import("jsqr"))["default"];
  private nativeDetector?: NativeBarcodeDetector;
  private nativeDetectorChecked = false;
  private detectingNative = false;
  private frame = 0;
  private lastFrame = 0;
  private destroyed = false;
  private sessionSeq = 0;
  private autoSwitchedLens = false;
  private focusTimer?: ReturnType<typeof setTimeout>;
  private hintTimer?: ReturnType<typeof setTimeout>;

  private onVisibilityChange = () => {
    if (document.hidden && (this.running() || this.scannerOpen())) {
      this.closeScanner();
    }
  };

  ngAfterViewInit() {
    document.addEventListener("visibilitychange", this.onVisibilityChange);
  }

  openScanner() {
    if (this.starting() || this.store.syncing() || this.store.saving() || this.destroyed) return;
    this.error.set("");
    this.result.set("");
    this.provisional.set(false);
    this.autoSwitchedLens = false;
    this.scannerOpen.set(true);
    void this.start();
  }

  onScannerPresented() {
    if (this.videoElement && this.stream && !this.running() && !this.destroyed) {
      void this.attachAndRunLoop(this.sessionSeq);
    }
  }

  onScannerDismissed() {
    this.closeScanner();
  }

  closeScanner() {
    this.stop();
    if (this.scannerOpen()) this.scannerOpen.set(false);
    void this.scanModal?.dismiss().catch(() => {});
  }

  async start(preferredDeviceId?: string) {
    if (this.destroyed) return;
    const seq = ++this.sessionSeq;
    this.stopStreamOnly();
    this.error.set("");
    this.starting.set(true);
    try {
      if (!navigator.mediaDevices?.getUserMedia) {
        throw new ScannerStageError(
          "unsupported",
          "Camera access requires localhost or HTTPS in a supported browser. Ask your head for manual attendance.",
        );
      }

      const [decoderMod, stream] = await Promise.all([
        this.ensureDecoders(),
        this.acquireSharpStream(preferredDeviceId),
      ]);
      void decoderMod;

      if (this.destroyed || seq !== this.sessionSeq || !this.scannerOpen()) {
        stream.getTracks().forEach((t) => t.stop());
        return;
      }

      this.stream = stream;
      await this.syncCameraListAndPreferMainLens(stream, preferredDeviceId, seq);
      if (this.destroyed || seq !== this.sessionSeq || !this.scannerOpen()) {
        this.stopStreamOnly();
        return;
      }

      if (this.videoElement) {
        await this.attachAndRunLoop(seq);
      }
    } catch (e) {
      if (seq === this.sessionSeq) {
        this.closeScanner();
        this.error.set(classifyScanError(e, this.store.online()));
      }
    } finally {
      if (seq === this.sessionSeq) {
        this.starting.set(false);
      }
    }
  }

  private async ensureDecoders() {
    if (!this.nativeDetectorChecked) {
      this.nativeDetectorChecked = true;
      const ctor = (globalThis as { BarcodeDetector?: NativeBarcodeDetectorCtor }).BarcodeDetector;
      if (ctor) {
        try {
          const formats = ctor.getSupportedFormats ? await ctor.getSupportedFormats() : ["qr_code"];
          if (formats.includes("qr_code")) {
            this.nativeDetector = new ctor({ formats: ["qr_code"] });
          }
        } catch {
          this.nativeDetector = undefined;
        }
      }
    }
    if (!this.decodeJsQr) {
      try {
        const mod = await import("jsqr");
        this.decodeJsQr = mod.default;
      } catch (e) {
        if (!this.nativeDetector) {
          throw new ScannerStageError("decoder", classifyScanError(e, this.store.online()));
        }
      }
    }
  }

  private async acquireSharpStream(deviceId?: string): Promise<MediaStream> {
    const attempts: MediaStreamConstraints[] = deviceId
      ? [
          {
            video: {
              deviceId: { exact: deviceId },
              width: { ideal: 1920, min: 1280 },
              height: { ideal: 1080, min: 720 },
              frameRate: { ideal: 30 },
            },
            audio: false,
          },
          {
            video: {
              deviceId: { exact: deviceId },
              width: { ideal: 1280 },
              height: { ideal: 720 },
            },
            audio: false,
          },
          { video: { deviceId: { exact: deviceId } }, audio: false },
        ]
      : [
          {
            video: {
              facingMode: { exact: "environment" },
              width: { ideal: 1920, min: 1280 },
              height: { ideal: 1080, min: 720 },
              frameRate: { ideal: 30 },
            },
            audio: false,
          },
          {
            video: {
              facingMode: { ideal: "environment" },
              width: { ideal: 1920, min: 1280 },
              height: { ideal: 1080, min: 720 },
              frameRate: { ideal: 30 },
            },
            audio: false,
          },
          {
            video: {
              facingMode: { ideal: "environment" },
              width: { ideal: 1280 },
              height: { ideal: 720 },
            },
            audio: false,
          },
          { video: { facingMode: "environment" }, audio: false },
          { video: true, audio: false },
        ];

    let lastError: unknown;
    for (const constraints of attempts) {
      try {
        return await navigator.mediaDevices.getUserMedia(constraints);
      } catch (err) {
        lastError = err;
        const name = (err as { name?: string })?.name || "";
        // Stop immediately on permission denial or hardware-in-use errors.
        if (name === "NotAllowedError" || name === "PermissionDeniedError" || name === "NotReadableError") {
          throw err;
        }
      }
    }
    throw lastError;
  }

  private async syncCameraListAndPreferMainLens(
    stream: MediaStream,
    preferredDeviceId: string | undefined,
    seq: number,
  ) {
    if (!navigator.mediaDevices?.enumerateDevices) return;
    try {
      const devices = await navigator.mediaDevices.enumerateDevices();
      if (this.destroyed || seq !== this.sessionSeq) return;
      const inputs = devices.filter((d) => d.kind === "videoinput" && d.deviceId);
      if (!inputs.length) return;

      const rearOnly = inputs.filter((d) => !FRONT_LENS_RE.test(d.label || ""));
      const pool = rearOnly.length ? rearOnly : inputs;
      const ranked = [...pool].sort((a, b) => scoreCamera(b, pool.indexOf(b)) - scoreCamera(a, pool.indexOf(a)));
      this.cameras.set(ranked);

      const track = stream.getVideoTracks()[0];
      const currentId = track?.getSettings?.().deviceId || "";
      const currentLabel = track?.label || "";
      const idx = ranked.findIndex((d) => d.deviceId === currentId);
      this.activeCameraIndex.set(idx >= 0 ? idx : 0);

      // If Android WebView auto-picked a macro/ultra-wide/depth rear sensor, switch once to the main rear camera.
      const best = ranked[0];
      if (
        !preferredDeviceId &&
        !this.autoSwitchedLens &&
        best &&
        best.deviceId !== currentId &&
        SECONDARY_LENS_RE.test(currentLabel) &&
        !SECONDARY_LENS_RE.test(best.label || "")
      ) {
        this.autoSwitchedLens = true;
        const betterStream = await this.acquireSharpStream(best.deviceId);
        if (this.destroyed || seq !== this.sessionSeq || !this.scannerOpen()) {
          betterStream.getTracks().forEach((t) => t.stop());
          return;
        }
        stream.getTracks().forEach((t) => t.stop());
        this.stream = betterStream;
        this.activeCameraIndex.set(0);
      }
    } catch {
      // Device enumeration is optional; keep current stream active.
    }
  }

  private async attachAndRunLoop(seq: number) {
    const video = this.videoElement;
    const stream = this.stream;
    if (!video || !stream || this.destroyed || seq !== this.sessionSeq) return;

    video.srcObject = stream;
    try {
      await video.play();
    } catch (e) {
      if (seq === this.sessionSeq) {
        this.closeScanner();
        this.error.set(classifyScanError(e, this.store.online()));
      }
      return;
    }

    if (this.destroyed || seq !== this.sessionSeq || !this.scannerOpen()) {
      this.stopStreamOnly();
      return;
    }

    const track = stream.getVideoTracks()[0];
    if (track) {
      await this.configureTrackFocusAndFeatures(track);
    }

    this.running.set(true);
    this.starting.set(false);
    this.lastFrame = 0;

    const scan = (time: number) => {
      if (!this.running() || seq !== this.sessionSeq) return;
      const v = this.videoElement;
      if (!v) {
        this.stop();
        return;
      }

      if (v.readyState >= 2 && v.videoWidth > 0 && v.videoHeight > 0 && time - this.lastFrame > 170) {
        this.lastFrame = time;
        if (this.nativeDetector && !this.detectingNative) {
          this.detectingNative = true;
          this.nativeDetector
            .detect(v)
            .then((codes) => {
              this.detectingNative = false;
              if (!this.running() || seq !== this.sessionSeq) return;
              const hit = codes.find((item) => item.rawValue)?.rawValue;
              if (hit) {
                this.handleDecoded(hit);
              }
            })
            .catch(() => {
              this.detectingNative = false;
              this.nativeDetector = undefined;
            });
        } else if (this.decodeJsQr) {
          const hit = this.decodeFrameWithJsQr(v);
          if (hit) {
            this.handleDecoded(hit);
            return;
          }
        }
      }
      this.frame = requestAnimationFrame(scan);
    };

    if (this.running() && !this.destroyed && seq === this.sessionSeq) {
      this.frame = requestAnimationFrame(scan);
    }
  }

  private decodeFrameWithJsQr(v: HTMLVideoElement): string | null {
    const c = this.canvas?.nativeElement;
    if (!c || !this.decodeJsQr) return null;
    const maxSide = 960;
    const scale = Math.min(1, maxSide / Math.max(v.videoWidth, v.videoHeight));
    const w = Math.max(320, Math.round(v.videoWidth * scale));
    const h = Math.max(320, Math.round(v.videoHeight * scale));
    if (c.width !== w || c.height !== h) {
      c.width = w;
      c.height = h;
    }
    const ctx = c.getContext("2d", { willReadFrequently: true });
    if (!ctx) return null;
    ctx.drawImage(v, 0, 0, w, h);
    const data = ctx.getImageData(0, 0, w, h);
    const found = this.decodeJsQr(data.data, data.width, data.height, {
      inversionAttempts: "attemptBoth",
    });
    return found?.data || null;
  }

  private handleDecoded(raw: string) {
    this.closeScanner();
    void this.check(raw);
  }

  private async configureTrackFocusAndFeatures(track: MediaStreamTrack) {
    const caps = (track.getCapabilities?.() || {}) as ExtendedTrackCapabilities;
    this.torchSupported.set(Boolean(caps.torch));
    this.torchOn.set(false);

    if (caps.zoom && caps.zoom.max >= 1.5) {
      const steps = [1, 1.5, 2].filter((z) => z >= caps.zoom!.min && z <= caps.zoom!.max);
      this.zoomSteps.set(steps.length > 1 ? steps : []);
      this.activeZoom.set(steps[0] ?? 1);
    } else {
      this.zoomSteps.set([]);
      this.activeZoom.set(1);
    }

    const advanced: Record<string, unknown> = {};
    if (caps.focusMode?.includes("continuous")) advanced["focusMode"] = "continuous";
    if (caps.exposureMode?.includes("continuous")) advanced["exposureMode"] = "continuous";
    if (caps.whiteBalanceMode?.includes("continuous")) advanced["whiteBalanceMode"] = "continuous";
    if (Object.keys(advanced).length) {
      try {
        await track.applyConstraints({
          advanced: [advanced as MediaTrackConstraintSet],
        });
      } catch {
        // Ignore unsupported advanced camera constraints gracefully.
      }
    }
  }

  async switchLens() {
    const list = this.cameras();
    if (list.length < 2 || this.starting()) return;
    const nextIdx = (this.activeCameraIndex() + 1) % list.length;
    this.activeCameraIndex.set(nextIdx);
    this.showFocusHint(`Switched to lens ${nextIdx + 1} of ${list.length}`);
    await this.start(list[nextIdx].deviceId);
  }

  async toggleTorch() {
    const track = this.stream?.getVideoTracks()[0];
    if (!track || !this.torchSupported()) return;
    const next = !this.torchOn();
    try {
      await track.applyConstraints({
        advanced: [{ torch: next } as MediaTrackConstraintSet],
      });
      this.torchOn.set(next);
    } catch {
      this.torchSupported.set(false);
    }
  }

  async setZoom(level: number) {
    const track = this.stream?.getVideoTracks()[0];
    if (!track || !this.zoomSteps().length) return;
    try {
      await track.applyConstraints({
        advanced: [{ zoom: level } as MediaTrackConstraintSet],
      });
      this.activeZoom.set(level);
    } catch {
      // Ignore if camera does not allow live zoom updates.
    }
  }

  async tapToFocus(event: MouseEvent) {
    const target = event.currentTarget as HTMLElement | null;
    if (!target || !this.running()) return;
    const rect = target.getBoundingClientRect();
    const xPct = Math.max(8, Math.min(92, ((event.clientX - rect.left) / rect.width) * 100));
    const yPct = Math.max(12, Math.min(88, ((event.clientY - rect.top) / rect.height) * 100));
    this.focusPoint.set({ x: xPct, y: yPct });
    clearTimeout(this.focusTimer);
    this.focusTimer = setTimeout(() => this.focusPoint.set(null), 900);

    const track = this.stream?.getVideoTracks()[0];
    if (!track) return;
    const caps = (track.getCapabilities?.() || {}) as ExtendedTrackCapabilities;
    const poi = [{ x: xPct / 100, y: yPct / 100 }];
    try {
      if (caps.focusMode?.includes("single-shot")) {
        await track.applyConstraints({
          advanced: [{ focusMode: "single-shot", pointsOfInterest: poi } as unknown as MediaTrackConstraintSet],
        });
        if (caps.focusMode?.includes("continuous")) {
          setTimeout(() => {
            if (this.stream?.getVideoTracks()[0] === track && this.running()) {
              void track
                .applyConstraints({
                  advanced: [{ focusMode: "continuous" } as MediaTrackConstraintSet],
                })
                .catch(() => {});
            }
          }, 400);
        }
        this.showFocusHint("Refocusing…");
      } else if (caps.focusMode?.includes("continuous")) {
        await track.applyConstraints({
          advanced: [{ focusMode: "continuous" } as MediaTrackConstraintSet],
        });
        this.showFocusHint("Autofocus refreshed");
      }
    } catch {
      // Tap ring still provides clean visual feedback even on fixed-focus webcams.
    }
  }

  private showFocusHint(text: string) {
    this.focusHint.set(text);
    clearTimeout(this.hintTimer);
    this.hintTimer = setTimeout(() => this.focusHint.set(""), 1600);
  }

  private stopStreamOnly() {
    cancelAnimationFrame(this.frame);
    this.detectingNative = false;
    this.stream?.getTracks().forEach((track) => track.stop());
    this.stream = undefined;
    if (this.videoElement) this.videoElement.srcObject = null;
    this.running.set(false);
    this.torchOn.set(false);
  }

  stop() {
    this.sessionSeq++;
    this.stopStreamOnly();
    this.starting.set(false);
    this.torchSupported.set(false);
    this.zoomSteps.set([]);
    this.focusPoint.set(null);
    this.focusHint.set("");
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
    clearTimeout(this.focusTimer);
    clearTimeout(this.hintTimer);
    document.removeEventListener("visibilitychange", this.onVisibilityChange);
    this.stop();
  }
}
