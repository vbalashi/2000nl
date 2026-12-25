import { readCollectionPreviews } from "@/lib/previewServer";
import { CollectionPreviewProvider } from "@/lib/collectionPreview";
import { notFound } from "next/navigation";
import { InterfaceCatalogBoundary } from "@/components/system/InterfaceCatalogBoundary";
import { PublicCatalog } from "@/components/guest/CollectionAlternatives";
import { publicCatalogUrl, publicDestination } from "@/lib/collections/publicDestination";
import { CollectionDiagnostics } from "@/components/guest/CollectionDiagnostics";
import HomePage from "../../HomePage";

export const dynamic = "force-dynamic";

export default async function CollectionPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  if (!publicDestination(slug)) notFound();
  return <InterfaceCatalogBoundary>
    {process.env.COLLECTION_DIAGNOSTICS_ENABLED === "true" && <CollectionDiagnostics />}
    <PublicCatalog url={publicCatalogUrl(process.env.PUBLIC_COLLECTIONS_URL)}>
      <CollectionPreviewProvider value={await readCollectionPreviews()}>
        <HomePage key={slug} collectionSlug={slug} />
      </CollectionPreviewProvider>
    </PublicCatalog>
  </InterfaceCatalogBoundary>;
}
