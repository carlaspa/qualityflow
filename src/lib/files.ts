/**
 * Validación de archivos subidos como evidencia. No se confía en la
 * extensión ni en el tipo que declara el navegador: se verifica la firma
 * binaria del contenido.
 */
export const MAX_FILE_BYTES = 25 * 1024 * 1024;

type Kind = { mime: string; ext: string[]; check: (b: Uint8Array) => boolean };

const starts = (b: Uint8Array, sig: number[], offset = 0) => sig.every((v, i) => b[offset + i] === v);
const isZip = (b: Uint8Array) => starts(b, [0x50, 0x4b, 0x03, 0x04]);
const isText = (b: Uint8Array) => {
  const n = Math.min(b.length, 4096);
  for (let i = 0; i < n; i++) if (b[i] === 0) return false;
  return true;
};

const KINDS: Kind[] = [
  { mime: "application/pdf", ext: ["pdf"], check: (b) => starts(b, [0x25, 0x50, 0x44, 0x46, 0x2d]) },
  { mime: "image/png", ext: ["png"], check: (b) => starts(b, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]) },
  { mime: "image/jpeg", ext: ["jpg", "jpeg"], check: (b) => starts(b, [0xff, 0xd8, 0xff]) },
  { mime: "image/webp", ext: ["webp"], check: (b) => starts(b, [0x52, 0x49, 0x46, 0x46]) && starts(b, [0x57, 0x45, 0x42, 0x50], 8) },
  { mime: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", ext: ["docx"], check: isZip },
  { mime: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", ext: ["xlsx"], check: isZip },
  { mime: "application/vnd.openxmlformats-officedocument.presentationml.presentation", ext: ["pptx"], check: isZip },
  { mime: "text/plain", ext: ["txt"], check: isText },
  { mime: "text/csv", ext: ["csv"], check: isText },
];

export type FileCheck = { ok: true; mime: string; safeName: string } | { ok: false; error: string };

export function validateUpload(fileName: string, bytes: Uint8Array): FileCheck {
  if (bytes.length === 0) return { ok: false, error: "El archivo está vacío" };
  if (bytes.length > MAX_FILE_BYTES) return { ok: false, error: "El archivo supera los 25 MB" };
  const ext = fileName.toLowerCase().split(".").pop() ?? "";
  const kind = KINDS.find((k) => k.ext.includes(ext));
  if (!kind) return { ok: false, error: `Tipo de archivo no permitido (.${ext})` };
  if (!kind.check(bytes)) return { ok: false, error: "El contenido no coincide con la extensión del archivo" };
  return { ok: true, mime: kind.mime, safeName: safeFileName(fileName) };
}

/** Nombre seguro: sin rutas, sin caracteres raros, con extensión. */
export function safeFileName(name: string): string {
  const base = name.split(/[\\/]/).pop() ?? "archivo";
  const cleaned = base
    .normalize("NFD").replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-zA-Z0-9._-]+/g, "_")
    .replace(/_+/g, "_")
    .replace(/^[._]+/, "");
  return (cleaned || "archivo").slice(0, 120);
}

export async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", bytes as BufferSource);
  return Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, "0")).join("");
}
