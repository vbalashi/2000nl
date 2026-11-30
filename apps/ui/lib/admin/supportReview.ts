import "server-only";
import { requireAdmin } from "./adminAccess";
import { writeAdminAuditEvent } from "./adminAuditRepository";

export const reviewPageSize = 25;
export const supportStatuses = ["new", "in_progress", "closed"] as const;
export const reviewId = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function requireFeedbackReviewer(request: Request) {
  return requireAdmin(request, "owner");
}

export async function auditReview(
  operator: Awaited<ReturnType<typeof requireFeedbackReviewer>>,
  targetType: string,
  targetId: string,
  action: "feedback.registry.read" | "feedback.detail.read",
) {
  await writeAdminAuditEvent({
    operatorUserId: operator.userId, action, outcome: "success", targetType, targetId,
    requestId: operator.requestId, context: operator.clientContext,
  });
}
