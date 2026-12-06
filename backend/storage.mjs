// Proof photos in Supabase Storage (private bucket "proofs").
// The database keeps only the file path (task_proofs.image_path). The API hands out
// short-lived signed links, so a photo can only be opened by someone the API already
// allowed to see that task. Without SUPABASE_URL + SUPABASE_SERVICE_KEY (local copy,
// MariaDB) photos stay in task_proofs.image_data as before.
const clean = (v) => String(v || "").trim().replace(/^[A-Z0-9_]+=/, "").replace(/^['"]|['"]$/g, "");
const base = () => clean(process.env.SUPABASE_URL).replace(/\/$/, "");
const key = () => clean(process.env.SUPABASE_SERVICE_KEY);
export const BUCKET = "proofs";
export const storageEnabled = () => Boolean(base() && key());
// Proofs read from the database are marked with this prefix until they are signed.
export const STORED = "storage:";
const LINK_SECONDS = 12 * 3600; // same as a session

const headers = (extra = {}) => ({ Authorization: `Bearer ${key()}`, apikey: key(), ...extra });

async function call(path, init) {
  const res = await fetch(`${base()}/storage/v1${path}`, { ...init, signal: AbortSignal.timeout(15000) });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`Photo storage error (${res.status}): ${body.message || body.error || "request failed"}`);
  return body;
}

// Creates the private bucket once (1 MB per file, JPEG/PNG/WebP only).
export async function ensureBucket() {
  try {
    await call(`/bucket/${BUCKET}`, { headers: headers() });
  } catch {
    await call("/bucket", {
      method: "POST",
      headers: headers({ "Content-Type": "application/json" }),
      body: JSON.stringify({ id: BUCKET, name: BUCKET, public: false, file_size_limit: 1048576,
        allowed_mime_types: ["image/jpeg", "image/png", "image/webp"] }),
    });
  }
}

// dataUrl "data:image/jpeg;base64,...." -> uploaded file; returns its path in the bucket.
export async function uploadProof(taskId, dataUrl) {
  const m = /^data:(image\/(?:jpeg|png|webp));base64,(.+)$/s.exec(String(dataUrl));
  if (!m) throw new Error("The proof must be a JPEG, PNG or WebP image.");
  const path = `${encodeURIComponent(taskId)}.${m[1].split("/")[1].replace("jpeg", "jpg")}`;
  await call(`/object/${BUCKET}/${path}`, {
    method: "POST",
    headers: headers({ "Content-Type": m[1], "x-upsert": "true", "Cache-Control": "3600" }),
    body: Buffer.from(m[2], "base64"),
  });
  return path;
}

// Replaces "storage:<path>" proofs in a dataset with signed links (one request for all).
export async function signProofs(data) {
  const tasks = data.tasks.filter((t) => typeof t.proof === "string" && t.proof.startsWith(STORED));
  if (!tasks.length) return data;
  if (!storageEnabled()) {
    for (const t of tasks) delete t.proof;
    return data;
  }
  const paths = [...new Set(tasks.map((t) => t.proof.slice(STORED.length)))];
  const signed = await call(`/object/sign/${BUCKET}`, {
    method: "POST",
    headers: headers({ "Content-Type": "application/json" }),
    body: JSON.stringify({ expiresIn: LINK_SECONDS, paths }),
  });
  const url = new Map(signed.filter((s) => s.signedURL).map((s) => [s.path, `${base()}/storage/v1${s.signedURL}`]));
  for (const t of tasks) {
    const link = url.get(t.proof.slice(STORED.length));
    if (link) t.proof = link;
    else delete t.proof;
  }
  return data;
}
