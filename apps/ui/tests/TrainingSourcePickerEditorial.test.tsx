import { fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { CollectionSelectionContext } from "@/components/library/sharing/CollectionSelectionContext";
import { TrainingSourcePicker } from "@/components/training/pilot/TrainingSourcePicker";
import { CollectionPreviewProvider } from "@/lib/collectionPreview";

vi.mock("@/lib/collections/useLanguageSourceKeys", () => {
  const keys = new Set(["user:own", "user:received", "curated:sample", "dictionary:dutch", "label:own-label", "label:shared-label"]);
  return { useLanguageSourceKeys: () => ({ keys }) };
});

vi.mock("@/components/library/organization/usePersonalLabels", () => ({
  usePersonalLabels: () => ({
    snapshot: { labels: [{ id: "own-label", name: "Личная метка", parent_id: null }] },
  }),
}));

vi.mock("@/components/library/sharing/useLabelSharingCatalog", () => ({
  useLabelSharingCatalog: (_: string, active: boolean) => ({
    status: active ? "ready" : "idle",
    data: active ? { received: [{ labelId: "shared-label", name: "Общая метка" }] } : null,
  }),
}));

afterEach(() => vi.unstubAllEnvs());

test("Editorial and personal source buttons filter distinct, eligible categories and keep search independent", () => {
  vi.stubEnv("NEXT_PUBLIC_COLLECTION_ORGANIZATION_ENABLED", "true");
  vi.stubEnv("NEXT_PUBLIC_LABEL_SHARING_ENABLED", "true");
  const onChange = vi.fn();
  render(
    <CollectionSelectionContext.Provider value={{ userId: "account", languageCode: "nl" }}>
      <CollectionPreviewProvider value={[{ listId: "sample", title: "Werk", language: "nl", level: "A1", count: 5, slug: "sample", version: "test" }]}>
        <TrainingSourcePicker locale="ru" languageCode="nl" onChange={onChange}
          draft={{ scenarioId: "understanding", materialMode: "collection", listValue: "user:own", modes: ["word-to-definition"], sessionSize: 5,
            cardFilter: "both", newReviewRatio: 2, dateWindow: "all", sourceValue: "all" }}
          dictionaries={[{ value: "dutch", label: "Dutch" }]}
          lists={[
            { value: "user:own", label: "Thuis", ownership: "owned" },
            { value: "user:received", label: "Samen", ownership: "received" },
            { value: "curated:sample", label: "Werk" },
            { value: "curated:hidden", label: "Hidden" },
          ]}
        />
      </CollectionPreviewProvider>
    </CollectionSelectionContext.Provider>,
  );

  const filters = within(screen.getByRole("group", { name: "Тип источника" }));
  const all = filters.getByRole("button", { name: "Все" });
  expect(all).toHaveAttribute("aria-pressed", "true");
  expect(screen.queryByRole("combobox")).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: /Hidden/ })).not.toBeInTheDocument();

  const select = (name: string) => {
    const filter = filters.getByRole("button", { name });
    fireEvent.click(filter);
    expect(filter).toHaveAttribute("aria-pressed", "true");
  };
  const sourceNames = () => [...document.querySelectorAll('[data-onboarding="source-option"]')]
    .map(option => option.getAttribute("aria-label"));

  select("Мои коллекции");
  expect(sourceNames()).toEqual(["Thuis, Коллекция"]);
  expect(screen.getByRole("button", { name: "Thuis, Коллекция" })).toHaveAttribute("aria-pressed", "true");

  const search = screen.getByRole("button", { name: "Поиск источников" });
  fireEvent.click(search);
  const input = screen.getByRole("textbox", { name: "Поиск источников" });
  expect(input).toHaveFocus();
  fireEvent.change(input, { target: { value: "thuis" } });
  select("Подборки");
  expect(sourceNames()).toEqual([]);
  expect(input).toHaveValue("thuis");
  fireEvent.keyDown(input, { key: "Escape" });
  expect(search).toHaveFocus();
  expect(sourceNames()).toEqual(["Werk, Подборка"]);

  select("Словари");
  expect(sourceNames()).toEqual(["Dutch, Словарь"]);
  select("Общие");
  expect(sourceNames()).toEqual(["Samen, Общая коллекция", "Общая метка, Метки"]);
  select("Метки");
  expect(sourceNames()).toEqual(["Личная метка, Метки", "Общая метка, Метки"]);
  select("Все");
  expect(sourceNames()).toHaveLength(6);
  expect(screen.getByRole("button", { name: "Thuis, Коллекция" })).toHaveAttribute("aria-pressed", "true");
  expect(onChange).not.toHaveBeenCalled();
});

test("practice goals use accessible collections and only display checks on demand", () => {
  const change = vi.fn();
  const exercise = {level:"C2",goal:"University",skill:"Writing",task:"Ask for a place.",check:"Give a reason."};
  render(
    <CollectionSelectionContext.Provider value={{userId:"account",languageCode:"nl"}}>
      <TrainingSourcePicker locale="en" languageCode="nl" onChange={change}
        draft={{ scenarioId:"understanding",materialMode:"collection",listValue:"curated:sample",modes:["word-to-definition"],
          sessionSize:5,cardFilter:"both",newReviewRatio:2,dateWindow:"all",sourceValue:"all" }}
        dictionaries={[{value:"dutch",label:"Dutch"}]}
        lists={[
          {value:"curated:sample",label:"Enroll",exercise},
          {value:"curated:hidden",label:"Invisible",exercise:{...exercise,goal:"Secret"}},
        ]}/>
    </CollectionSelectionContext.Provider>
  );
  expect(screen.getByText(exercise.task)).toBeVisible();
  expect(screen.getByText(exercise.check)).not.toBeVisible();
  fireEvent.click(screen.getByRole("button",{name:/self.check/i}));
  expect(screen.getByText(exercise.check)).toBeVisible();
  fireEvent.click(screen.getByRole("button",{name:/All goals/i}));
  expect(screen.queryByText("Secret")).toBeNull();
  fireEvent.click(screen.getByRole("menuitemradio",{name:"University"}));
  expect(screen.queryByRole("button",{name:/Dutch,/})).toBeNull();
  expect(screen.getByRole("button",{name:/Enroll, University/})).toHaveAttribute("aria-pressed","true");
  fireEvent.click(screen.getByRole("button",{name:/All skills/i}));
  fireEvent.click(screen.getByRole("menuitemradio",{name:"Writing"}));
  expect(screen.getByRole("button",{name:/Enroll, University/})).toBeVisible();
  expect(change).not.toHaveBeenCalled();
});
