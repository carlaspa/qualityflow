import { PGlite } from "@electric-sql/pglite";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { decryptSecret, encryptSecret } from "@/lib/crypto";
import { safeFileName, sha256Hex, validateUpload } from "@/lib/files";
import { FINDING_KINDS, FINDING_STATUSES, newFindingSchema, nextStatuses } from "@/lib/domain/findings";
import { en } from "@/lib/i18n/en";
import { es } from "@/lib/i18n/es";
import { pt } from "@/lib/i18n/pt";

describe("cifrado de tokens", () => {
  const key = Buffer.alloc(32, 7).toString("base64");
  it("cifra y descifra", () => {
    const enc = encryptSecret("1//refresh-token-de-google", key);
    expect(enc.startsWith("v1.")).toBe(true);
    expect(enc).not.toContain("refresh-token");
    expect(decryptSecret(enc, key)).toBe("1//refresh-token-de-google");
  });
  it("detecta alteraciones y clave incorrecta", () => {
    const enc = encryptSecret("secreto", key);
    const parts = enc.split(".");
    parts[3] = Buffer.from("otro-contenido").toString("base64");
    expect(() => decryptSecret(parts.join("."), key)).toThrow();
    expect(() => decryptSecret(enc, Buffer.alloc(32, 8).toString("base64"))).toThrow();
  });
  it("rechaza claves de largo incorrecto", () => {
    expect(() => encryptSecret("x", Buffer.alloc(16).toString("base64"))).toThrow(/32 bytes/);
  });
});

describe("validación de archivos", () => {
  const pdf = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x37]);
  it("acepta un PDF real", () => expect(validateUpload("informe.pdf", pdf)).toMatchObject({ ok: true, mime: "application/pdf" }));
  it("rechaza un ejecutable renombrado como PDF", () => {
    expect(validateUpload("informe.pdf", new Uint8Array([0x4d, 0x5a, 0x90, 0x00]))).toMatchObject({ ok: false });
  });
  it("rechaza extensiones no permitidas", () => expect(validateUpload("x.exe", pdf)).toMatchObject({ ok: false }));
  it("limpia nombres peligrosos", () => {
    expect(safeFileName("../../etc/Acción Correctiva #3.pdf")).toBe("Accion_Correctiva_3.pdf");
  });
  it("calcula SHA-256", async () => {
    expect(await sha256Hex(new TextEncoder().encode("abc"))).toBe("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
  });
});

describe("esquemas de entrada", () => {
  const base = { kind: "nonconformity", title: "T", description: "D", source: "other", detected_on: "2026-12-01", severity: "" };
  it("exige severidad en no conformidades", () => {
    expect(newFindingSchema.safeParse(base).success).toBe(false);
    expect(newFindingSchema.safeParse({ ...base, severity: "minor" }).success).toBe(true);
  });
  it("las observaciones no requieren severidad", () => {
    expect(newFindingSchema.safeParse({ ...base, kind: "observation" }).success).toBe(true);
  });
});

describe("traducciones", () => {
  const keys = (o: object, p = ""): string[] =>
    Object.entries(o).flatMap(([k, v]) => (typeof v === "object" ? keys(v, `${p}${k}.`) : [`${p}${k}`]));
  it("inglés y portugués tienen las mismas claves que español", () => {
    expect(keys(en).sort()).toEqual(keys(es).sort());
    expect(keys(pt).sort()).toEqual(keys(es).sort());
  });
});

describe("las transiciones de la interfaz coinciden con las de la base", () => {
  it("para cada tipo y cada par de estados", async () => {
    const db = await PGlite.create();
    await db.exec(readFileSync(join(__dirname, "supabase_stub.sql"), "utf8"));
    const dir = join(__dirname, "..", "supabase", "migrations");
    for (const f of readdirSync(dir).filter((f) => f.endsWith(".sql") && !/_supabase_platform|_worker_schedule/.test(f)).sort()) {
      await db.exec(readFileSync(join(dir, f), "utf8"));
    }
    for (const kind of FINDING_KINDS) {
      for (const from of FINDING_STATUSES) {
        const { rows } = await db.query<{ to: string }>(
          `select t::text as to from unnest(enum_range(null::public.finding_status)) t
           where app.finding_transition_allowed($1::public.finding_kind, $2::public.finding_status, t) order by 1`,
          [kind, from]);
        expect([...nextStatuses(kind, from)].sort(), `${kind} desde ${from}`).toEqual(rows.map((r) => r.to).sort());
      }
    }
  });
});
