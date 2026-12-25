export type GuestCollection = {
  slug: string;
  title: string;
  language: string;
  level: string;
  count: number;
  started: number;
  gamesAvailable: boolean;
  art?: string;
};

export type GuestWord = {
  word: string;
  definition: string;
  example: string | null;
  started: boolean;
};
