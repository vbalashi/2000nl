import { notFound } from "next/navigation";
import { CheckoutJourneyPreview } from "./preview";

export default async function Page({ searchParams }: { searchParams: Promise<{ plan?: string; result?: string }> }) {
  if (process.env.NODE_ENV !== "development") notFound();

  const params = await searchParams;
  const plan = params.plan === "month" ? "month" : "year";
  const result = params.result === "paid" || params.result === "cancelled" ? params.result : undefined;
  return <CheckoutJourneyPreview initialPlan={plan} result={result} />;
}
