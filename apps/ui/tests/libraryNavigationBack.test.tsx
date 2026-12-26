import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { LibraryDestination } from "@/components/navigation/LibraryDestination";
import { catalogCopy } from "@/components/library/catalog/copy";

vi.mock("@/components/training/wordlist/DictionarySearchTab", () => ({
  createDictionarySearchTabState: () => ({query: ""}),
  DictionarySearchTab: () => null,
}));
vi.mock("@/components/library/organization/PersonalCollections", () => ({PersonalCollections: () => null}));
vi.mock("@/components/library/sharing/SharedCollectionsWorkspace", () => ({
  SharedCollectionsWorkspace: ({onAdd}: {onAdd: () => void}) => <button onClick={onAdd}>Add invitation</button>,
}));

const demo = {id: "demo", name: "Demo 01", type: "curated" as const, language_code: "nl", description: "A1 · Demo"};
const props = {
  userId: "library-back", language: "nl", translationLang: "en", interfaceLanguage: "en" as const,
  lists: [demo], activeList: null, onReloadLists: vi.fn(),
};
const button = (name: string | RegExp) => screen.getByRole("button", {name});
const back = async () => {
  await waitFor(() => expect(history.state?.__backLayer).toBeTruthy());
  history.back();
};
afterEach(() => { vi.unstubAllEnvs(); });

test("Back dismisses the invitation first, then visits the preceding Library tabs", async () => {
  vi.stubEnv("NEXT_PUBLIC_COLLECTION_ORGANIZATION_ENABLED", "true");
  vi.stubEnv("NEXT_PUBLIC_COLLECTION_SHARING_ENABLED", "true");
  render(<LibraryDestination {...props} open />);
  fireEvent.click(button("Collections"));
  fireEvent.click(button("Shared"));
  fireEvent.click(button("Add invitation"));
  expect(screen.getByRole("textbox")).toBeInTheDocument();
  await back();
  await waitFor(() => expect(screen.queryByRole("textbox")).toBeNull());
  expect(button("Shared")).toHaveAttribute("aria-current", "page");
  await back();
  await waitFor(() => expect(button("Collections")).toHaveAttribute("aria-current", "page"));
  await back();
  await waitFor(() => expect(button("Words")).toHaveAttribute("aria-current", "page"));
  await waitFor(() => expect(history.state?.__backLayer).toBeFalsy());
});

test("Back from an editorial preview follows its in-app Back button, then leaves Picks", async () => {
  render(<LibraryDestination {...props} open />);
  const picks = catalogCopy("en").tab;
  fireEvent.click(button(picks));
  fireEvent.click(button(/Demo 01/));
  expect(button("Back · " + picks)).toBeInTheDocument();
  await back();
  await waitFor(() => expect(screen.queryByRole("button", {name: "Back · " + picks})).toBeNull());
  expect(button(picks)).toHaveAttribute("aria-current", "page");
  await back();
  await waitFor(() => expect(button("Words")).toHaveAttribute("aria-current", "page"));
  await waitFor(() => expect(history.state?.__backLayer).toBeFalsy());
});

test("a hidden invitation cannot consume another tab's Back and retains its draft", async () => {
  vi.stubEnv("NEXT_PUBLIC_COLLECTION_ORGANIZATION_ENABLED", "true");
  vi.stubEnv("NEXT_PUBLIC_COLLECTION_SHARING_ENABLED", "true");
  render(<LibraryDestination {...props} open />);
  fireEvent.click(button("Shared"));
  fireEvent.click(button("Add invitation"));
  fireEvent.change(screen.getByRole("textbox"), {target: {value: "draft"}});
  fireEvent.click(button("Collections"));
  await back();
  await waitFor(() => expect(button("Shared")).toHaveAttribute("aria-current", "page"));
  expect(screen.getByRole("textbox")).toHaveValue("draft");
  await back();
  await waitFor(() => expect(screen.queryByRole("textbox")).toBeNull());
  await back();
  await waitFor(() => expect(button("Words")).toHaveAttribute("aria-current", "page"));
  await waitFor(() => expect(history.state?.__backLayer).toBeFalsy());
});

test("Picks → preview → Words preserves the narrow preview and supports Forward one step at a time", async () => {
  render(<LibraryDestination {...props} open />);
  const picks = catalogCopy("en").tab;
  const opened = () => screen.getByRole("region", {name:demo.name});
  fireEvent.click(button(picks));
  await waitFor(() => expect(history.state?.__backLayer).toBe(1));
  fireEvent.click(button(/Demo 01/));
  await waitFor(() => expect(history.state?.__backLayer).toBe(2));
  fireEvent.click(button(catalogCopy("en").open));
  expect(button("Words")).toHaveAttribute("aria-current", "page");
  await back();
  await waitFor(() => expect(opened()).toBeVisible());
  expect(button("Back · " + picks)).toHaveFocus();
  history.forward();
  await waitFor(() => expect(button("Words")).toHaveAttribute("aria-current", "page"));
  await back();
  await waitFor(() => expect(opened()).toBeVisible());
  await back();
  await waitFor(() => expect(screen.queryByRole("region", {name:demo.name})).toBeNull());
  expect(button(picks)).toHaveAttribute("aria-current", "page");
  history.forward();
  await waitFor(() => expect(opened()).toBeVisible());
  history.forward();
  await waitFor(() => expect(button("Words")).toHaveAttribute("aria-current", "page"));
});
