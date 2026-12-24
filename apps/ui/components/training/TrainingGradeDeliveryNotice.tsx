"use client";

import React from "react";
import { TransientNotice } from "@/components/system/TransientNotice";
import { getInterfaceCatalog, localizedField } from "@/lib/i18n/catalog";
import type { OnboardingLanguage } from "@/lib/onboardingI18n";
import {
  dismissGradeRejection,
  startTrainingGradeDelivery,
  unreadGradeRejection,
} from "@/lib/training/trainingGradeOutbox";

export function TrainingGradeDeliveryNotice({ userId, language }: {
  userId: string;
  language: OnboardingLanguage;
}) {
  const [rejected, setRejected] = React.useState<string | null>(null);
  React.useEffect(() => {
    setRejected(unreadGradeRejection(userId));
    return startTrainingGradeDelivery(userId, result => setRejected(result.grade.request.clientEventId));
  }, [userId]);

  if (!rejected) return null;
  return (
    <div className="fixed inset-x-4 top-[calc(env(safe-area-inset-top,0px)+1rem)] z-[80] mx-auto max-w-md">
      <TransientNotice tone="error" dismissLabel={getInterfaceCatalog(language).senseCard.dismiss}
        onDismiss={() => {
          dismissGradeRejection(userId, rejected);
          setRejected(null);
        }}>
        {localizedField("trainingSetup", "gradeRejected")[language]}
      </TransientNotice>
    </div>
  );
}
