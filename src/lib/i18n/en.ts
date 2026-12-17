import type { Messages } from "./es";

export const en: Messages = {
  app: { name: "QUALITYFLOW", tagline: "ISO 9001 quality management" },
  nav: {
    dashboard: "Dashboard", findings: "Findings", actions: "My actions", documents: "Documents",
    processes: "Processes", settings: "Settings", switchOrg: "Switch organization", signOut: "Sign out",
  },
  common: {
    save: "Save", cancel: "Cancel", create: "Create", add: "Add", filter: "Filter", all: "All",
    none: "Unassigned", reason: "Reason", date: "Date", responsible: "Owner", dueDate: "Due date",
    process: "Process", requirement: "Requirement", status: "Status", description: "Description",
    title: "Title", empty: "No records", back: "Back", overdue: "Overdue", noPermission: "You do not have permission",
  },
  findingKind: { nonconformity: "Nonconformity", observation: "Observation", improvement: "Improvement opportunity" },
  severity: { major: "Major", minor: "Minor" },
  findingStatus: {
    open: "Open", in_analysis: "In analysis", action_defined: "Action defined",
    in_implementation: "In implementation", pending_verification: "Pending verification",
    closed: "Closed", reopened: "Reopened",
  },
  findingSource: {
    internal_audit: "Internal audit", external_audit: "External audit", customer_complaint: "Customer complaint",
    process_monitoring: "Process monitoring", management_review: "Management review", supplier: "Supplier", other: "Other",
  },
  actionKind: { correction: "Correction", corrective: "Corrective action", improvement: "Improvement action" },
  actionStatus: { pending: "Pending", in_progress: "In progress", implemented: "Implemented", cancelled: "Cancelled" },
  rcaMethod: { five_whys: "5 whys", ishikawa: "Ishikawa", other: "Other" },
  ishikawa: {
    method: "Method", manpower: "People", machine: "Machines", material: "Materials",
    measurement: "Measurement", environment: "Environment",
  },
  effectiveness: { effective: "Effective", not_effective: "Not effective" },
  role: {
    org_admin: "Administrator", quality_manager: "Quality manager", auditor: "Auditor",
    process_owner: "Process owner", viewer: "Viewer",
  },
  dashboard: {
    openNc: "Open nonconformities", openObs: "Open observations and improvements",
    pendingVerification: "Pending verification", overdueFindings: "Overdue findings",
    pendingActions: "Pending actions", overdueActions: "Overdue actions",
    docsReview: "Documents due for review (30 days)", byStatus: "Findings by status",
    monthly: "Findings opened and closed per month", opened: "Opened", closedLbl: "Closed",
  },
};
