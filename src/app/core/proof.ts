export const MAX_PROOF_BYTES = 1_048_576; // 1 MB (matches Supabase Storage bucket limit)
export const MAX_PROOF_DATA_URL_LENGTH = 1_400_000; // matches domain.ts task.submit check

const PROOF_DATA_URL_RE = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=\s]+)$/;

export type ProofValidationResult =
  | { ok: true; mime: string; bytes: number }
  | { ok: false; error: string };

export function validateProofDataUrl(dataUrl: string): ProofValidationResult {
  const value = String(dataUrl || "").trim();
  const match = PROOF_DATA_URL_RE.exec(value);
  if (!match) {
    return { ok: false, error: "Proof photo must be a JPEG, PNG, or WebP image." };
  }
  const mime = match[1];
  const base64 = match[2].replace(/\s+/g, "");
  if (!base64 || base64.length % 4 === 1) {
    return { ok: false, error: "Proof photo data is invalid. Try capturing or choosing the image again." };
  }
  const padding = base64.endsWith("==") ? 2 : base64.endsWith("=") ? 1 : 0;
  const bytes = Math.floor((base64.length * 3) / 4) - padding;
  if (bytes <= 0) {
    return { ok: false, error: "Proof photo is empty. Try capturing or choosing the image again." };
  }
  if (bytes > MAX_PROOF_BYTES || value.length >= MAX_PROOF_DATA_URL_LENGTH) {
    return { ok: false, error: "Proof photo must be 1 MB or smaller after compression." };
  }
  return { ok: true, mime, bytes };
}
