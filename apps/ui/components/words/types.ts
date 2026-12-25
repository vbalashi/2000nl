export type DirectionState = 0 | 1 | 2 | 3;
export type WordPoint = { id: string; direct: DirectionState; reverse: DirectionState };
export type WordEntry = WordPoint & {
  word: string;
  definition: string;
  topics: Pick<WordTopic, "id" | "title" | "thumbnail" | "slug">[];
  collections?: string[];
  hasIllustration?: boolean;
  illustration?: string;
  illustrationCredit?: { sourceUrl: string };
};
type RecallDirection = "direct" | "reverse";
export type WordHistoryEvent =
  | { at: string; direction?: undefined; grade?: undefined }
  | { at: string; direction: RecallDirection; grade?: 1 | 2 | 3 | 4 };
export type WordHistory = {
  id: string;
  events: WordHistoryEvent[];
  more: boolean;
  next: Partial<Record<RecallDirection, string>>;
};
export type WordGoal = { key: string; label: string; section: string; known: number; total: number };
export type WordLevel = { key: string; label: string; known: number; total: number; topicIds: string[] };
export type WordTopic = { id: string; title: string; subtitle?: string; slug?: string; thumbnail?: string; personal: boolean; known: number; total: number };
export type WordSummary = { goal: WordGoal; version: string };
export type WordPage = WordSummary & {
  goals: WordGoal[];
  topics: WordTopic[];
  points: WordPoint[];
  levels?: WordLevel[];
  topic?: WordTopic;
  entries?: WordEntry[];
  contour?: number[][];
};
export type WordMapProps = {
  language: string;
  tabs?: React.ReactNode;
  selectedEntry?: string;
  onEntry?: (id: string | null) => void;
  page: WordPage;
  savedGoalKey?: string;
  onGoal: (key: string) => void;
  onTopic: (id: string | null) => void;
  onLaunch: () => void;
  onFindWords?: () => void;
  onOpenTopicLibrary?: () => void;
  topicGames?: React.ReactNode;
  loading?: boolean;
  launching?: boolean;
  launchError?: string;
  disabled?: boolean;
  notice?: string;
  loadHistory: (id: string, signal: AbortSignal) => Promise<WordHistory>;
  loadEntry: (id: string, signal?: AbortSignal) => Promise<WordEntry>;
};
export type WordGlimpseProps =
  | { goal: WordGoal; collection?: never; onOpen: () => void; onRetry?: never }
  | { goal?: never; collection: { title: string; language: string; started: number; total: number }; onOpen: () => void; onRetry?: never }
  | { goal?: never; collection?: never; onOpen?: never; onRetry?: () => void };

export function isKnownMeaning(point: WordPoint) {
  return point.direct >= 2 && point.reverse >= 2;
}
