"use client";

import { PendingLabel } from "@/components/practice/ui/ReadPlaceholder";
import { createContext, useContext, useLayoutEffect, useState } from "react";
import { Bookmark } from "lucide-react";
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
  blocked?: boolean;
  onOpen: (trainingId: string) => void;
};

export const PickSavingContext = createContext<PickSaving | null>(null);

export function SavePick({ collection, locale }: { collection: CollectionPreview; locale: InterfaceLanguage }) {
  const saving = useContext(PickSavingContext);
  const [status, setStatus] = useState<"idle" | "saving" | "resolved" | "error">("idle");
  const { accountTrainingSetups } = getUiMessages(locale);
  const draft = saving?.draftFor(collection);
  // A deliberately renamed or resized Pick is already saved. A narrower
  // Library search inside that same collection is a separate training.
  const key = draft && trainingMaterialKey(draft);
  const saved = saving?.account.status === "ready" && key && saving.account.snapshot.document.trainings.find(
    item => item.languageCode === collection.language && trainingMaterialKey(item.draft) === key,
  );
  // A concurrent save may return a different ID in the refreshed snapshot.
  // Only the cover that initiated this request can open the accepted training.
  useLayoutEffect(() => {
    if (status !== "resolved") return;
    setStatus(saved ? "idle" : "error");
    if (saved && !saving?.blocked) saving?.onOpen(saved.id);
  }, [status, saved, saving]);

  if (!saving || !draft) return null;
  const { account, onOpen, blocked } = saving;
  if (account.status === "error") return <>
    <ActionButton onClick={() => void account.reload()}>{accountTrainingSetups.retry}</ActionButton>
    <p role="alert">{accountTrainingSetups.loadFailed}</p>
  </>;

  return <>
    <ActionButton disabled={blocked || account.pending || account.status !== "ready" || (!saved && !draft.modes.length)}
      onClick={async () => {
        if (saved) return onOpen(saved.id);
        setStatus("saving");
        const result = await account.save({
          id: crypto.randomUUID(), name: collection.title.slice(0, 160),
          languageCode: collection.language, draft,
        }, true);
        setStatus(result === "saved" || result === "conflict" ? "resolved" : "error");
      }}>
      <Bookmark size={15} aria-hidden />
      <span aria-live="polite"><PendingLabel pending={status === "saving"}>{catalogCopy(locale).saveTraining}</PendingLabel></span>
    </ActionButton>
    {status === "error" && !saved && <p role="alert">{accountTrainingSetups.saveFailed}</p>}
  </>;
}
