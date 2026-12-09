export const ADMIN_AUDIT_ACTIONS = [
  "learner.configuration.read", "learner.defaults.updated", "learner.feature.updated", "user.qa.removed",
  "learner.group.created", "learner.group.updated",
  "notifications.configuration.read", "notifications.configuration.updated",
  "auth.sign_in",
  "auth.sign_in_denied",
  "auth.sign_out",
  "access.denied",
  "dictionary.registry.read",
  "dictionary.metadata.read",
  "dictionary.metadata.updated",
  "dictionary.content.read",
  "dictionary.publication.updated",
  "dictionary.audience.updated",
  "audit.journal.read",
  "user.registry.read",
  "user.profile.read",
  "user.activity.read",
  "user.access.read",
  "user.allowance.granted",
  "user.premium.granted",
  "user.testers.added",
  "user.testers.removed",
  "user.group.added",
  "user.group.removed",
  "feedback.registry.read",
  "support.request.updated",
  "feedback.detail.read",
  "operator.permissions.updated",
  "admission.approve", "admission.reject", "admission.revoke", "admission.invite", "admission.mode", "admission.auto_approve",
] as const;

export type AdminAuditAction = (typeof ADMIN_AUDIT_ACTIONS)[number];
export type AdminAuditOutcome = "success" | "denied" | "failure";

export type AdminAuditClientContext = {
  ipAddress: string | null;
  userAgent: string | null;
};

export type AdminAuditEvent = {
  id: string;
  occurredAt: string;
  operatorId: string | null;
  action: AdminAuditAction;
  target: string;
  outcome: AdminAuditOutcome;
  correlationId: string;
  clientContext: AdminAuditClientContext | null;
  changes?: { before: unknown; after: unknown };
};

export type AdminAuditRecord = {
  id: unknown;
  created_at: unknown;
  operator_user_id: unknown;
  action: unknown;
  outcome: unknown;
  target_type: unknown;
  target_id: unknown;
  request_id: unknown;
  client_ip: unknown;
  user_agent: unknown;
  change_details?: { before: unknown; after: unknown } | null;
};

const nullableText = (value: unknown): string | null =>
  typeof value === "string" && value.length > 0 ? value : null;

export function projectAdminAuditEvent(record: AdminAuditRecord): AdminAuditEvent | null {
  if (
    typeof record.id !== "string" ||
    typeof record.created_at !== "string" ||
    typeof record.request_id !== "string" ||
    !ADMIN_AUDIT_ACTIONS.includes(record.action as AdminAuditAction) ||
    !["success", "denied", "failure"].includes(String(record.outcome))
  ) return null;

  const clientIp = nullableText(record.client_ip);
  const userAgent = nullableText(record.user_agent);
  const targetType = nullableText(record.target_type);
  const targetId = nullableText(record.target_id);

  return {
    id: record.id,
    occurredAt: record.created_at,
    operatorId: nullableText(record.operator_user_id),
    action: record.action as AdminAuditAction,
    target: [targetType, targetId].filter(Boolean).join(": ") || "Нет данных",
    outcome: record.outcome as AdminAuditOutcome,
    correlationId: record.request_id,
    ...(record.change_details ? { changes: record.change_details } : {}),
    clientContext: clientIp || userAgent ? { ipAddress: clientIp, userAgent } : null,
  };
}
