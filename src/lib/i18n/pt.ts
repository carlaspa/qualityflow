import type { Messages } from "./es";

export const pt: Messages = {
  app: { name: "QUALITYFLOW", tagline: "Gestão da qualidade ISO 9001" },
  nav: {
    dashboard: "Painel", findings: "Constatações", actions: "Minhas ações", documents: "Documentos",
    processes: "Processos", settings: "Configurações", switchOrg: "Trocar de organização", signOut: "Sair",
  },
  common: {
    save: "Salvar", cancel: "Cancelar", create: "Criar", add: "Adicionar", filter: "Filtrar", all: "Todos",
    none: "Sem responsável", reason: "Motivo", date: "Data", responsible: "Responsável", dueDate: "Prazo",
    process: "Processo", requirement: "Requisito", status: "Situação", description: "Descrição",
    title: "Título", empty: "Sem registros", back: "Voltar", overdue: "Vencido", noPermission: "Você não tem permissão",
  },
  findingKind: { nonconformity: "Não conformidade", observation: "Observação", improvement: "Oportunidade de melhoria" },
  severity: { major: "Maior", minor: "Menor" },
  findingStatus: {
    open: "Aberta", in_analysis: "Em análise", action_defined: "Ação definida",
    in_implementation: "Em implementação", pending_verification: "Aguardando verificação",
    closed: "Encerrada", reopened: "Reaberta",
  },
  findingSource: {
    internal_audit: "Auditoria interna", external_audit: "Auditoria externa", customer_complaint: "Reclamação de cliente",
    process_monitoring: "Monitoramento de processos", management_review: "Análise crítica", supplier: "Fornecedor", other: "Outra",
  },
  actionKind: { correction: "Correção", corrective: "Ação corretiva", improvement: "Ação de melhoria" },
  actionStatus: { pending: "Pendente", in_progress: "Em andamento", implemented: "Implementada", cancelled: "Cancelada" },
  rcaMethod: { five_whys: "5 porquês", ishikawa: "Ishikawa", other: "Outro" },
  ishikawa: {
    method: "Método", manpower: "Mão de obra", machine: "Máquinas", material: "Materiais",
    measurement: "Medição", environment: "Meio ambiente",
  },
  effectiveness: { effective: "Eficaz", not_effective: "Não eficaz" },
  role: {
    org_admin: "Administrador", quality_manager: "Responsável pela qualidade", auditor: "Auditor",
    process_owner: "Dono do processo", viewer: "Consulta",
  },
  dashboard: {
    openNc: "Não conformidades abertas", openObs: "Observações e melhorias abertas",
    pendingVerification: "Aguardando verificação", overdueFindings: "Constatações vencidas",
    pendingActions: "Ações pendentes", overdueActions: "Ações vencidas",
    docsReview: "Documentos a revisar (30 dias)", byStatus: "Constatações por situação",
    monthly: "Constatações registradas e encerradas por mês", opened: "Registradas", closedLbl: "Encerradas",
  },
};
