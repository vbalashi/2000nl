import React from "react";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { LibraryDestination, LibraryDestinationTabs } from "@/components/navigation/LibraryDestination";
import { CollectionPreviewProvider } from "@/lib/collectionPreview";
import { catalogCopy } from "@/components/library/catalog/copy";

vi.mock("@/components/training/wordlist/DictionarySearchTab", async () => {
  const ReactModule = await import("react");
  return {
    createDictionarySearchTabState: () => ({ query: "" }),
    DictionarySearchTab: ({
      open,
      preload,
      collectionAction,
      searchState,
      onSearchStateChange,
    }: {
      open: boolean;
      preload: boolean;
      collectionAction?: React.ReactNode;
      searchState: { query: string; collectionId?: string; applyListFilter?: boolean; labelId?: string; languageCode?: string; searchCategory?: string; entryFilters?: unknown };
      onSearchStateChange: (update: (current: { query: string }) => { query: string }) => void;
    }) => ReactModule.createElement(
      "div",
      {
        "data-testid": "library-search",
        "data-open": String(open),
        "data-preload": String(preload),
        "data-active": String(open || preload),
        "data-query": searchState.query,
        "data-filter": searchState.applyListFilter ? searchState.collectionId : undefined,
        "data-label": searchState.labelId,
        "data-language": searchState.languageCode,
        "data-category": searchState.searchCategory,
        "data-entry-filters": JSON.stringify(searchState.entryFilters),
      },
      collectionAction,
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

test("the matching editorial list opens training or the original word list without duplicating the hero", () => {
  const practice=vi.fn();
  const preview = {listId:"featured",title:"Op school",level:"A2",count:12,slug:"demo",version:"v1",language:"nl" as const};
  const list = {id:preview.listId, name:preview.title, type:"curated" as const, language_code:"nl",
    description:"A2 · School", item_count:12, available_item_count:12};
  const view = (count:number) => (
    <CollectionPreviewProvider value={preview}>
      <LibraryDestination {...props} open onPracticeFeatured={practice} interfaceLanguage="ru" lists={[
        {...list,id:"other",name:"Alternative",description:"A1 · Alpha"},
        {...list,available_item_count:count},
      ]} />
    </CollectionPreviewProvider>
  );
  const {rerender} = render(view(12));
  fireEvent.click(screen.getByRole("button",{name:catalogCopy("ru").tab}));
  fireEvent.click(screen.getByRole("button",{name:/^School/}));
  expect(screen.getByRole("button",{name:/Все слова.*Op school/})).toBeVisible();
  fireEvent.click(screen.getByRole("button",{name:/Тренироваться.*Op school/}));
  expect(practice).toHaveBeenCalledOnce();
  expect(screen.getByRole("button",{name:/Alternative/})).toBeVisible();
  fireEvent.click(screen.getByRole("button",{name:/Все слова.*Op school/}));
  expect(screen.getByTestId("library-search")).toHaveAttribute("data-open","false");
  fireEvent.click(screen.getByRole("button",{name:/Тренироваться.*Op school/}));
  expect(practice).toHaveBeenCalledTimes(2);
  fireEvent.click(screen.getByRole("button",{name:catalogCopy("ru").open}));
  expect(screen.getByTestId("library-search")).toHaveAttribute("data-open","true");
  const play = screen.getByRole("button",{name:/Тренироваться.*Op school/});
  expect(screen.getByTestId("library-search")).toContainElement(play);
  expect(play.textContent).toBe("");
  fireEvent.click(play);
  expect(practice).toHaveBeenCalledTimes(3);
  expect(practice).toHaveBeenNthCalledWith(3,preview);
  expect(practice).toHaveBeenNthCalledWith(1,preview);
  expect(practice).toHaveBeenNthCalledWith(2,preview);
  fireEvent.click(screen.getByRole("button",{name:catalogCopy("ru").tab}));
  expect(screen.getByRole("region",{name:"Op school"})).toBeVisible();
  const back = screen.getByRole("button",{name:/Назад/});
  expect(back).toHaveFocus();
  fireEvent.click(back);
  rerender(view(0));
  expect(screen.queryByRole("button",{name:/Тренироваться.*Op school/})).toBeNull();
  expect(screen.getByRole("button",{name:/Op school.*Доступно 0/})).toBeVisible();
});

test("the home shortcut opens the catalog once and a later normal visit respects the chosen tab", () => {
  const list = {id:"sample", name:"A sample", type:"curated" as const, language_code:"nl", description:"A2 · Demo"};
  const request = {ownerId:props.userId, language:"nl"};
  const view = (open:boolean, catalogRequest = request) =>
    <LibraryDestination {...props} open={open} catalogRequest={catalogRequest} lists={[list]}/>;
  const {rerender} = render(view(false));
  rerender(view(true));
  const tab = () => screen.getByRole("button",{name:catalogCopy("en").tab});
  expect(tab()).toHaveAttribute("aria-current","page");
  fireEvent.click(screen.getByRole("button",{name:"Words"}));
  rerender(view(false));
  rerender(view(true));
  expect(tab()).not.toHaveAttribute("aria-current");
  rerender(view(true,{...request,ownerId:"other"}));
  expect(tab()).not.toHaveAttribute("aria-current");
  rerender(view(true,{...request}));
  expect(tab()).toHaveAttribute("aria-current","page");
});

test("the completed personal goal offers a fresh word search instead of a previous catalog filter", () => {
  const list = {id:"sample", name:"A sample", type:"curated" as const, language_code:"nl", description:"A2 · Demo"};
  const request = {ownerId:props.userId, language:"nl"};
  const {rerender} = render(<LibraryDestination {...props} open catalogRequest={request} lists={[list]}/>);
  expect(screen.getByRole("button",{name:catalogCopy("en").tab})).toHaveAttribute("aria-current","page");
  rerender(<LibraryDestination {...props} open catalogRequest={{...request,tab:"words"}} lists={[list]}/>);
  expect(screen.getByRole("button",{name:"Words"})).toHaveAttribute("aria-current","page");
  expect(screen.getByTestId("library-search")).toHaveAttribute("data-query","");
});

test("the current training opens the exact curated list in Words", () => {
  const list = {id:"sample", name:"A sample", type:"curated" as const, language_code:"nl", description:"A2 · Demo"};
  const request = {ownerId:props.userId, language:"nl", listId:list.id};
  render(<LibraryDestination {...props} open catalogRequest={request} lists={[{...list,id:"other"},list]}/>);
  expect(screen.getByRole("button",{name:"Words"})).toHaveAttribute("aria-current","page");
  expect(screen.getByTestId("library-search")).toHaveAttribute("data-filter",list.id);
});

test("returning from training waits for Picks and opens the requested section only once", () => {
  const request = {ownerId:props.userId, language:"nl", pickId:"section"};
  const list = {id:"sample", name:"A sample", type:"curated" as const, language_code:"nl", description:"A2 · Demo"};
  const section = {...list, id:request.pickId, name:"My section", description:"KNM · 1"};
  const view = (open:boolean) => (
    <LibraryDestination {...props} open={open} catalogRequest={request} lists={[list, section]}/>
  );
  const {rerender} = render(<LibraryDestination {...props} open catalogRequest={request} />);
  rerender(view(true));
  expect(screen.getByRole("button",{name:catalogCopy("en").tab})).toHaveAttribute("aria-current","page");
  expect(screen.getByRole("region",{name:section.name})).toBeVisible();
  expect(screen.getByTestId("library-search")).toHaveAttribute("data-active", "false");
  fireEvent.click(screen.getByRole("button",{name:"Back · "+catalogCopy("en").tab}));
  rerender(view(false));
  rerender(view(true));
  expect(screen.queryByRole("region",{name:section.name})).toBeNull();
  expect(screen.getByRole("button",{name:catalogCopy("en").knm})).toHaveAttribute("aria-pressed","true");
});

test("opening a saved label scope selects Words with its original language and filters", () => {
  const filters = {parts:["noun" as const], article:"het" as const};
  const labelScope = {labelId:"knm",labelName:"KNM",query:"school",category:"definitions" as const,filters};
  const intent = {ownerId:props.userId,key:"training-label",contentLanguageCode:"nl",labelScope};
  const {rerender} = render(<LibraryDestination {...props} open language="en" meaningIntent={intent}/>);
  const words = screen.getByTestId("library-search");
  expect(words).toHaveAttribute("data-open","true");
  expect(words).toHaveAttribute("data-label","knm");
  expect(words).toHaveAttribute("data-language","nl");
  expect(words).toHaveAttribute("data-query","school");
  expect(words).toHaveAttribute("data-category","definitions");
  expect(words).toHaveAttribute("data-entry-filters",JSON.stringify(filters));
  rerender(<LibraryDestination {...props} open userId="different" meaningIntent={intent}/>);
  expect(screen.getByTestId("library-search")).not.toHaveAttribute("data-label");
});
