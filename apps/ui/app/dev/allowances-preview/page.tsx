import { PreviewLocaleBoundary } from "../PreviewLocaleBoundary";
import { notFound } from "next/navigation";
import { AllowancesPreview, TrainingLimitPreview } from "./preview";

export default async function Page({ searchParams }: { searchParams: Promise<{ training?: string }> }) {
  if (process.env.NODE_ENV === "production") notFound();
  const { training } = await searchParams;
  if (training === "free" || training === "premium" || training === "session") {
    return <PreviewLocaleBoundary language="ru"><TrainingLimitPreview sales={training !== "free"} session={training === "session"} /></PreviewLocaleBoundary>;
  }
  return <PreviewLocaleBoundary language="en"><AllowancesPreview /></PreviewLocaleBoundary>;
}
