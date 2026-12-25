import React from "react";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { expect, test, vi } from "vitest";
import { CollectionWords } from "@/components/guest/CollectionWords";
import { useLibraryMobile } from "@/components/training/wordlist/useLibraryMobile";

vi.mock("@/lib/i18n/useInterfaceLanguage", () => ({ useInterfaceLanguage: () => "en" }));
vi.mock("@/components/training/wordlist/useLibraryMobile", () => ({ useLibraryMobile: vi.fn(() => false) }));

function example() {
  return {
    collection: {
      title: "In de stad", slug: "stad", language: "nl", level: "A1",
      count: 2, started: 1, gamesAvailable: false,
    },
    words: [
      { word: "bank", definition: "Om op te zitten", example: "We zitten samen.", started: true },
      { word: "bank", definition: "Voor geld", example: null, started: false },
    ],
    startedOnly: false,
    close: vi.fn(),
    login: vi.fn(),
  };
}

test("My Words starts with this collection’s started meanings and allows browsing every published meaning", () => {
  const props = example();
  render(<CollectionWords {...props} startedOnly/>);
  expect(screen.getByRole("button", {name: "Learning"})).toHaveAttribute("aria-pressed", "true");
  expect(screen.getByText("Started 1 of 2")).toBeInTheDocument();
  expect(screen.queryByText("Voor geld")).toBeNull();
  fireEvent.click(screen.getByRole("button", {name: "All words"}));
  fireEvent.click(screen.getByRole("button", {name: /Voor geld/}));
  const detail = screen.getByRole("complementary", {name: "bank"});
  expect(within(detail).getByText("Voor geld")).toHaveAttribute("lang", "nl");
  expect(within(detail).queryByText("We zitten samen.")).toBeNull();
  expect(props.login).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", {name: "Sign in and save"}));
  expect(props.login).toHaveBeenCalledOnce();
});

test("search covers words, definitions and examples without consulting the account dictionary", () => {
  const props = example();
  render(<CollectionWords {...props}/>);
  const search = screen.getByRole("textbox", {name: "Search words"});
  fireEvent.change(search, {target: {value: "BANK"}});
  expect(screen.getAllByText("bank")).toHaveLength(2);
  fireEvent.change(search, {target: {value: "geld"}});
  expect(screen.queryByText("Om op te zitten")).toBeNull();
  fireEvent.change(search, {target: {value: " SAMEN "}});
  expect(screen.getByText("We zitten samen.")).toBeInTheDocument();
  expect(screen.queryByText("Voor geld")).toBeNull();
  fireEvent.change(search, {target: {value: "zzz"}});
  expect(screen.getByText("No matches")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", {name: "Clear search"}));
  expect(search).toHaveFocus();
  expect(screen.getAllByText("bank")).toHaveLength(2);
  fireEvent.keyDown(search, {key:"Escape"});
  expect(props.close).toHaveBeenCalledOnce();
  expect(props.login).not.toHaveBeenCalled();
});

test("a refresh removes the withdrawn definition and its example, even with another matching spelling", () => {
  const props = example();
  const view = render(<CollectionWords {...props}/>);
  fireEvent.click(screen.getByRole("button", {name:/Om op te zitten/}));
  expect(screen.getByText("We zitten samen.")).toBeInTheDocument();
  screen.getByRole("button", {name:"Close"}).focus();
  view.rerender(<CollectionWords {...props} words={props.words.slice(1)}
    collection={{...props.collection, started:0, count:1}}/>);
  expect(screen.queryByText("We zitten samen.")).toBeNull();
  expect(screen.queryByRole("complementary")).toBeNull();
  expect(screen.queryByRole("button", {name:"Sign in and save"})).toBeNull();
  expect(screen.getByRole("heading", {name:props.collection.title})).toHaveFocus();
  view.rerender(<CollectionWords {...props}/>);
  expect(screen.queryByRole("complementary")).toBeNull();
  expect(screen.queryByText("We zitten samen.")).toBeNull();
});

test("Escape returns focus to the same meaning when an earlier row disappears", () => {
  const props = example();
  const last = { word:"park", definition:"Groene plek", example:null, started:false };
  const view = render(<CollectionWords {...props} words={[...props.words, last]}
    collection={{...props.collection, count:3}}/>);
  const row = screen.getByRole("button", {name:/Voor geld/});
  row.focus();
  fireEvent.click(row);
  const close = screen.getByRole("button", {name:"Close"});
  close.focus();
  view.rerender(<CollectionWords {...props} words={[{...props.words[1]}, last]}
    collection={{...props.collection, started:0}}/>);
  fireEvent.keyDown(close, {key:"Escape"});
  expect(screen.queryByRole("complementary")).toBeNull();
  expect(screen.getByRole("button", {name:/Voor geld/})).toHaveFocus();
  expect(props.close).not.toHaveBeenCalled();
});

test("identical public meanings keep separate selected rows", () => {
  const props = example();
  render(<CollectionWords {...props} words={[props.words[1], {...props.words[1]}]}
    collection={{...props.collection, started:0}}/>);
  const [first, second] = screen.getAllByRole("button", {name:/Voor geld/});
  fireEvent.click(second);
  expect(first).toHaveAttribute("aria-pressed", "false");
  expect(second).toHaveAttribute("aria-pressed", "true");
});

test("mobile details open in the shared dialog and return to the selected word", () => {
  vi.mocked(useLibraryMobile).mockReturnValue(true);
  try {
    render(<CollectionWords {...example()}/>);
    const row = screen.getByRole("button", {name: /Om op te zitten/});
    row.focus();
    fireEvent.click(row);
    const dialog = screen.getByRole("dialog", {name:"bank"});
    expect(within(dialog).getByText("We zitten samen.")).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole("button", {name:"Close"}));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(row).toHaveFocus();
  } finally {
    vi.mocked(useLibraryMobile).mockReturnValue(false);
  }
});
