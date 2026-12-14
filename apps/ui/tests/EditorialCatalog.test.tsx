import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { EditorialCatalog, hasEditorialCollections } from "@/components/library/catalog/EditorialCatalog";
import { catalogCopy } from "@/components/library/catalog/copy";
import { getInterfaceSnapshot, installInterfaceSnapshot } from "@/lib/i18n/runtime";
import type { WordListSummary } from "@/lib/types";

const copy = catalogCopy("en");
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
    expect(screen.queryByRole("button", {name: /Demo 02/})).not.toBeInTheDocument();
    expect(screen.getByText(copy.estimate)).toBeVisible();
    const row = button(/Demo 01/);
    expect(row).toHaveTextContent(`${copy.available} 0`);
    expect(row).not.toHaveTextContent("21");
    await user.click(row);
    expect(onOpen.mock.calls[0][0]).toBe(lists[0]);
    expect(onOpen.mock.calls[0][1]).toBe(row);

    button(/Beta/).focus();
    await user.keyboard("{Enter}");
    const resultsId = button(/Beta/).getAttribute("aria-controls")!;
    expect(document.getElementById(resultsId)).toContainElement(button(/Demo 02/));
    expect(button(/Demo 02/)).toHaveTextContent(`${copy.available} 7`);
    await user.keyboard(" ");
    expect(button(/Beta/)).toHaveAttribute("aria-expanded", "false");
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
    expect(screen.getByRole("button", {name: /B1/, expanded: true})).toBeVisible();
    expect(within(button(/Demo 02/)).getByText("Beta")).toBeVisible();
    await user.type(search, "zzz");
    expect(screen.getByRole("status")).toHaveTextContent(copy.empty);
    await user.click(button(copy.clear));
    expect(search).toHaveValue("");
    expect(search).toHaveFocus();
    await user.type(search, "Alpha{Escape}");
    expect(search).toHaveValue("");
    expect(search).toHaveFocus();
  });

  it("separates numbered sections, handles partial metadata and resets on language change", async () => {
    const user = userEvent.setup();
    const onOpen = vi.fn();
    const { rerender } = render(<EditorialCatalog lists={lists} locale="en" language="nl" onOpen={onOpen} />);
    await user.type(screen.getByRole("searchbox"), "a1");
    await user.click(button(copy.knm));
    expect(screen.getByRole("searchbox")).toHaveValue("");
    expect(screen.queryByText(copy.estimate)).not.toBeInTheDocument();
    const section = button(/Demo 03/);
    expect(section).toHaveTextContent("KNM 4");
    expect(section).toHaveTextContent(`${copy.meanings} 18`);
    expect(section).not.toHaveTextContent(copy.available);
    await user.click(section);
    expect(onOpen.mock.calls[0][0]).toBe(lists[2]);
    await user.type(screen.getByRole("searchbox"), "03");
    rerender(<EditorialCatalog lists={lists} locale="en" language="de" onOpen={onOpen} />);
    expect(screen.getByRole("searchbox")).toHaveValue("");
    expect(button(/Demo 04/)).not.toHaveTextContent(copy.meanings);
    expect(screen.queryByRole("button", {name: copy.knm})).not.toBeInTheDocument();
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
      render(<EditorialCatalog lists={[demo]} locale="ru" language="nl" onOpen={vi.fn()} />);
      await user.type(screen.getByRole("searchbox"), translated);
      expect(screen.getByText(translated)).toBeVisible();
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
