import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { EditorialCatalog, hasEditorialCollections } from "@/components/library/catalog/EditorialCatalog";
import { CollectionPreviewProvider } from "@/lib/collectionPreview";
import { catalogCopy } from "@/components/library/catalog/copy";
import { getInterfaceSnapshot, installInterfaceSnapshot } from "@/lib/i18n/runtime";
import type { WordListSummary } from "@/lib/types";

const copy = catalogCopy("en");
const ru = catalogCopy("ru");
const lists: WordListSummary[] = [
  { id: "a", name: "Demo 01", type: "curated", language_code: "nl", description: "A1 · Alpha",
    item_count: 21, available_item_count: 0 },
  { id: "b", name: "Demo 02", type: "curated", language_code: "nl", description: "B1 · Beta",
    item_count: 12, available_item_count: 7 },
  { id: "c", name: "Demo 03", type: "curated", language_code: "nl", description: "KNM · 4",
    item_count: 18 },
  { id: "d", name: "Demo 04", type: "curated", language_code: "de", description: "A2 · Delta" },
];

const button = (name: string | RegExp) => screen.getByRole("button", { name });

describe("EditorialCatalog", () => {
  it("uses accessible disclosures and opens the original summary even with no available items", async () => {
    const user = userEvent.setup();
    const onOpen = vi.fn();
    render(<EditorialCatalog lists={lists} locale="en" language="nl" onOpen={onOpen} />);
    expect(button(copy.topics)).toHaveAttribute("aria-pressed", "true");
    expect(button(/Alpha/)).toHaveAttribute("aria-expanded", "true");
    expect(button(/Beta/)).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByRole("button", { name: /Demo 02/ })).not.toBeInTheDocument();
    expect(screen.getByText(copy.estimate)).toBeVisible();

    const row = button(/Demo 01/);
    expect(row).toHaveTextContent(`A1 · ${copy.available} 0`);
    expect(row).not.toHaveTextContent("21");
    await user.click(row);
    expect(onOpen).toHaveBeenCalledWith(lists[0], row);

    const beta = button(/Beta/);
    beta.focus();
    await user.keyboard("{Enter}");
    const resultsId = beta.getAttribute("aria-controls")!;
    expect(document.getElementById(resultsId)).toContainElement(button(/Demo 02/));
    expect(button(/Demo 02/)).toHaveTextContent(`${copy.available} 7`);
    await user.keyboard(" ");
    expect(beta).toHaveAttribute("aria-expanded", "false");
    expect(onOpen).toHaveBeenCalledTimes(1);
  });

  it("reveals search matches, keeps a CEFR query on regroup and clears it with focus restored", async () => {
    const user = userEvent.setup();
    render(<EditorialCatalog lists={lists} locale="en" language="nl" onOpen={vi.fn()} />);
    const search = screen.getByRole("searchbox", { name: copy.search });
    await user.type(search, "02");
    expect(button(/Demo 02/)).toBeVisible();
    await user.click(button(copy.levels));
    expect(button(copy.levels)).toHaveAttribute("aria-pressed", "true");
    expect(search).toHaveValue("02");
    expect(screen.getByRole("button", { name: /^B1/, expanded: true })).toBeVisible();
    expect(within(button(/Demo 02/)).getByText(`Beta · ${copy.available} 7`)).toBeVisible();
    await user.type(search, "zzz");
    expect(screen.getByRole("status")).toHaveTextContent(copy.empty);
    await user.click(button(copy.clear));
    expect(search).toHaveValue("");
    expect(search).toHaveFocus();
    expect(screen.getByRole("button", { name: /^B1/, expanded: false })).toBeVisible();
    await user.click(button(copy.topics));
    expect(button(/Alpha/)).toHaveAttribute("aria-expanded", "true");
    expect(button(/Beta/)).toHaveAttribute("aria-expanded", "false");
    await user.type(search, "Beta{Escape}");
    expect(search).toHaveValue("");
    expect(search).toHaveFocus();
    expect(button(/Beta/)).toHaveAttribute("aria-expanded", "false");
  });

  it("narrows each grouping by the other dimension and resets that filter without clearing search", async () => {
    const user = userEvent.setup();
    const extra = { ...lists[1], id: "more", name: "Demo 05", description: "A2 · Beta" };
    render(<EditorialCatalog lists={[...lists, extra]} locale="ru" language="nl" onOpen={vi.fn()} />);
    const search = screen.getByRole("searchbox");
    expect(button(/Beta/)).toHaveAttribute("aria-expanded", "false");
    await user.click(button(`${ru.levels}: Все уровни`));
    await user.click(screen.getByRole("menuitemradio", { name: "A2" }));
    expect(button(/Demo 05/)).toBeVisible();
    expect(screen.queryByRole("button", { name: /Demo 02/ })).not.toBeInTheDocument();
    await user.type(search, "Beta");
    expect(search).toHaveValue("Beta");

    await user.click(button(ru.levels));
    expect(button(`${ru.topics}: Все темы`)).toBeVisible();
    await user.click(button(`${ru.topics}: Все темы`));
    await user.click(screen.getByRole("menuitemradio", { name: "Beta" }));
    expect(button(/Demo 02/)).toBeVisible();
    expect(button(/Demo 05/)).toBeVisible();
    expect(search).toHaveValue("Beta");
    await user.click(button(ru.topics));
    expect(button(`${ru.levels}: A2`)).toBeVisible();
    await user.click(button(`${ru.levels}: A2`));
    await user.click(screen.getByRole("menuitemradio", { name: "Все уровни" }));
    expect(button(/Demo 02/)).toBeVisible();
    expect(search).toHaveValue("Beta");
  });

  it("uses the library menu with keyboard navigation and restores focus on Escape", async () => {
    const user = userEvent.setup();
    render(<EditorialCatalog lists={lists} locale="ru" language="nl" onOpen={vi.fn()} />);
    const filter = button(/Все уровни/);
    await user.click(filter);
    expect(screen.queryByRole("menuitemradio", {name:/KNM/})).toBeNull();
    expect(screen.getByRole("menuitemradio", { name: "Все уровни" })).toHaveAttribute("aria-checked", "true");
    await user.keyboard("{ArrowDown}{Enter}");
    expect(button(/Demo 01/)).toBeVisible();
    expect(screen.queryByRole("button", { name: /Demo 02/ })).toBeNull();
    await user.click(filter);
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("menu")).toBeNull();
    expect(filter).toHaveFocus();
  });

  it("separates numbered sections, handles partial metadata and resets on language change", async () => {
    const user = userEvent.setup();
    const onOpen = vi.fn();
    const { rerender } = render(<EditorialCatalog lists={lists} locale="en" language="nl" onOpen={onOpen} />);
    await user.type(screen.getByRole("searchbox"), "a1");
    await user.click(button(copy.knm));
    expect(screen.getByRole("searchbox")).toHaveValue("");
    expect(screen.queryByText(copy.estimate)).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { expanded: false })).not.toBeInTheDocument();
    const section = button(/Demo 03/);
    expect(section).toHaveTextContent(`KNM 4 · ${copy.meanings} 18`);
    expect(section).not.toHaveTextContent(copy.available);
    await user.click(section);
    expect(onOpen).toHaveBeenCalledWith(lists[2], section);
    await user.type(screen.getByRole("searchbox"), "03");
    rerender(<EditorialCatalog lists={lists} locale="en" language="de" onOpen={onOpen} />);
    expect(screen.queryByRole("searchbox")).toBeNull();
    expect(button(/Demo 04/)).not.toHaveTextContent(copy.meanings);
    expect(screen.queryByRole("button", { name: copy.knm })).not.toBeInTheDocument();
  });

  it("finds featured translations within the active section and keeps each row's exact preview", async () => {
    const user = userEvent.setup();
    const first = { listId: "b", title: "Demo 02", level: "B1", count: 12, slug: "dilum-nl-cafe", version: "v1", language: "nl" as const, subtitle: "Мой город" };
    const section = { ...first, listId: "c", title: "Demo 03", level: "KNM", count: 18, slug: "dilum-nl-knm-4", version: "v2", subtitle: "Школа" };
    const denied = { ...first, listId: "a", title: "Demo 01", level: "A1", count: 21, slug: "third" };
    const practice = vi.fn();
    const { container } = render(
      <CollectionPreviewProvider value={[first, section, denied]}>
        <EditorialCatalog lists={[lists[0], lists[1], { ...lists[2], available_item_count: 18 }]} locale="ru" language="nl"
          onPracticeFeatured={practice} canPracticeFeatured={item => item.listId !== "b"} onOpen={vi.fn()} />
      </CollectionPreviewProvider>,
    );

    expect(screen.queryByRole("heading",{name:ru.title})).toBeNull();
    expect(screen.queryByRole("searchbox")).toBeNull();
    await user.click(button(ru.search));
    expect(screen.getByRole("searchbox")).toHaveFocus();
    await user.type(screen.getByRole("searchbox"), "город");
    expect(container.querySelector("img")).toBeNull();
    expect(button("Все слова · Demo 02").querySelector(".lucide-coffee")).toBeInTheDocument();
    expect(screen.queryByText(first.subtitle)).toBeNull();
    expect(button("Все слова · Demo 02")).toHaveAccessibleDescription("B1 · 12 значений");
    expect(screen.queryByRole("button", { name: "Тренироваться · Demo 02" })).toBeNull();

    await user.click(button(ru.knm));
    await user.type(screen.getByRole("searchbox"), "школа");
    expect(button("Все слова · Demo 03").querySelector(".lucide-pill-bottle")).toBeInTheDocument();
    expect(button("Все слова · Demo 03")).toHaveTextContent("KNM 4 · 18 значений");
    await user.click(button("Тренироваться · Demo 03"));
    expect(practice).toHaveBeenCalledWith(section);
    expect(screen.queryByText("Demo 02")).toBeNull();
  });

  it("uses the source topic for localized group icons and falls back for unknown topics", async () => {
    const user = userEvent.setup();
    const groups = [
      { ...lists[0], description: "A1 · Winkelen" },
      { ...lists[1], description: "B1 · constructor" },
    ];
    render(<EditorialCatalog lists={groups} locale="ru" language="nl" onOpen={vi.fn()} />);
    const shopping = button(new RegExp(ru.topicLabel("Winkelen")));
    expect(shopping.querySelector(".lucide-shopping-basket")).toHaveAttribute("aria-hidden", "true");
    expect(button(/constructor/).querySelector(".lucide-book-open")).toBeInTheDocument();
    await user.click(button(ru.levels));
    expect(button(/^A1/).querySelector(".lucide-layers")).toHaveAttribute("aria-hidden", "true");
  });

  it("uses the same unfilled outline outside Russian and falls back for an unknown cover", () => {
    const preview = { listId: "b", title: "Demo 02", level: "B1", count: 12, slug: "dilum-nl-supermarkt", version: "v1", language: "nl" };
    const catalog = <EditorialCatalog lists={[lists[1]]} locale="en" language="nl" onOpen={vi.fn()} />;
    const { container, rerender } = render(<CollectionPreviewProvider value={preview}>{catalog}</CollectionPreviewProvider>);
    expect(container.querySelector("img")).toBeNull();
    expect(container.querySelector("svg[viewBox='0 0 32 32']")).toHaveAttribute("fill", "none");
    rerender(<CollectionPreviewProvider value={{...preview, slug:"constructor"}}>{catalog}</CollectionPreviewProvider>);
    expect(container.querySelector(".lucide-book-open")).toBeInTheDocument();
  });

  it("provides a fallback icon for a collection without a preview", () => {
    const { container } = render(<EditorialCatalog lists={[lists[0]]} locale="en" language="nl" onOpen={vi.fn()} />);
    expect(container.querySelector(".lucide-book-open")).toBeInTheDocument();
  });

  it("keeps a single collection compact with independent word and practice actions", async () => {
    const preview = { listId: "b", title: "Demo 02", level: "B1", count: 21, slug: "demo", version: "v1", language: "nl" as const };
    const collection = { ...lists[1], item_count: 21 };
    const open = vi.fn();
    const practice = vi.fn();
    render(
      <CollectionPreviewProvider value={preview}>
        <EditorialCatalog lists={[collection]} locale="ru" language="nl" onPracticeFeatured={practice} onOpen={open} />
      </CollectionPreviewProvider>,
    );
    expect(screen.queryByRole("searchbox")).toBeNull();
    expect(screen.queryByRole("status")).toBeNull();
    expect(screen.queryByRole("button", { expanded: false })).toBeNull();
    expect(screen.queryByText(ru.estimate)).toBeNull();
    const row = button("Все слова · Demo 02");
    expect(row).toHaveTextContent("B1 · 21 значение");
    const user = userEvent.setup();
    await user.click(row);
    expect(open).toHaveBeenCalledWith(collection, row);
    expect(practice).not.toHaveBeenCalled();
    await user.click(button("Тренироваться · Demo 02"));
    expect(practice).toHaveBeenCalledWith(preview);
  });

  it("keeps the opener mounted when a collection gains its miniature", async () => {
    const user = userEvent.setup();
    const preview = { listId: "b", title: "Demo 02", level: "B1", count: 12, slug: "demo", version: "v1", language: "nl" as const };
    const onOpen = vi.fn();
    const catalog = <EditorialCatalog lists={lists} locale="ru" language="nl" onOpen={onOpen} />;
    const { rerender } = render(<CollectionPreviewProvider value={[]}>{catalog}</CollectionPreviewProvider>);
    await user.click(button(/Beta/));
    const opener = button(/Demo 02/);
    await user.click(opener);
    rerender(<CollectionPreviewProvider value={preview}>{catalog}</CollectionPreviewProvider>);
    expect(button("Все слова · Demo 02")).toBe(opener);
    expect(opener).toHaveFocus();
    expect(onOpen).toHaveBeenCalledWith(lists[1], opener);
  });

  it("keeps the remaining collection reachable when the catalog becomes compact", async () => {
    const user = userEvent.setup();
    const onOpen = vi.fn();
    const { rerender } = render(<EditorialCatalog lists={lists} locale="en" language="nl" onOpen={onOpen} />);
    await user.type(screen.getByRole("searchbox"), "02");
    rerender(<EditorialCatalog lists={[lists[0]]} locale="en" language="nl" onOpen={onOpen} />);
    expect(screen.queryByRole("searchbox")).toBeNull();
    expect(button(/Demo 01/)).toBeVisible();
  });

  it("finds a translated topic with only English and the interface locale loaded", async () => {
    const user = userEvent.setup();
    const snapshot = getInterfaceSnapshot();
    const { en, ru, nl } = snapshot.catalogs;
    const source = nl.features.editorialCatalog.shopping;
    const translated = ru.features.editorialCatalog.shopping;
    const demo = { ...lists[0], description: `A1 · ${source}` };
    try {
      installInterfaceSnapshot({ ...snapshot, catalogs: { en, ru } });
      render(<EditorialCatalog lists={[demo, lists[1]]} locale="ru" language="nl" onOpen={vi.fn()} />);
      await user.type(screen.getByRole("searchbox"), translated);
      expect(screen.getByRole("heading", { name: new RegExp(translated) })).toBeVisible();
      expect(button(/Demo 01/)).toBeVisible();
    } finally {
      installInterfaceSnapshot(snapshot);
    }
  });

  it("shows a KNM-only catalog directly and stays absent without eligible lists", () => {
    const sections = [lists[2]];
    expect(hasEditorialCollections(sections, "nl")).toBe(true);
    const { rerender, container } = render(
      <EditorialCatalog lists={sections} locale="en" language="nl" onOpen={vi.fn()} />,
    );
    expect(button(/Demo 03/)).toBeVisible();
    rerender(<EditorialCatalog lists={sections} locale="en" language="de" onOpen={vi.fn()} />);
    expect(container).toBeEmptyDOMElement();
  });
});
