import React from "react";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { LibraryDestination, LibraryDestinationTabs } from "@/components/navigation/LibraryDestination";
import { catalogCopy } from "@/components/library/catalog/copy";

vi.mock("@/components/training/wordlist/DictionarySearchTab", async () => {
  const ReactModule = await import("react");
  return {
    createDictionarySearchTabState: () => ({ query: "" }),
    DictionarySearchTab: ({
      open,
      preload,
      searchState,
      onSearchStateChange,
    }: {
      open: boolean;
      preload: boolean;
      searchState: { query: string };
      onSearchStateChange: (update: (current: { query: string }) => { query: string }) => void;
    }) => ReactModule.createElement(
      "div",
      {
        "data-testid": "library-search",
        "data-open": String(open),
        "data-preload": String(preload),
        "data-active": String(open || preload),
        "data-query": searchState.query,
      },
      ReactModule.createElement("button", {
        type: "button",
        "aria-label": "Set search query",
        onClick: () => onSearchStateChange((current) => ({ ...current, query: "huis" })),
      }),
    ),
  };
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

const props = {
  userId: "library-lifecycle-user",
  language: "nl",
  translationLang: "en",
  interfaceLanguage: "en" as const,
  lists: [],
  activeList: null,
  onReloadLists: vi.fn(async () => undefined),
};

test("hidden Library stays inactive until opened and retains search state across navigation", () => {
  vi.useFakeTimers();
  const { rerender } = render(<LibraryDestination {...props} open={false} />);

  act(() => {
    vi.advanceTimersByTime(750);
  });

  expect(screen.queryByTestId("library-search")).not.toBeInTheDocument();

  rerender(<LibraryDestination {...props} open />);
  expect(screen.getByTestId("library-search")).toHaveAttribute("data-preload", "false");
  expect(screen.getByTestId("library-search")).toHaveAttribute("data-active", "true");
  fireEvent.click(screen.getByRole("button", { name: "Set search query" }));
  expect(screen.getByTestId("library-search")).toHaveAttribute("data-query", "huis");

  rerender(<LibraryDestination {...props} open={false} />);
  expect(screen.getByTestId("library-search")).toHaveAttribute("data-query", "huis");
  rerender(<LibraryDestination {...props} open />);
  expect(screen.getByTestId("library-search")).toHaveAttribute("data-query", "huis");
});

test("a new account does not inherit a hidden mount or search state", () => {
  const { rerender } = render(<LibraryDestination {...props} open />);
  fireEvent.click(screen.getByRole("button", { name: "Set search query" }));
  expect(screen.getByTestId("library-search")).toHaveAttribute("data-query", "huis");

  rerender(<LibraryDestination {...props} userId="another-library-user" open={false} />);
  expect(screen.queryByTestId("library-search")).not.toBeInTheDocument();

  rerender(<LibraryDestination {...props} userId="another-library-user" open />);
  expect(screen.getByTestId("library-search")).toHaveAttribute("data-query", "");
});

test("editorial navigation coexists with Words, personal collections and sharing", () => {
  const onChange = vi.fn();
  render(<LibraryDestinationTabs language="en" destination="editorial"
    organizationEnabled sharingEnabled editorialEnabled onChange={onChange}/>);
  expect(screen.getByRole("button", {name: catalogCopy("en").tab})).toHaveAttribute("aria-current", "page");
  for (const [label, tab] of [["Words", "words"], ["Collections", "collections"], ["Shared", "shared"]]) {
    fireEvent.click(screen.getByRole("button", {name: label}));
    expect(onChange).toHaveBeenLastCalledWith(tab);
  }
});

test("losing the last catalog entry returns to the previous Words search", () => {
  vi.stubEnv("NEXT_PUBLIC_COLLECTION_ORGANIZATION_ENABLED", "false");
  vi.stubEnv("NEXT_PUBLIC_COLLECTION_SHARING_ENABLED", "false");
  const demo = {id: "demo", name: "Demo 01", type: "curated" as const, language_code: "nl", description: "A1 · Demo"};
  const starter = {...demo, id: "starter", is_starter: true};
  const withoutCatalog = <LibraryDestination {...props} open lists={[starter, {...demo, language_code: "en"}]}/>;
  const view = render(withoutCatalog);
  expect(screen.queryByRole("navigation")).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", {name: "Set search query"}));
  view.rerender(<LibraryDestination {...props} open lists={[starter, demo]}/>);
  fireEvent.click(screen.getByRole("button", {name: catalogCopy("en").tab}));
  expect(screen.getByTestId("library-search")).toHaveAttribute("data-active", "false");
  view.rerender(withoutCatalog);
  expect(screen.queryByRole("navigation")).not.toBeInTheDocument();
  expect(screen.getByTestId("library-search")).toHaveAttribute("data-active", "true");
  expect(screen.getByTestId("library-search")).toHaveAttribute("data-query", "huis");
});
