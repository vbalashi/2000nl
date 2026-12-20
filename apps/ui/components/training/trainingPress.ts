/** Keep feedback on the control itself so it disappears with the action row. */
export function confirmTrainingPress(button: HTMLButtonElement | null, source: "keyboard" | "click") {
  if (!button || button.disabled) return;
  const rating = button.hasAttribute("data-rating");
  const face = rating ? button.firstElementChild : button;
  if (!face?.animate) return;

  if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;
  const pressed: Keyframe = {
    offset: 0,
    backgroundColor: rating
      ? "color-mix(in srgb, currentColor 16%, var(--practice-surface))"
      : "color-mix(in srgb, currentColor 12%, var(--practice-surface))",
  };
  if (source === "keyboard") {
    pressed.scale = button.dataset.trainingPress === "audio" ? ".94" : rating ? ".97" : ".98";
    if (rating) pressed.translate = "0 1px";
  }
  try {
    face.animate([pressed, {offset: 1}], {duration: 150, easing: "ease-out"});
  } catch {
    // An unsupported keyframe must never prevent a shortcut from grading the card.
  }
}
