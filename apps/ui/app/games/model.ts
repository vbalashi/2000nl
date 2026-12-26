export type Language = "ru" | "en";
export interface Item {
  id: string;
  key: string;
  word: string;
  skill: string;
  task: string;
  cue?: string;
  prompt: string;
  options?: string[];
  answers: string[];
  input?: boolean;
  retry?: { prompt: string; cue?: string };
  /** In the changes pack, the explanation works for both prompts. */
  retryFeedbackCompatible?: boolean;
  explain?: string;
  dictionary?: true;
  feedback?: Record<string, string>;
  /** Exact Dutch fragments in the localized explanation and feedback. */
  nlPhrases?: string[];
  partner?: string;
}

export type Pack = { id: string; title: string; description: string; items: string[] };
export type Catalog = { bindings?: Record<string, import("./matchedEntries").QuestionBinding>; packs: Record<string, Pack[]>; items: Record<string, Item> };
export type Rating = "yes" | "miss" | "hint";
export type Round = {
  title: string;
  questions: Item[];
  alternate: boolean;
  /** Material questions that start on the second phrase, fixed at launch. */
  alternateIds?: ReadonlySet<string>;
  retry: boolean;
  pack?: Pack;
  nextStory?: Pack;
  storyOffset?: number;
  nextReplayOffset?: number;
  storyTotal?: number;
};

export function normalizeAnswer(s: string) {
  return s.trim().normalize("NFC").replace(/[’ʼ]/g, "'").replace(/\s+/g, " ");
}

export function accepts(item: Item, answer: string) {
  const normalize = (s: string) => item.dictionary ? normalizeAnswer(s).toLowerCase() : normalizeAnswer(s);
  return item.answers.some((v) => normalize(v) === normalize(answer));
}

export function questionText(item: Item, alternate: boolean) {
  const { prompt, cue } = alternate && item.retry ? item.retry : item;
  const [before, after] = prompt.split("___");
  return { before, after, cue };
}

export function roundQuestionText(item: Item, round: Round) {
  // A results-screen correction flips the phrase each question actually used.
  return questionText(item, round.alternateIds?.has(item.id) ? !round.alternate : round.alternate);
}

// Shuffle exactly once on launch. A re-render or a hint must not move any choices.
export function prepareQuestion(item: Item): Item {
  if (item.skill.startsWith("article")) return { ...item, options: ["de", "het"] };
  if (!item.options) return item;
  const options = [...item.options];
  for (let n = options.length - 1; n > 0; n--) {
    const index = Math.floor(Math.random() * (n + 1));
    [options[n], options[index]] = [options[index], options[n]];
  }
  return { ...item, options };
}

export function dictionarySource(id: string) {
  return /^dict1_[sp]_([a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12})_[a-f0-9]{32}$/.exec(id)?.[1];
}
