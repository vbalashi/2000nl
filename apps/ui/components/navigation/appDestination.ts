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
) => {
  const url = new URL(currentUrl);
  if (destination === "training") {
    url.searchParams.delete("destination");
  } else {
    url.searchParams.set("destination", destination);
  }
  return `${url.pathname}${url.search}${url.hash}`;
};
