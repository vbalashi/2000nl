import { runAfterBackLayers } from "@/components/navigation/useBackLayer";
import { interfaceLanguages } from "@/lib/i18n/registry";
import React from "react";
import { afterEach, beforeAll, afterAll, expect, test, vi } from "vitest";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  within,
  waitFor,
} from "@testing-library/react";
import {
  SettingsDestination,
  type SettingsDestinationProps,
} from "@/components/navigation/SettingsDestination";
import { CommercialPolicyProvider } from "@/lib/accessPolicyClient";
import { ReadingPreferencesProvider } from "@/components/reading/ReadingPreferencesProvider";
import { getUiMessages } from "@/lib/uiMessages";
afterEach(() => {
  cleanup();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});
function props(): SettingsDestinationProps {
  return {
    open: true,
    interfaceLanguage: "en",
    themePreference: "system",
    translationLanguage: "de",
    onThemeChange: vi.fn(),
    onInterfaceLanguageChange: vi.fn(),
    onTranslationLanguageChange: vi.fn(),
    onSignOut: vi.fn(),
    onExit: vi.fn(),
    userEmail: "learner@example.test",
  };
}
function desktop(label: string) {
  return within(
    screen.getByRole("navigation", { name: "Settings sections" }),
  ).getByRole("button", { name: label });
}
test("approved settings keep production callback ownership and an existing extra translation language", async () => {
  const p = props();
  render(<SettingsDestination {...p} />);
  expect(screen.getByRole("button",{name:"German"})).toHaveAttribute("aria-pressed","true");
  fireEvent.click(within(screen.getByRole("group", {name:"Translation language"})).getByRole("button", { name: "Off" }));
  expect(p.onTranslationLanguageChange).toHaveBeenCalledWith(null);
  fireEvent.click(screen.getByLabelText("Interface language"));
  fireEvent.click(await screen.findByRole("menuitem", {name:"Русский"}));
  expect(p.onInterfaceLanguageChange).toHaveBeenCalledWith("ru");
  fireEvent.click(desktop("Appearance"));
  fireEvent.click(screen.getByRole("button", { name: "Dark" }));
  expect(p.onThemeChange).toHaveBeenCalledWith("dark");
  fireEvent.click(desktop("Shortcuts"));
  expect(
    screen.getByRole("heading", { name: "Training shortcuts" }),
  ).toBeTruthy();
  fireEvent.click(desktop("Account"));
  expect(screen.getByText("learner@example.test")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Sign out" }));
  expect(p.onSignOut).toHaveBeenCalledOnce();
  expect(screen.queryByText("Free")).toBeNull();
});
test("the billing deep link opens ordinary settings when commerce is off", () => {
  render(<SettingsDestination {...props()} initialSection="billing" />);
  expect(screen.queryByRole("button", { name: "Billing & subscriptions" })).toBeNull();
  expect(screen.queryByRole("region", { name: "Subscription" })).toBeNull();
});

test("the billing deep link opens the billing detail with a way back to the settings menu", () => {
  vi.stubGlobal("React", React);
  render(<CommercialPolicyProvider enabled><SettingsDestination {...props()} initialSection="billing" /></CommercialPolicyProvider>);
  expect(desktop("Billing & subscriptions")).toHaveAttribute("aria-current", "page");
  const settings = screen.getByRole("region", { name: "Settings" });
  expect(settings).toHaveAttribute("data-mobile-detail", "true");
  fireEvent.click(screen.getByRole("button", { name: "Back to settings" }));
  expect(settings).toHaveAttribute("data-mobile-detail", "false");
});

test("phone navigation supports return focus, app exit and a fresh menu on reopening", async () => {
  const p = props();
  const view = render(<SettingsDestination {...p} />);
  const appearance = within(
    screen.getByRole("navigation", { name: "Mobile settings sections" }),
  ).getByRole("button", { name: "Appearance" });
  fireEvent.click(appearance);
  await waitFor(() =>
    expect(
      screen
        .getAllByRole("heading", { name: "Appearance" })
        .find((element) => element.getAttribute("tabindex") === "-1"),
    ).toHaveFocus(),
  );
  fireEvent.click(screen.getByRole("button", { name: "Back to settings" }));
  await waitFor(() => expect(appearance).toHaveFocus());
  fireEvent.click(screen.getByRole("button", { name: "Back to app" }));
  expect(p.onExit).toHaveBeenCalledOnce();
  fireEvent.click(appearance);
  view.rerender(<SettingsDestination {...p} open={false} />);
  view.rerender(<SettingsDestination {...p} />);
  expect(screen.getByRole("button", { name: "Back to app" })).toBeTruthy();
});
test.each(interfaceLanguages.map(({code}) => code))(
  "approved sections and accessible controls follow the %s catalog",
  (language) => {
    const p = { ...props(), interfaceLanguage: language };
    render(<SettingsDestination {...p} />);
    const copy = getUiMessages(language).settings;
    expect(
      screen.getByRole("heading", { name: copy.title, level: 1 }),
    ).toBeTruthy();
    expect(screen.getByLabelText(copy.interfaceLanguage)).toBeTruthy();
    fireEvent.click(
      within(screen.getByRole("navigation", { name: copy.sections })).getByRole(
        "button",
        { name: copy.shortcuts },
      ),
    );
    expect(
      screen.getByRole("heading", { name: copy.trainingShortcuts }),
    ).toBeTruthy();
  },
);
test("appearance keeps the account text profile owner when its panel is reopened", async () => {
  const repository = {
    load: vi.fn().mockResolvedValue({ phone: "normal", desktop: "extra" }),
    save: vi.fn().mockResolvedValue(undefined),
  };
  render(
    <ReadingPreferencesProvider userId="a" repository={repository}>
      <SettingsDestination {...props()} />
    </ReadingPreferencesProvider>,
  );
  fireEvent.click(desktop("Appearance"));
  await waitFor(() =>
    expect(screen.getByRole("button", { name: "Extra large" })).toHaveAttribute(
      "aria-pressed",
      "true",
    ),
  );
  fireEvent.click(desktop("Languages"));
  fireEvent.click(desktop("Appearance"));
  expect(screen.getByRole("button", { name: "Extra large" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  expect(repository.load).toHaveBeenCalledOnce();
});

const dialogPrototype = HTMLDialogElement.prototype;
const originalShow = Object.getOwnPropertyDescriptor(
  dialogPrototype,
  "showModal",
);
const originalClose = Object.getOwnPropertyDescriptor(dialogPrototype, "close");
beforeAll(() => {
  Object.defineProperties(dialogPrototype, {
    showModal: {
      configurable: true,
      value() {
        this.setAttribute("open", "");
      },
    },
    close: {
      configurable: true,
      value() {
        this.removeAttribute("open");
      },
    },
  });
});
afterAll(() => {
  if (originalShow)
    Object.defineProperty(dialogPrototype, "showModal", originalShow);
  else Reflect.deleteProperty(dialogPrototype, "showModal");
  if (originalClose)
    Object.defineProperty(dialogPrototype, "close", originalClose);
  else Reflect.deleteProperty(dialogPrototype, "close");
});
test("searching another translation language emits its canonical code and restores picker focus", async () => {
  // This interaction contract uses the real lazy picker. Finish its cold
  // catalog module initialization before the role query's 1s polling window.
  await import("@/components/practice/settings/LanguagePicker");
  const p = props();
  render(<SettingsDestination {...p} />);
  const opener = screen.getByRole("button",{name:"Translation language"});
  opener.focus();
  fireEvent.click(opener);
  const search = await screen.findByRole("textbox");
  fireEvent.change(search, { target: { value: "pol" } });
  const dialog = screen.getByRole("dialog");
  fireEvent.click(
    within(dialog).getByRole("button", { name: "Polish polski pl" }),
  );
  expect(p.onTranslationLanguageChange).toHaveBeenCalledWith("pl");
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(opener).toHaveFocus();
});


test("translation Off remembers the previous language and its label re-enables it",()=>{
 const p=props();const view=render(<SettingsDestination {...p}/>);
 fireEvent.click(within(screen.getByRole("group", {name:"Translation language"})).getByRole("button",{name:"Off"}));
 view.rerender(<SettingsDestination {...p} translationLanguage={null}/>);
 expect(within(screen.getByRole("group", {name:"Translation language"})).getByRole("button",{name:"Off"})).toHaveAttribute("aria-pressed","true");
 fireEvent.click(screen.getByRole("button",{name:"German"}));
 expect(p.onTranslationLanguageChange).toHaveBeenLastCalledWith("de");
 expect(screen.getByRole("button",{name:"Translation language"})).toHaveAttribute("aria-haspopup","dialog");
});


test("additional translation is disabled with primary Off and available after primary selection", async () => {
 const p={...props(),translationLanguage:null,secondaryTranslationLanguage:"en",onSecondaryTranslationLanguageChange:vi.fn()};
 const view=render(<SettingsDestination {...p}/>);
 const primary=()=>within(screen.getByRole("group",{name:"Translation language"}));
 const secondary=()=>within(screen.getByRole("group",{name:"Additional translation language"}));
 expect(primary().getByRole("button",{name:"Off"})).toHaveAttribute("aria-pressed","true");
 expect(secondary().getByRole("button",{name:"Off"})).toHaveAttribute("aria-pressed","true");
 expect(secondary().getByRole("button",{name:"English"})).toBeDisabled();
 expect(secondary().getByRole("button",{name:"Additional translation language"})).toBeDisabled();
 view.rerender(<SettingsDestination {...p} translationLanguage="ru"/>);
 fireEvent.click(secondary().getByRole("button",{name:"Off"}));
 expect(p.onSecondaryTranslationLanguageChange).toHaveBeenLastCalledWith(null);
 expect(p.onTranslationLanguageChange).not.toHaveBeenCalled();
 view.rerender(<SettingsDestination {...p} translationLanguage="ru" secondaryTranslationLanguage={null}/>);
 expect(secondary().getByRole("button",{name:"Off"})).toHaveAttribute("aria-pressed","true");
 fireEvent.click(secondary().getByRole("button",{name:"English"}));
 expect(p.onSecondaryTranslationLanguageChange).toHaveBeenLastCalledWith("en");
 fireEvent.click(screen.getByRole("button",{name:"Additional translation language"}));
 expect(await screen.findByRole("dialog")).toBeInTheDocument();
});

test("leaving Settings removes the interface menu and does not reopen it on return", () => {
  const p = props();
  const view = render(<SettingsDestination {...p} />);
  fireEvent.click(screen.getByLabelText("Interface language"));
  expect(screen.getByRole("menu")).toBeInTheDocument();
  view.rerender(<SettingsDestination {...p} open={false} />);
  expect(document.querySelector('[role="menu"]')).toBeNull();
  view.rerender(<SettingsDestination {...p} />);
  expect(screen.getByLabelText("Interface language")).toHaveAttribute("aria-expanded", "false");
});

test("mobile feedback keeps an unfinished draft across Back and visiting another section, scoped to the account", () => {
  vi.stubGlobal("matchMedia", (media: string) => ({ matches: media === "(max-width: 700px)" }));
  const p = { ...props(), userId: "learner" };
  const view = render(<SettingsDestination {...p} />);
  const menu = within(screen.getByRole("navigation", { name: "Mobile settings sections" }));
  const open = (name: string) => fireEvent.click(menu.getByRole("button", { name }));
  const back = () => fireEvent.click(screen.getByRole("button", { name: "Back to settings" }));
  open("Feedback");
  fireEvent.change(screen.getByRole("textbox"), { target: { value: "Not sent" } });
  back();
  open("Account");
  expect(screen.queryByRole("textbox")).toBeNull();
  back();
  open("Feedback");
  expect(screen.getByRole("textbox")).toHaveValue("Not sent");
  view.rerender(<SettingsDestination {...p} userId="someone-else" />);
  expect(screen.getByRole("textbox")).toHaveValue("");
});

test("two history steps dismiss the language menu, then return to the mobile section list", async () => {
  vi.stubGlobal("matchMedia", (media: string) => ({ matches: media === "(max-width: 700px)" }));
  const p = props();
  // Wait for the previous test's unmounted dialogs to leave browser history.
  await new Promise<void>(resolve => runAfterBackLayers(resolve));
  history.pushState({}, "", "/?destination=settings");
  const back = async () => {
    await act(async () => {
      const popped = new Promise(resolve => window.addEventListener("popstate", resolve, { once: true }));
      history.back();
      await popped;
    });
  };
  render(<SettingsDestination {...p} />);
  const menu = within(screen.getByRole("navigation", { name: "Mobile settings sections" }));
  const languages = menu.getByRole("button", { name: "Languages" });
  fireEvent.click(languages);
  await act(async () => {});
  fireEvent.click(screen.getByLabelText("Interface language"));
  expect(screen.getByRole("menu")).toBeInTheDocument();
  await act(async () => {});
  await back();
  expect(screen.queryByRole("menu")).toBeNull();
  expect(screen.getByLabelText("Interface language")).toBeInTheDocument();
  await back();
  await waitFor(() => expect(languages).toHaveFocus());
  expect(screen.getByRole("button", { name: "Back to app" })).toBeInTheDocument();
  expect(p.onExit).not.toHaveBeenCalled();
  expect(location.search).toBe("?destination=settings");
});
