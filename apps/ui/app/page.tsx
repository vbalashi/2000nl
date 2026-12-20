import {TrainingBootstrapShell} from "@/components/training/pilot/TrainingBootstrapShell";
import {InterfaceCatalogBoundary} from "@/components/system/InterfaceCatalogBoundary";
import {PublicProductLinks} from "@/components/legal/PublicProductLinks";
import {publicLegalEnabled} from "@/lib/legal/managedTerms";
import React from "react";
import HomePage from "./HomePage";
import { readCollectionPreviews } from "@/lib/previewServer";
import { CollectionPreviewProvider } from "@/lib/collectionPreview";
import { VocabularyFilterReviewBoundary } from "./dev/vocabulary-filter-review/VocabularyFilterReview";

// Revalidate the document on every navigation; content-hashed JS stays immutable.
export const dynamic = "force-dynamic";

export default async function Page() {
  const publicLinks = <PublicProductLinks showPolicies={publicLegalEnabled()} />;
  const collections = await readCollectionPreviews();
  const home = <CollectionPreviewProvider value={collections}>
    <HomePage publicLinks={publicLinks} />
  </CollectionPreviewProvider>;

  return (
    <InterfaceCatalogBoundary fallback={<>
      <TrainingBootstrapShell interfaceLanguage="en" interfaceLanguageReady={false} />
      {publicLinks}
    </>}>
      {process.env.NODE_ENV === "production" ? home : <VocabularyFilterReviewBoundary>{home}</VocabularyFilterReviewBoundary>}
    </InterfaceCatalogBoundary>
  );
}
