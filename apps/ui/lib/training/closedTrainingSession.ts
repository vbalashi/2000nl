import { withPlatformRequestTimeout } from "@/lib/platform/platformFetchWithTimeout";
import { findClosedTrainingSession } from "./sessionResumeStore";
import { recoverTrainingRun } from "./trainingRunRecovery";
import type { TrainingOperation } from "./trainingOperationScope";
import { selectionDraft } from "./setups/selectionDraft";
import { isTrainingSetupDraft } from "./setups/model";

/** Preview only server-confirmed unfinished work. No card is selected here. */
export async function previewClosedTraining(userId: string, operation: TrainingOperation) {
  const saved = await findClosedTrainingSession(userId);
  if (!saved || !operation.isCurrent()) return null;
  const { record } = saved;
  const draft = selectionDraft({
    ...record, family: record.family ?? "meaning",
    listValue: record.listId && record.listType ? `${record.listType}:${record.listId}` : "",
  });
  if (!isTrainingSetupDraft(draft)) return null;
  // An optional preview must not leave the normal Start action pending
  // indefinitely when a device reconnects to an unresponsive network.
  const result = await withPlatformRequestTimeout(
    () => recoverTrainingRun(userId, record, operation), operation.signal, 5_000,
  );
  if (result.kind !== "resumable" || !saved.isCurrent() || result.snapshot.sessionId !== record.sessionId) return null;
  const { snapshot } = result;
  return {
    ...saved,
    overview: {
      id: record.sessionId, languageCode: record.languageCode, trainingId: record.trainingId,
      draft, reviewTiming: record.focusFilter.reviewTiming,
      completed: snapshot.completedActions ?? snapshot.members.filter(member => member.consumedAt).length,
      total: snapshot.plannedTotal,
    },
  };
}

export type ClosedTrainingPreview = NonNullable<Awaited<ReturnType<typeof previewClosedTraining>>>;
