import { describe, expect, it } from "vitest";
import { conflictingTrainingBinding, normalizeTrainingBindings } from "@/components/training/trainingHotkeys";

describe("Learn shortcuts", () => {
  it("adds a free default without replacing older account bindings", () => {
    const bindings = normalizeTrainingBindings({
      answer: ["Space", null],
      good: ["K", null],
      translation: ["ArrowRight", null],
      hint: ["U", null],
    });

    expect(bindings.translation).toEqual(["ArrowRight", null]);
    expect(bindings.hint).toEqual(["U", null]);
    expect(bindings.learn).toEqual(["Enter", null]);
  });

  it("keeps an explicit Learn binding and shares ArrowRight across card phases", () => {
    const defaults = normalizeTrainingBindings({});
    expect(conflictingTrainingBinding(defaults, "learn", 0, "ArrowRight")).toBeUndefined();
    expect(conflictingTrainingBinding(defaults, "translation", 0, "ArrowRight")).toBe("learn");
    const bindings = normalizeTrainingBindings({ learn: ["F", null] });
    expect(bindings.learn).toEqual(["F", null]);
    expect(normalizeTrainingBindings({ learn: [null, null] }).learn).toEqual([null, null]);
  });
});
