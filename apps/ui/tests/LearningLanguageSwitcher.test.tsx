import React from "react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { expect, test, vi } from "vitest";
import { LearningLanguageSwitcher } from "@/components/navigation/LearningLanguageSwitcher";
import { getUiMessages } from "@/lib/uiMessages";

test("a failed preference save keeps the old language and allows a retry", async () => {
  const save = vi.fn().mockRejectedValueOnce(new Error("offline")).mockResolvedValueOnce(undefined);
  const onChange = vi.fn();
  render(<LearningLanguageSwitcher locale="en" value="nl" disabled={false}
    languages={["nl","de"]} save={save} onChange={onChange}/>);
  const button = screen.getByRole("button", {name:/Learning language.*Dutch/});
  fireEvent.click(button);
  fireEvent.click(screen.getByRole("menuitemradio", {name:"German"}));
  expect(await screen.findByText(getUiMessages("en").materialPreferences.saveError)).toBeVisible();
  expect(screen.getByRole("menuitemradio", {name:"Dutch"})).toHaveAttribute("aria-checked","true");
  expect(onChange).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("menuitemradio", {name:"German"}));
  await waitFor(() => expect(onChange).toHaveBeenCalledExactlyOnceWith("de"));
  expect(screen.queryByRole("menu")).toBeNull();
  expect(button).toHaveFocus();
});

test("managing languages does not change the active language", () => {
  const onManage = vi.fn(), onChange = vi.fn();
  render(<LearningLanguageSwitcher locale="ru" value="nl" disabled={false}
    languages={["nl"]} onManage={onManage} onChange={onChange}/>);
  fireEvent.click(screen.getByRole("button", {name:/Изучаемый язык/}));
  fireEvent.click(screen.getByRole("menuitem", {name:"Управление языками"}));
  expect(onManage).toHaveBeenCalledOnce();
  expect(onChange).not.toHaveBeenCalled();
});
