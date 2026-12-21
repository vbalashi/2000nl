import { notFound } from "next/navigation";
import { PreviewLocaleBoundary } from "../PreviewLocaleBoundary";
import { SearchComparisonPreview } from "./preview";
export default function Page() {
  if (process.env.NODE_ENV === "production") notFound();
  return <PreviewLocaleBoundary language="en"><SearchComparisonPreview /></PreviewLocaleBoundary>;
}
