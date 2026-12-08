export class ScannerStageError extends Error {
  readonly kind: "unsupported" | "decoder" | "preview";
  constructor(kind: "unsupported" | "decoder" | "preview", message: string) {
    super(message);
    this.kind = kind;
  }
}

export function classifyScanError(err: unknown, online: boolean): string {
  if (err instanceof ScannerStageError) return err.message;
  const name =
    typeof err === "object" && err !== null && "name" in err
      ? String((err as { name: unknown }).name)
      : "";
  const msg = err instanceof Error ? err.message : String(err || "");
  if (
    name === "ChunkLoadError" ||
    /dynamically imported module|failed to fetch|loading chunk|networkerror/i.test(msg)
  ) {
    return online
      ? "Could not load the QR scanner module. Check your connection and try again."
      : "The QR scanner module is not cached offline yet. Reconnect once to load it, or ask your head for manual attendance.";
  }
  if (name === "NotAllowedError" || name === "PermissionDeniedError" || name === "SecurityError") {
    return "Camera permission was denied. Allow camera access in your browser or app settings, or ask your head for manual attendance.";
  }
  if (name === "NotFoundError" || name === "DevicesNotFoundError" || name === "OverconstrainedError") {
    return "No usable camera was found on this device. Ask your head for manual attendance.";
  }
  if (name === "NotReadableError" || name === "TrackStartError" || name === "AbortError") {
    return "The camera is busy or blocked by another app. Close other camera apps and try again.";
  }
  return "Could not start the QR scanner. Try again, or ask your head for manual attendance.";
}
