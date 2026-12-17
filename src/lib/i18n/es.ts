/** Textos en español (idioma base). en.ts y pt.ts deben tener las mismas claves. */
export const es = {
  app: { name: "QUALITYFLOW", tagline: "Gestión de calidad ISO 9001" },
  nav: {
    dashboard: "Panel de control", findings: "Hallazgos", actions: "Mis acciones",
    documents: "Documentos", processes: "Procesos", settings: "Configuración",
    switchOrg: "Cambiar de organización", signOut: "Salir",
  },
  common: {
    save: "Guardar", cancel: "Cancelar", create: "Crear", add: "Agregar", filter: "Filtrar",
    all: "Todos", none: "Sin asignar", reason: "Motivo", date: "Fecha", responsible: "Responsable",
    dueDate: "Fecha comprometida", process: "Proceso", requirement: "Requisito", status: "Estado",
    description: "Descripción", title: "Título", empty: "No hay registros", back: "Volver",
    overdue: "Vencido", noPermission: "No tenés permiso para esta acción",
  },
  findingKind: { nonconformity: "No conformidad", observation: "Observación", improvement: "Oportunidad de mejora" },
  severity: { major: "Mayor", minor: "Menor" },
  findingStatus: {
    open: "Abierta", in_analysis: "En análisis", action_defined: "Acción definida",
    in_implementation: "En implementación", pending_verification: "Pendiente de verificación",
    closed: "Cerrada", reopened: "Reabierta",
  },
  findingSource: {
    internal_audit: "Auditoría interna", external_audit: "Auditoría externa",
    customer_complaint: "Reclamo de cliente", process_monitoring: "Seguimiento de procesos",
    management_review: "Revisión por la dirección", supplier: "Proveedor", other: "Otra",
  },
  actionKind: { correction: "Corrección", corrective: "Acción correctiva", improvement: "Acción de mejora" },
  actionStatus: { pending: "Pendiente", in_progress: "En curso", implemented: "Implementada", cancelled: "Cancelada" },
  rcaMethod: { five_whys: "5 porqués", ishikawa: "Ishikawa", other: "Otro" },
  ishikawa: {
    method: "Método", manpower: "Mano de obra", machine: "Máquinas y equipos",
    material: "Materiales", measurement: "Medición", environment: "Entorno",
  },
  effectiveness: { effective: "Eficaz", not_effective: "No eficaz" },
  role: {
    org_admin: "Administrador", quality_manager: "Responsable de calidad", auditor: "Auditor",
    process_owner: "Responsable de proceso", viewer: "Consulta",
  },
  dashboard: {
    openNc: "No conformidades abiertas", openObs: "Observaciones y mejoras abiertas",
    pendingVerification: "Pendientes de verificación", overdueFindings: "Hallazgos vencidos",
    pendingActions: "Acciones pendientes", overdueActions: "Acciones vencidas",
    docsReview: "Documentos a revisar (30 días)", byStatus: "Hallazgos por estado",
    monthly: "Hallazgos registrados y cerrados por mes", opened: "Registrados", closedLbl: "Cerrados",
  },
} as const;

type Widen<T> = { [K in keyof T]: T[K] extends string ? string : Widen<T[K]> };
export type Messages = Widen<typeof es>;
