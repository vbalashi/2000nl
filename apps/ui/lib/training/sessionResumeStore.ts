import type {
  CardFilter,
  TrainingFocusFilter,
  TrainingExerciseFamily,
  TrainingMode,
  TrainingSessionSize,
  WordListType,
} from "../types";

export type TrainingSessionResumeRecord = {
  /** Stable saved recipe identity, distinct from the server session. */
  trainingId?: string;
  /** Display snapshot only; never a scheduling or preset identity. */
  sessionName?: string;
  sessionId: string;
  userId: string;
  /** The server-backed session family; old records are ordinary meaning sessions. */
  family?: TrainingExerciseFamily;
  languageCode: string;
  listId: string | null;
  listType: WordListType | null;
  scenarioId: string;
  modes: TrainingMode[];
  cardFilter: CardFilter;
  newReviewRatio: number;
  focusFilter: TrainingFocusFilter;
  sessionSize: TrainingSessionSize;
};

const storageKey = (userId: string) => `2000nl:training-session:${userId}`;
// Older records predate the global picker and still own their startup language.
// Only an explicit switch away from that run should suppress auto-resume.
export function parkTrainingSession(userId: string) {
  try {
    const key = storageKey(userId);
    const raw = window.localStorage.getItem(key);
    if (!raw) return;
    const saved = JSON.parse(raw);
    if (parseResumeRecord(saved)?.userId === userId && !saved.parked)
      window.localStorage.setItem(key, JSON.stringify({...saved, parked:true}));
  } catch { /* Optional local recovery must not prevent changing language. */ }
}

export function canRestoreTraining(record: TrainingSessionResumeRecord, language: string) {
  if (record.languageCode === language) return true;
  try {
    const raw = window.localStorage.getItem(storageKey(record.userId));
    const saved = raw && JSON.parse(raw);
    return saved?.sessionId === record.sessionId && !saved.parked;
  } catch { return false; }
}

const ownerStorageKey = "2000nl:training-session-owner";
const ownerLockKey = (ownerId: string) =>
  `2000nl:training-session-owner:${ownerId}`;
let memoryOwnerId: string | null = null;

type TrainingSessionOwnerStorage = Pick<Storage, "getItem" | "setItem">;
type TrainingSessionOwnerClaim = "acquired" | "occupied" | "unavailable";
type TrainingSessionOwnerLockRequester = (
  name: string,
  hold: (claim: TrainingSessionOwnerClaim) => Promise<void>,
) => void;

type TrainingSessionOwnerCoordinator = {
  resolveOwnerId: () => Promise<string>;
  dispose: () => void;
};

type TrainingSessionOwnerChange = {
  previousOwnerId: string;
  ownerId: string;
};

type StoredTrainingSessionResumeRecord = TrainingSessionResumeRecord & {
  ownerId: string;
};

const createOwnerId = (): string => {
  const randomUuid = globalThis.crypto?.randomUUID?.bind(globalThis.crypto);
  if (randomUuid) return randomUuid();
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
};

export function createTrainingSessionOwnerCoordinator({
  storage,
  requestLock,
  createOwnerId: createId = createOwnerId,
  previousOwnerId = null,
  onOwnerIdChanged,
  requiredOwnerId,
}: {
  storage: TrainingSessionOwnerStorage;
  requestLock?: TrainingSessionOwnerLockRequester;
  createOwnerId?: () => string;
  previousOwnerId?: string | null;
  /** Reopening a closed tab may only claim its original, now idle lease. */
  requiredOwnerId?: string;
  onOwnerIdChanged?: (change: TrainingSessionOwnerChange) => void;
}): TrainingSessionOwnerCoordinator {
  let candidate = requiredOwnerId ?? storage.getItem(ownerStorageKey) ?? createId();
  if (!requiredOwnerId) storage.setItem(ownerStorageKey, candidate);
  let ownerPromise: Promise<string> | null = null;
  let releaseLease: (() => void) | null = null;
  let disposed = false;

  const resolveCandidate = () => {
    if (!requiredOwnerId) storage.setItem(ownerStorageKey, candidate);
    if (previousOwnerId && previousOwnerId !== candidate) {
      onOwnerIdChanged?.({
        previousOwnerId,
        ownerId: candidate,
      });
    }
    return candidate;
  };

  const claimCandidate = (ownerId: string) =>
    new Promise<TrainingSessionOwnerClaim>((resolve) => {
      if (!requestLock) {
        resolve(requiredOwnerId ? "unavailable" : "acquired");
        return;
      }
      let settled = false;
      let release!: () => void;
      const held = new Promise<void>((resolveHeld) => {
        release = resolveHeld;
      });
      const settle = (claim: TrainingSessionOwnerClaim) => {
        if (settled) return;
        settled = true;
        resolve(claim);
      };
      try {
        requestLock(ownerLockKey(ownerId), async (claim) => {
          settle(claim);
          if (claim !== "acquired") return;
          releaseLease = release;
          if (disposed) release();
          await held;
        });
      } catch {
        settle("unavailable");
      }
    });

  const resolveOwnerId = () => {
    ownerPromise ??= (async () => {
      while (!disposed) {
        const claim = await claimCandidate(candidate);
        if (claim === "acquired" && !disposed) {
          return resolveCandidate();
        }
        if (requiredOwnerId) throw new Error("Training owner is unavailable");
        candidate = createId();
        storage.setItem(ownerStorageKey, candidate);
        if (claim === "unavailable") return resolveCandidate();
      }
      throw new Error("Training session owner coordinator was disposed");
    })();
    return ownerPromise;
  };

  return {
    resolveOwnerId,
    dispose: () => {
      disposed = true;
      releaseLease?.();
      releaseLease = null;
    },
  };
}

let browserOwnerCoordinator: TrainingSessionOwnerCoordinator | null = null;
let browserOwnerLifecycleInstalled = false;
let browserResolvedOwnerId: string | null = null;
const browserOwnerInvalidationSubscribers = new Set<() => void>();

const createBrowserLockRequester = (): TrainingSessionOwnerLockRequester => {
  if (typeof navigator === "undefined" || !navigator.locks) {
    // Without an exclusive presence primitive, keep ownership collision-safe
    // by rotating instead of trusting a possibly cloned sessionStorage value.
    // Supported browsers retain reload ownership through the Web Locks lease.
    return (_name, hold) => void hold("unavailable");
  }
  return (name, hold) => {
    let callbackStarted = false;
    void navigator.locks
      .request(name, { mode: "exclusive", ifAvailable: true }, async (lock) => {
        callbackStarted = true;
        await hold(lock ? "acquired" : "occupied");
      })
      .catch(() => {
        if (!callbackStarted) void hold("unavailable");
      });
  };
};

const suspendTrainingSessionOwner = (): void => {
  browserOwnerCoordinator?.dispose();
  browserOwnerCoordinator = null;
};

export function releaseTrainingSessionOwner(): void {
  suspendTrainingSessionOwner();
  browserResolvedOwnerId = null;
  memoryOwnerId = null;
}

export function subscribeTrainingSessionOwnerInvalidation(
  onInvalidate: () => void,
): () => void {
  browserOwnerInvalidationSubscribers.add(onInvalidate);
  return () => browserOwnerInvalidationSubscribers.delete(onInvalidate);
}

const getTrainingSessionOwnerId = async (): Promise<string> => {
  if (typeof window === "undefined") {
    memoryOwnerId ??= createOwnerId();
    return memoryOwnerId;
  }
  if (!browserOwnerLifecycleInstalled) {
    browserOwnerLifecycleInstalled = true;
    // BFCache freezes the page but preserves its JavaScript heap. Release the
    // live lease while hidden, retaining the last identity so pageshow can
    // detect whether another tab claimed it in the meantime.
    window.addEventListener("pagehide", suspendTrainingSessionOwner);
    window.addEventListener("pageshow", () => {
      void getTrainingSessionOwnerId().catch(() => undefined);
    });
  }
  try {
    browserOwnerCoordinator ??= createTrainingSessionOwnerCoordinator({
      storage: window.sessionStorage,
      requestLock: createBrowserLockRequester(),
      previousOwnerId: browserResolvedOwnerId,
      onOwnerIdChanged: () => {
        browserOwnerInvalidationSubscribers.forEach((onInvalidate) =>
          onInvalidate(),
        );
      },
    });
    const ownerId = await browserOwnerCoordinator.resolveOwnerId();
    browserResolvedOwnerId = ownerId;
    return ownerId;
  } catch {
    memoryOwnerId ??= createOwnerId();
    return memoryOwnerId;
  }
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  Boolean(value && typeof value === "object" && !Array.isArray(value));

const isCardFilter = (value: unknown): value is CardFilter =>
  value === "new" || value === "review" || value === "both";

const isSessionSize = (value: unknown): value is TrainingSessionSize =>
  value === "all-due-today" ||
  (typeof value === "number" && Number.isInteger(value) && value > 0);

const isWordListType = (value: unknown): value is WordListType =>
  value === "curated" || value === "user";

const isTrainingMode = (value: unknown): value is TrainingMode =>
  value === "word-to-definition" ||
  value === "definition-to-word" ||
  value === "listen-recognize";

const isTrainingSessionFamily = (
  value: unknown,
): value is TrainingExerciseFamily =>
  value === "meaning" || value === "idiom" || value === "sentence" || value === "word-in-context";

const parseResumeRecord = (
  value: unknown,
): StoredTrainingSessionResumeRecord | null => {
  if (!isRecord(value)) return null;
  if (
    typeof value.sessionId !== "string" ||
    typeof value.userId !== "string" ||
    typeof value.ownerId !== "string" ||
    typeof value.languageCode !== "string" ||
    typeof value.scenarioId !== "string" ||
    !isCardFilter(value.cardFilter) ||
    !isSessionSize(value.sessionSize) ||
    !Array.isArray(value.modes) ||
    !value.modes.every(isTrainingMode) ||
    typeof value.newReviewRatio !== "number" ||
    !Number.isFinite(value.newReviewRatio) ||
    !isRecord(value.focusFilter) ||
    (value.family !== undefined && !isTrainingSessionFamily(value.family))
  ) {
    return null;
  }
  const listType = value.listType === null ? null : value.listType;
  if (listType !== null && !isWordListType(listType)) return null;
  const listId = value.listId === null ? null : value.listId;
  if (listId !== null && typeof listId !== "string") return null;
  return {
    ...(typeof value.sessionName === "string" && value.sessionName.trim()
      ? { sessionName: value.sessionName.trim().slice(0, 160) } : {}),
    ...(typeof value.trainingId === "string" && value.trainingId.length <= 160 ? {trainingId:value.trainingId} : {}),
    sessionId: value.sessionId,
    userId: value.userId,
    ownerId: value.ownerId,
    ...(isTrainingSessionFamily(value.family) ? { family: value.family } : {}),
    languageCode: value.languageCode,
    listId,
    listType,
    scenarioId: value.scenarioId,
    modes: value.modes,
    cardFilter: value.cardFilter,
    newReviewRatio: value.newReviewRatio,
    focusFilter: value.focusFilter as TrainingFocusFilter,
    sessionSize: value.sessionSize,
  };
};

export async function readTrainingSessionResume(
  userId: string,
): Promise<TrainingSessionResumeRecord | null> {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(storageKey(userId));
    if (!raw) return null;
    const record = parseResumeRecord(JSON.parse(raw));
    const ownerId = await getTrainingSessionOwnerId();
    if (
      record?.userId !== userId ||
      record.ownerId !== ownerId ||
      window.localStorage.getItem(storageKey(userId)) !== raw
    ) {
      return null;
    }
    const { ownerId: _ownerId, ...resumeRecord } = record;
    return resumeRecord;
  } catch {
    return null;
  }
}

/**
 * A closed window leaves the record but releases its Web Lock. Previewing that
 * record must neither reserve the session nor change normal reload behaviour.
 * The returned claim rechecks both the exact record and the exclusive lease.
 */
export async function findClosedTrainingSession(userId: string) {
  if (typeof window === "undefined" || !navigator.locks) return null;
  try {
    const key = storageKey(userId);
    const raw = window.localStorage.getItem(key);
    if (!raw) return null;
    const saved = parseResumeRecord(JSON.parse(raw));
    if (!saved?.ownerId || saved.userId !== userId || !saved.sessionId) return null;
    const { ownerId, ...record } = saved;
    if (ownerId === await getTrainingSessionOwnerId()) return null;
    const lockName = ownerLockKey(ownerId);
    const isCurrent = () => {
      try { return window.localStorage.getItem(key) === raw; }
      catch { return false; }
    };
    const available = navigator.locks.query
      ? !(await navigator.locks.query()).held?.some(lock => lock.name === lockName)
      : await navigator.locks.request(
          lockName, { mode: "exclusive", ifAvailable: true }, lock => Boolean(lock),
        );
    if (!available || !isCurrent()) return null;
    const claim = async (canCommit: () => boolean) => {
      const previous = browserOwnerCoordinator;
      if (!previous || !canCommit() || !isCurrent()) return false;
      // Stage the lease without changing sessionStorage while admission is
      // pending. A pagehide, account change or concurrent Start cancels it.
      const next = createTrainingSessionOwnerCoordinator({
        requiredOwnerId: ownerId,
        storage: window.sessionStorage,
        requestLock: createBrowserLockRequester(),
      });
      try {
        await next.resolveOwnerId();
        if (previous !== browserOwnerCoordinator || !canCommit() || !isCurrent()) return false;
        window.sessionStorage.setItem(ownerStorageKey, ownerId);
        browserOwnerCoordinator = next;
        browserResolvedOwnerId = ownerId;
        previous.dispose();
        return true;
      } catch {
        return false;
      } finally {
        if (browserOwnerCoordinator !== next) next.dispose();
      }
    };
    return { record, claim, isCurrent };
  } catch {
    // No reliable lock or storage means the other window may still be alive.
    return null;
  }
}

export async function writeTrainingSessionResume(
  record: TrainingSessionResumeRecord,
): Promise<void> {
  if (typeof window === "undefined") return;
  try {
    const stored: StoredTrainingSessionResumeRecord = {
      ...record,
      ownerId: await getTrainingSessionOwnerId(),
    };
    window.localStorage.setItem(
      storageKey(record.userId),
      JSON.stringify(stored),
    );
  } catch {
    // A storage quota/privacy failure must not block starting training.
  }
}

export async function clearTrainingSessionResume(userId: string): Promise<void> {
  if (typeof window === "undefined") return;
  try {
    const raw = window.localStorage.getItem(storageKey(userId));
    if (!raw) return;
    const record = parseResumeRecord(JSON.parse(raw));
    const ownerId = await getTrainingSessionOwnerId();
    if (
      !record ||
      record.userId !== userId ||
      record.ownerId !== ownerId ||
      window.localStorage.getItem(storageKey(userId)) !== raw
    ) {
      return;
    }
    window.localStorage.removeItem(storageKey(userId));
  } catch {
    // Best-effort cleanup only.
  }
}

export function subscribeTrainingSessionInvalidation(
  userId: string,
  onInvalidate: () => void,
): () => void {
  if (typeof window === "undefined") return () => undefined;
  const key = storageKey(userId);
  let disposed = false;
  let removeListener: () => void = () => undefined;
  void getTrainingSessionOwnerId().then((ownerId) => {
    if (disposed) return;
    const onStorage = (event: StorageEvent) => {
      if (event.key !== key || !event.newValue) return;
      try {
        const record = parseResumeRecord(JSON.parse(event.newValue));
        if (record?.userId === userId && record.ownerId !== ownerId) {
          onInvalidate();
        }
      } catch {
        // Ignore unrelated or malformed same-origin storage traffic.
      }
    };
    window.addEventListener("storage", onStorage);
    removeListener = () => window.removeEventListener("storage", onStorage);
  });
  return () => {
    disposed = true;
    removeListener();
  };
}
