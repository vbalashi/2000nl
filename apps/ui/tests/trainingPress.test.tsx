import React from "react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { expect, test, vi } from "vitest";
import { TrainingInteractionSettings } from "@/components/practice/ui/TrainingInteractionSettings";
import { TrainingInteractionPreferencesProvider, defaultTrainingInteractions } from "@/components/practice/ui/TrainingInteractionPreferences";
import { RatingControls } from "@/components/practice/RatingControls";
import { TrainingShortcutContext, useTrainingCardShortcuts } from "@/components/training/TrainingShortcutContext";
import { defaultTrainingBindings } from "@/components/training/trainingHotkeys";
import { confirmTrainingPress } from "@/components/training/trainingPress";

vi.mock("@/components/training/trainingPress", () => ({ confirmTrainingPress: vi.fn() }));

function Card({ rate }: { rate: () => void }) {
  const ref = React.useRef<HTMLElement>(null);
  const feedback = useTrainingCardShortcuts(ref, { good: rate });
  return <section ref={ref} data-training-shortcut-card {...feedback}>
    <RatingControls trainingShortcuts onRate={rate} />
  </section>;
}

test("a remapped shortcut and a tap confirm the same grade immediately, once per action", () => {
  const rate = vi.fn();
  render(<TrainingShortcutContext.Provider value={{
    bindings: { ...defaultTrainingBindings, good: ["3", null] }, enabled: true, showBadges: false,
  }}><Card rate={rate} /></TrainingShortcutContext.Provider>);
  const good = screen.getByRole("button", {name: "Good"});
  fireEvent.keyDown(window, {key:"k"});
  fireEvent.keyDown(window, {key:"3", repeat:true});
  expect(confirmTrainingPress).not.toHaveBeenCalled();
  fireEvent.keyDown(window, {key:"3"});
  expect(confirmTrainingPress).toHaveBeenCalledWith(good, "keyboard");
  expect(rate).toHaveBeenCalledOnce();
  fireEvent.click(good);
  expect(confirmTrainingPress).toHaveBeenLastCalledWith(good, "click");
  expect(confirmTrainingPress).toHaveBeenCalledTimes(2);
  expect(rate).toHaveBeenCalledTimes(2);
});

test("the card animation switch controls both input paths without changing grading", async () => {
  vi.clearAllMocks();
  const rate = vi.fn();
  const save = vi.fn().mockResolvedValue(undefined);
  render(
    <TrainingInteractionPreferencesProvider userId="" initial={defaultTrainingInteractions}
      repository={{load: vi.fn(), save}}>
      <TrainingInteractionSettings language="en" />
      <Card rate={rate} />
    </TrainingInteractionPreferencesProvider>
  );
  const toggle = screen.getByRole("switch", {name: "Card animation"});
  const good = screen.getByRole("button", {name: "Good"});
  const grade = () => {
    fireEvent.keyDown(window, {key: "k"});
    fireEvent.click(good);
  };
  fireEvent.click(toggle);
  expect(good.closest("section")).toHaveAttribute("data-training-motion", "false");
  grade();
  expect(rate).toHaveBeenCalledTimes(2);
  expect(confirmTrainingPress).not.toHaveBeenCalled();
  await waitFor(() => expect(toggle).toBeEnabled());
  expect(save).toHaveBeenCalledWith("", {...defaultTrainingInteractions, animation: false});
  fireEvent.click(toggle);
  expect(good.closest("section")).toHaveAttribute("data-training-motion", "true");
  grade();
  expect(rate).toHaveBeenCalledTimes(4);
  expect(confirmTrainingPress).toHaveBeenCalledTimes(2);
  await waitFor(() => expect(toggle).toBeEnabled());
});
