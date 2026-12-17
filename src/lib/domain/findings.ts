import { z } from "zod";

export const FINDING_KINDS = ["nonconformity", "observation", "improvement"] as const;
export const FINDING_STATUSES = [
  "open", "in_analysis", "action_defined", "in_implementation",
  "pending_verification", "closed", "reopened",
] as const;
export const FINDING_SOURCES = [
  "internal_audit", "external_audit", "customer_complaint", "process_monitoring",
  "management_review", "supplier", "other",
] as const;
export const ACTION_KINDS = ["correction", "corrective", "improvement"] as const;
export const ISHIKAWA_CATEGORIES = ["method", "manpower", "machine", "material", "measurement", "environment"] as const;

export type FindingKind = (typeof FINDING_KINDS)[number];
export type FindingStatus = (typeof FINDING_STATUSES)[number];

/**
 * Espejo de app.finding_transition_allowed() para mostrar los botones
 * correctos. La regla que manda es la de la base de datos: si esta tabla
 * se desactualiza, la base rechaza la transición igual.
 */
const NC_TRANSITIONS: Record<FindingStatus, FindingStatus[]> = {
  open: ["in_analysis"],
  in_analysis: ["action_defined"],
  action_defined: ["in_implementation", "in_analysis"],
  in_implementation: ["pending_verification", "action_defined"],
  pending_verification: ["closed", "reopened", "in_implementation"],
  closed: ["reopened"],
  reopened: ["in_analysis"],
};
const OTHER_TRANSITIONS: Record<FindingStatus, FindingStatus[]> = {
  open: ["in_analysis", "closed"],
  in_analysis: ["action_defined", "closed"],
  action_defined: ["in_implementation", "closed"],
  in_implementation: ["closed"],
  pending_verification: [],
  closed: ["reopened"],
  reopened: ["in_analysis", "closed"],
};

export function nextStatuses(kind: FindingKind, status: FindingStatus): FindingStatus[] {
  return (kind === "nonconformity" ? NC_TRANSITIONS : OTHER_TRANSITIONS)[status] ?? [];
}
export const needsReason = (to: FindingStatus) => to === "closed" || to === "reopened";

const optionalUuid = z.preprocess((v) => (v === "" || v == null ? null : v), z.uuid().nullable());
const optionalDate = z.preprocess((v) => (v === "" || v == null ? null : v), z.iso.date().nullable());
const text = (max: number) => z.string().trim().min(1, "Campo obligatorio").max(max);

export const newFindingSchema = z
  .object({
    kind: z.enum(FINDING_KINDS),
    severity: z.preprocess((v) => (v === "" ? null : v), z.enum(["major", "minor"]).nullable()),
    title: text(200),
    description: text(5000),
    objective_evidence: z.string().trim().max(5000).optional().default(""),
    source: z.enum(FINDING_SOURCES),
    process_id: optionalUuid,
    requirement_id: optionalUuid,
    responsible_id: optionalUuid,
    detected_on: z.iso.date(),
    due_date: optionalDate,
  })
  .refine((v) => v.kind !== "nonconformity" || v.severity !== null, {
    message: "Una no conformidad debe clasificarse como mayor o menor",
    path: ["severity"],
  });

export const actionSchema = z.object({
  kind: z.enum(ACTION_KINDS),
  description: text(2000),
  responsible_id: optionalUuid,
  due_date: optionalDate,
});

export const implementSchema = z.object({
  implemented_at: z.iso.date(),
  implementation_notes: text(3000),
});

export const rcaSchema = z.object({
  method: z.enum(["five_whys", "ishikawa", "other"]),
  root_cause: z.string().trim().max(3000),
  whys: z.array(z.string().trim().max(500)).max(7),
  categories: z.record(z.string(), z.string().trim().max(2000)),
});

export const effectivenessSchema = z.object({
  method: text(500),
  result: z.enum(["effective", "not_effective"]),
  evidence: text(3000),
});

export const transitionSchema = z.object({
  to: z.enum(FINDING_STATUSES),
  reason: z.string().trim().max(1000).optional().default(""),
});

export function isOverdue(due: string | null, status?: string) {
  if (!due || status === "closed") return false;
  return due < new Date().toISOString().slice(0, 10);
}
