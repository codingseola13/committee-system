import type { Event } from "./models";

export const QR_PAYLOAD_PREFIX = "committask:v1:";

export interface OfflineQrPayload {
  v: 1;
  eventId: string;
  committeeId: string;
  qrToken: string;
  title: string;
  start: string;
  end: string;
}

export type ParsedQr =
  | { kind: "payload"; payload: OfflineQrPayload }
  | { kind: "token"; token: string }
  | { kind: "invalid"; reason: string };

function toBase64Url(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let binary = "";
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function fromBase64Url(encoded: string): string {
  const normalized = encoded.replace(/-/g, "+").replace(/_/g, "/");
  const padded = normalized + "=".repeat((4 - (normalized.length % 4)) % 4);
  const binary = atob(padded);
  const bytes = Uint8Array.from(binary, (ch) => ch.charCodeAt(0));
  return new TextDecoder().decode(bytes);
}

const isNonEmpty = (value: unknown, max: number): value is string =>
  typeof value === "string" && value.trim().length > 0 && value.trim().length <= max;

export function encodeEventQr(event: Pick<Event, "id" | "committeeId" | "qrToken" | "title" | "start" | "end">): string {
  const payload: OfflineQrPayload = {
    v: 1,
    eventId: event.id,
    committeeId: event.committeeId,
    qrToken: event.qrToken,
    title: event.title,
    start: event.start,
    end: event.end,
  };
  return QR_PAYLOAD_PREFIX + toBase64Url(JSON.stringify(payload));
}

export function parseQrCode(raw: string): ParsedQr {
  const trimmed = String(raw || "").trim();
  if (!trimmed) return { kind: "invalid", reason: "QR code is empty." };
  if (!trimmed.startsWith(QR_PAYLOAD_PREFIX)) {
    return { kind: "token", token: trimmed };
  }
  try {
    const json = JSON.parse(fromBase64Url(trimmed.slice(QR_PAYLOAD_PREFIX.length))) as Record<string, unknown>;
    if (
      json["v"] !== 1 ||
      !isNonEmpty(json["eventId"], 64) ||
      !isNonEmpty(json["committeeId"], 64) ||
      !isNonEmpty(json["qrToken"], 100) ||
      !isNonEmpty(json["title"], 160) ||
      !isNonEmpty(json["start"], 64) ||
      !isNonEmpty(json["end"], 64)
    ) {
      return { kind: "invalid", reason: "Invalid or incomplete CommitTask event QR." };
    }
    const startMs = Date.parse(json["start"]);
    const endMs = Date.parse(json["end"]);
    if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs) {
      return { kind: "invalid", reason: "Event QR contains an invalid attendance window." };
    }
    return {
      kind: "payload",
      payload: {
        v: 1,
        eventId: json["eventId"].trim(),
        committeeId: json["committeeId"].trim(),
        qrToken: json["qrToken"].trim(),
        title: json["title"].trim(),
        start: json["start"].trim(),
        end: json["end"].trim(),
      },
    };
  } catch {
    return { kind: "invalid", reason: "Invalid or corrupted CommitTask event QR." };
  }
}
