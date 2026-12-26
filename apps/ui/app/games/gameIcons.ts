import {
  ArrowDownUp, CaseSensitive, Copy, Equal, Image, Layers3, Lightbulb, Puzzle, RotateCcw,
  Shuffle, SpellCheck, Timer, Wrench,
} from "lucide-react";

const icons = {
  mix: Shuffle,
  articles: CaseSensitive,
  verbs: Timer,
  past_singular: Timer,
  past_plural: Timer,
  plural: Copy,
  antonyms: ArrowDownUp,
  synonyms: Equal,
  comparisons: Layers3,
  changes: RotateCcw,
  diminutive: Lightbulb,
  pictures: Image,
  domino: Puzzle,
  repair: Wrench,
};

export function gameIcon(id: string) {
  return icons[id as keyof typeof icons] ?? SpellCheck;
}
