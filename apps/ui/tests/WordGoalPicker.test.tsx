import React from "react";
import { fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, test, vi } from "vitest";
import { GoalPicker } from "@/components/words/GoalPicker";
import type { WordGoal } from "@/components/words/types";

vi.mock("@/lib/i18n/useInterfaceLanguage", () => ({ useInterfaceLanguage: () => "ru" }));

const goals: WordGoal[] = [
  { key: "uA2", label: "До A2", section: "По программе", known: 0, total: 145 },
  { key: "knm", label: "Лексика KNM", section: "По программе", known: 0, total: 391 },
  { key: "A2", label: "Только A2", section: "Отдельный уровень", known: 0, total: 23 },
  { key: "personal", label: "Мои коллекции", section: "Свои слова", known: 0, total: 1 },
];

function renderPicker() {
  const onGoal = vi.fn();
  render(<>
    <GoalPicker goal={goals[1]} goals={goals} onGoal={onGoal} />
    <button>Далее</button>
  </>);
  return { onGoal, trigger: screen.getByRole("button", { name: "Цель: Лексика KNM" }) };
}

test("shows grouped goals with meaning totals and focuses the selected goal", () => {
  const { trigger, onGoal } = renderPicker();
  fireEvent.click(trigger);
  expect(trigger).toHaveAttribute("aria-expanded", "true");
  const menu = screen.getByRole("menu", { name: "Цель" });
  expect(menu).toHaveAccessibleDescription("Выбранная цель видна и в «Тренировке».");
  const programme = within(menu).getByRole("group", { name: "По программе" });
  const personal = within(menu).getByRole("group", { name: "Свои слова" });
  const checked = within(programme).getByRole("menuitemradio", { name: /Лексика KNM.*391 значение/, checked: true });
  expect(checked).toHaveFocus();
  expect(within(programme).getByRole("menuitemradio", { name: /До A2 включительно.*145 значений/ })).toBeVisible();
  expect(within(personal).getByRole("menuitemradio", { name: /Мои коллекции.*1 значение/ })).toBeVisible();
  fireEvent.click(checked);
  expect(onGoal).not.toHaveBeenCalled();
  expect(trigger).toHaveFocus();
});

test("can save a currently displayed goal when it differs from the training summary", async () => {
  const user = userEvent.setup();
  const onGoal = vi.fn();
  const combined = { ...goals[3], key: "combined", label: "Подборки и коллекции", total: 842 };
  render(<GoalPicker goal={combined} goals={[...goals, combined]} savedGoalKey="knm" onGoal={onGoal} />);
  const trigger = screen.getByRole("button", { name: "Цель: Подборки и коллекции" });
  await user.click(trigger);
  expect(screen.getByRole("menu", { name: "Цель" })).toHaveAccessibleDescription(
    "Нажмите на цель, чтобы сохранить её для «Тренировки».",
  );
  expect(screen.getByRole("menuitemradio", { name: /Подборки и коллекции.*842 значения/, checked: true })).toHaveFocus();
  await user.keyboard("{Enter}");
  expect(onGoal).toHaveBeenCalledExactlyOnceWith("combined");
  expect(trigger).toHaveFocus();
});

test("selects a goal with the keyboard and returns focus to the trigger", async () => {
  const user = userEvent.setup();
  const { trigger, onGoal } = renderPicker();
  trigger.focus();
  await user.keyboard("{ArrowDown}");
  expect(screen.getByRole("menuitemradio", { name: /^До A2/ })).toHaveFocus();
  await user.keyboard("{End}{ArrowDown}{ArrowUp}");
  expect(screen.getByRole("menuitemradio", { name: /^Мои коллекции/ })).toHaveFocus();
  await user.keyboard("{Enter}");
  expect(onGoal).toHaveBeenCalledExactlyOnceWith("personal");
  expect(trigger).toHaveAttribute("aria-expanded", "false");
  expect(trigger).toHaveFocus();
});

test("closes on Escape, tab navigation, and pointer input outside", async () => {
  const user = userEvent.setup();
  const { trigger, onGoal } = renderPicker();
  const next = screen.getByRole("button", { name: "Далее" });

  await user.click(trigger);
  await user.keyboard("{Escape}");
  expect(trigger).toHaveFocus();
  expect(screen.queryByRole("menu")).toBeNull();

  await user.keyboard("{ArrowUp}");
  expect(screen.getByRole("menuitemradio", { name: /^Мои коллекции/ })).toHaveFocus();
  await user.tab({ shift: true });
  expect(trigger).toHaveFocus();
  expect(screen.queryByRole("menu")).toBeNull();

  await user.click(trigger);
  await user.tab();
  expect(next).toHaveFocus();
  expect(screen.queryByRole("menu")).toBeNull();

  await user.click(trigger);
  await user.click(next);
  expect(next).toHaveFocus();
  expect(screen.queryByRole("menu")).toBeNull();
  expect(onGoal).not.toHaveBeenCalled();
});
