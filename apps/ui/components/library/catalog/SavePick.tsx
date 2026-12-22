"use client";

import { createContext, useContext, useState } from "react";
import { Bookmark, Check } from "lucide-react";
import { ActionButton } from "@/components/practice/ui/ActionButton";
import type { CollectionPreview } from "@/lib/collectionPreview";
import type { InterfaceLanguage } from "@/lib/i18n/registry";
import { trainingMaterialKey } from "@/lib/training/activity/material";
import type { TrainingSetupDraft } from "@/lib/training/setups/types";
import type { useAccountTrainingSetups } from "@/lib/training/setups/useAccountTrainingSetups";
import { getUiMessages } from "@/lib/uiMessages";
import { catalogCopy } from "./copy";

type PickSaving = {
  account: Pick<ReturnType<typeof useAccountTrainingSetups>, "snapshot" | "pending" | "status" | "save" | "reload">;
  draftFor: (collection: CollectionPreview) => TrainingSetupDraft;
};

export const PickSavingContext = createContext<PickSaving | null>(null);

export function SavePick({ collection, locale }: { collection: CollectionPreview; locale: InterfaceLanguage }) {
  const saving = useContext(PickSavingContext);
  const [failed, setFailed] = useState(false);
  if (!saving) return null;
  const { account, draftFor } = saving;
  const { materialPreferences, accountTrainingSetups } = getUiMessages(locale);
  const draft = draftFor(collection);
  // A deliberately renamed or resized Pick is already saved. A narrower
  // Library search inside that same collection is a separate training.
  const key = trainingMaterialKey(draft);
  const saved = account.status === "ready" && key && account.snapshot.document.trainings.some(
    item => item.languageCode === collection.language && trainingMaterialKey(item.draft) === key,
  );
  if (account.status === "error") return <>
    <ActionButton onClick={() => void account.reload()}>{accountTrainingSetups.retry}</ActionButton>
    <p role="alert">{accountTrainingSetups.loadFailed}</p>
  </>;

  async function save() {
    setFailed(false);
    const result = await account.save({
      id: crypto.randomUUID(), name: collection.title.slice(0, 160),
      languageCode: collection.language, draft,
    }, true);
    // A concurrent save returns the refreshed document. Its membership
    // determines whether this button reads Saved or offers a retry.
    setFailed(result !== "saved");
  }

  return <>
    <ActionButton onClick={save} disabled={Boolean(saved) || account.pending || account.status !== "ready" || !draft.modes.length}>
      {saved ? <Check size={16} aria-hidden /> : <Bookmark size={16} aria-hidden />}
      <span aria-live="polite">{saved ? materialPreferences.saved
        : account.pending ? materialPreferences.saving : catalogCopy(locale).saveTraining}</span>
    </ActionButton>
    {failed && !saved && <p role="alert">{accountTrainingSetups.saveFailed}</p>}
  </>;
}
