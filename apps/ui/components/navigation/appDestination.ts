export type PrimaryAppDestination =
  "training" | "library" | "statistics" | "settings";
export type SecondaryAppDestination = "history" | "billing";
export type AppDestination = PrimaryAppDestination | SecondaryAppDestination;
export type PrimaryNavigationDestination = Exclude<
  PrimaryAppDestination,
  "settings"
>;

export const TRAINING_HISTORY_DESTINATION: SecondaryAppDestination = "history";

export const BILLING_SETTINGS_DESTINATION = "billing";
export const BILLING_SETTINGS_HREF = `/?destination=${BILLING_SETTINGS_DESTINATION}`;

export const parseAppDestination = (value: string | null): AppDestination => {
  if (value === "library") return "library";
  if (value === TRAINING_HISTORY_DESTINATION) {
    return TRAINING_HISTORY_DESTINATION;
  }
  if (
    value === "statistics" ||
    value === "settings" ||
    value === BILLING_SETTINGS_DESTINATION
  ) {
    return value;
  }
  return "training";
};

export const appDestinationUrl = (
  currentUrl: string,
  destination: AppDestination,
  progress?: ProgressLocation,
) => {
  const url = new URL(currentUrl);
  if (url.searchParams.get("destination") === "statistics" || progress) {
    for (const key of ["view", "goal", "topic", "entry"]) url.searchParams.delete(key);
  }
  if (destination === "training") {
    url.searchParams.delete("destination");
  } else {
    url.searchParams.set("destination", destination);
  }
  if (destination === "statistics" && progress?.view === "words") {
    url.searchParams.set("view", "words");
    for (const key of ["goal", "topic", "entry"] as const) {
      if (progress[key]) url.searchParams.set(key, progress[key]);
    }
  }
  return `${url.pathname}${url.search}${url.hash}`;
};

export type ProgressLocation = {
  view: "words" | "statistics";
  goal?: string;
  topic?: string;
  entry?: string;
};

export function progressLocation(url: string): ProgressLocation {
  const params = new URL(url).searchParams;
  if (params.get("destination") !== "statistics" || params.get("view") !== "words") {
    return { view: "statistics" };
  }
  return {
    view: "words",
    goal: params.get("goal") || undefined,
    topic: params.get("topic") || undefined,
    entry: params.get("entry") || undefined,
  };
}
