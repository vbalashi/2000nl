"use client";
import { useBackLayer } from "@/components/navigation/useBackLayer";
import { ReadPlaceholder } from "@/components/practice/ui/ReadPlaceholder";
import { defaultSessionLength } from "@/lib/preferences/sessionLength";
import { assistantSubtitleQuestionLimit, looksLikeSubtitles } from "@/lib/platform/subtitleImportLimits";
import { CollectionAddition, type CollectionAdditionSubmission } from "./CollectionAddition";
import React, { useEffect, useLayoutEffect, useRef, useState } from "react";
import {
  ArrowRight,
  FilePenLine,
  FolderCheck,
  ChevronDown,
  ChevronUp,
  Link2,
  List,
  Quote,
  Play,
  Pencil,
  Plus,
  Sparkles,
  X,
} from "lucide-react";
import { ActionButton } from "@/components/practice/ui/ActionButton";
import { ActionMenu } from "@/components/practice/ui/ActionMenu";
import { AllowanceNotice } from "@/components/practice/ui/AllowanceNotice";
import { IconAction } from "@/components/practice/ui/IconAction";
import { DictationComposer } from "@/components/practice/ui/DictationComposer";
import { useAzureDictation } from "@/lib/audio/useAzureDictation";
import { authenticatedJsonHeaders } from "@/lib/platform/platformV2Http";
import {
  assistantLabels,
  assistantGlobalQuestionLimit,
  type CollectionAdditionReceipt,
  type SourceHit,
  type AssistantTurn,
  type AssistantArticle,
  type Suggestion,
  type AssistantReply,
} from "@/lib/platform/personalCardAssistantContract";
import type { OnboardingLanguage } from "@/lib/onboardingI18n";
import { allowanceOperationHeader, type AssistantAllowanceKind, type AssistantAllowances } from "@/lib/platform/assistantAllowanceContract";
import { formatUiCount, formatUiMessage, getPartOfSpeechLabel } from "@/lib/uiMessages";
import { languageAutonym } from "@/lib/languages/languageDisplayName";
import { partId } from "@/lib/vocabulary/partsOfSpeech";
import {saveSearchChat,type SearchChat} from "./lastSearchChat";
import { getInterfaceCatalog } from "@/lib/i18n/catalog";
import {searchRecoveryCopy} from "./searchRecoveryCopy";
import { personalCardCopy } from "./personalCardCopy";
import { AssistantReplyFeedback } from "./AssistantReplyFeedback";
import { assistantAttemptHeader, assistantTraceHeader, readAssistantFailure,
  type AssistantAttempt, type AssistantFailureReason } from "@/lib/platform/assistantAttempt";
import { assistantFeedbackSourcesLimit, assistantFeedbackSourceTextLimit,
  type AssistantFeedbackExchange, type AssistantFeedbackVote } from "@/lib/platform/assistantFeedbackContract";
import { AssistantDictionaryMatches } from "./AssistantDictionaryMatches";
import { AssistantShortcutContext } from "@/components/navigation/AssistantShortcutContext";
import { AssistantDestinationCard } from "./AssistantDestinationCard";
import { CollectionFromSelection, type CreatedCollection } from "./CollectionFromSelection";
import reading from "@/components/practice/article/articleContent.module.css";
import s from "./personalCardAssistant.module.css";
export type { Suggestion } from "@/lib/platform/personalCardAssistantContract";
type GlobalChat = {
  active: boolean;
  destinationLabel: string;
  trainingFacts?: React.RefObject<import("@/lib/platform/personalCardAssistantContract").TrainingScreenFacts | null>;
  translationLanguage: string | null;
  context: import("./GlobalAssistantContext").GlobalAssistantContext | null;
  onOpenFeedback?: (text: string) => void;
  onEditTraining?: (trainingId: string) => void;
  onPrepareTraining?: (collection: CreatedCollection, language: string) => void;
  onEditorDrafts?: (drafts: import("@/lib/platform/personalCardAssistantContract").AssistantEditorDraft[], language: string, key: string, target?: import("@/lib/platform/personalCardAssistantContract").DraftImportCollection) => boolean | void;
  onEditorDraft?: (draft: import("@/lib/platform/personalCardAssistantContract").AssistantEditorDraft, language: string, key:string) => void;
  onOpenDictionary?: (match: import("@/lib/platform/personalCardAssistantContract").AssistantDictionaryMatch) => void;
  onOpenCollection: (collection: CreatedCollection, language: string) => void;
  onSelect: (hit: SourceHit) => void;
  onNote?: (entryId: string, text: string, key: string, automatic?: boolean) => void;
  noteEditor?: (key: string) => React.ReactNode;
  noteOpen?: boolean;
  savedNoteTurns?: ReadonlySet<string>;
};
type Props = {
  globalChat?: GlobalChat;
  discovery?: {chat:SearchChat;storageKey:string; startSearch:boolean; category:string; scope:string; onClear:()=>void; onSelect:(hit:SourceHit)=>void; onDraft:(snapshot:AssistantSnapshot)=>void};
  word: string;
  definition: string;
  languageCode: string;
  interfaceLanguage: OnboardingLanguage;
  senseKey: string;
  ordinal: number;
  userId?: string;
  article?: AssistantArticle;
  session?: AssistantSession;
  questionDrafts?: QuestionDrafts;
  onClose: () => void;
  allowances?: AssistantAllowances | null;
  onAllowancesChanged?: () => void;
  onPremiumRequired?: (opener?: HTMLElement, feature?: AssistantAllowanceKind) => void;
  requestReply?: (request: RequestInit) => Promise<Response>;
  onApply: (suggestions: Suggestion[], senseKey: string) => void;
};
type Exchange = {
  question: string;
  pastedPassage?: boolean;
  entryId?: string | null;
  exclusionTarget?: string;
  draftTarget?:string;
  contextLabel?: string;
  contextKey?: string;
  intent?: string;
  reply?: AssistantReply;
  error?: boolean;
  failure?: AssistantFailureReason;
  attempt?: AssistantAttempt;
  durationMs?: number;
  alreadyProcessed?: boolean;
  retryOperationId?: string;
  applied?: number[];
  feedbackVote?: AssistantFeedbackVote;
  selectionLanguage?: string;
  selectedCollectionId?: string;
  selectedPassageWords?: string[];
  importCollectionName?: string;
  importOpened?: boolean;
  trainingSource?: {collection:CreatedCollection; language:string};
  collectionSource?: string;
  additionSubmitted?: CollectionAdditionSubmission;
  additionReceipt?: CollectionAdditionReceipt;
  createdCollection?: CreatedCollection | string;
  exampleCopy?: "copied" | "failed";
};
function selectedCollection(turn?: Exchange): CreatedCollection | undefined {
  const matches = turn?.reply?.collections;
  if (turn?.additionReceipt) return turn.reply?.collectionAddition?.collections.find(item => item.id === turn.additionReceipt?.collectionId);
  if (matches) return matches.length === 1 ? matches[0] : matches.find(row => row.id === turn?.selectedCollectionId);
  return typeof turn?.createdCollection === "object" ? turn.createdCollection : undefined;
}

function reportBrowserFailure(headers: Headers, turn: Pick<Exchange, "attempt" | "failure" | "durationMs">) {
  if (!turn.attempt || turn.durationMs === undefined ||
    (turn.failure !== "client_request_failed" && turn.failure !== "client_invalid_response" && turn.failure !== "http_error")) return;
  void fetch("/api/library/card-assistant/diagnostics", {
    method: "POST", headers, keepalive: true,
    body: JSON.stringify({ ...turn.attempt, reason: turn.failure, durationMs: turn.durationMs }),
  }).catch(() => {});
}
export type AssistantSnapshot = {turns:Exchange[];draft:string;intent?:string;searchTurnCount?:number};
export type AssistantSession = Map<string,AssistantSnapshot>;
export type QuestionDrafts = Map<string, Pick<AssistantSnapshot, "draft" | "intent">>;
function AssistantMessage({ message, terms, className }: { message: string; terms: string[]; className?: string }) {
  const keyTerms = [...new Set(terms)]
    .filter(Boolean)
    .sort((left, right) => right.length - left.length)
    .map(term => term.replace(/[.*+?^$(){}|[\]\\]/g, "\\$&"));
  const emphasis = "\\*\\*[^*\\r\\n]+\\*\\*";
  const lexical = keyTerms.length
    ? "|(?<![\\p{L}\\p{N}])(?:" + keyTerms.join("|") + ")(?![\\p{L}\\p{N}])"
    : "";
  const spans = message.split(new RegExp("(" + emphasis + lexical + ")", "giu"));
  return <p className={className}>{spans.map((text, index) => index % 2
    ? <strong className={s.keyword} key={index}>{text.startsWith("**") ? text.slice(2, -2) : text}</strong>
    : text)}</p>;
}
export function PersonalCardAssistant(props: Props) {
  return <Conversation key={props.senseKey} {...props} />;
}
function Conversation({
  word,
  definition,
  languageCode,
  interfaceLanguage,
  senseKey,
  ordinal,
  userId,
  article,
  session,
  questionDrafts,
  onClose,
  onApply,
  discovery,
  globalChat,
  allowances,
  onAllowancesChanged,
  onPremiumRequired,
  requestReply,
}: Props) {
  // The global conversation stays mounted while a shortcut owns the panel.
  useBackLayer(globalChat?.active !== false, onClose, -1);
  const shortcutWindow = React.useContext(AssistantShortcutContext);
  const t = assistantLabels(interfaceLanguage);
  const recovery = searchRecoveryCopy(interfaceLanguage);
  const context = article ?? {
    partOfSpeech: null,
    senses: [{ definition, fields: [] }],
  };
  const screen = globalChat?.context;
  const draftTarget = screen?.draftSense && JSON.stringify([screen.draftSense.key,word,definition]);
  const exclusionTarget = screen?.entryId && screen.cardTypeId && screen.onOpenExclusion
    ? JSON.stringify([globalChat?.destinationLabel, screen.entryId, screen.cardTypeId, screen.presentationIdentity])
    : undefined;
  const visibleTarget = screen?.cardSide === "front" ? [screen.exercise?.prompt]
    : screen?.cardSide === "back" && screen.exercise ? [screen.exercise.prompt, screen.exercise.answer]
    : screen?.entryId || screen?.draftSense
    ? [screen.word, screen.ordinal && `${t.sense} ${screen.ordinal}`, screen.definition]
    : [screen?.query, screen?.scope];
  const contextLabel = visibleTarget.filter(Boolean).join(" · ") || globalChat?.destinationLabel;
  const contextKey = globalChat ? JSON.stringify([globalChat.destinationLabel, globalChat.translationLanguage, screen ?? null]) : undefined;
  const openSource = globalChat?.onSelect ?? discovery?.onSelect;
  const isGlobal = Boolean(globalChat);
  const restored = discovery?.chat ?? session?.get(senseKey);
  const question = questionDrafts?.get(senseKey) ?? restored;
  const free = allowances?.premium === false ? allowances : null;
  const discoveryPrompt = discovery?.startSearch && word ? recovery.prompt + " «" + word + "»" : null;
  const [turns, setTurns] = useState<Exchange[]>(restored?.turns ?? []),
    [draft, setDraft] = useState(question?.draft || (free ? discoveryPrompt ?? "" : "")),
    [draftIntent, setDraftIntent] = useState(question?.intent),
    [pending, setPending] = useState(false);
  const [anchor, setAnchor] = useState<HTMLButtonElement | null>(null);
  const [searchTurnCount] = useState(restored?.searchTurnCount ?? 0);
  const allowanceNoticeKey = "2000nl.assistant-allowance-dismissed.v1." + (userId ?? "preview");
  const [allowanceNoticeDismissed, setAllowanceNoticeDismissed] = useState(() => {
    try { return localStorage.getItem(allowanceNoticeKey) === "yes"; } catch { return false; }
  });
  const catalog = getInterfaceCatalog(interfaceLanguage);
  const speech = catalog.features.dictation;
  const payment = catalog.ui.settings.premiumOffer;
  const readNumber = new Intl.NumberFormat(interfaceLanguage);
  const openPremium = (feature: AssistantAllowanceKind = "ai_reply") =>
    onPremiumRequired?.(document.activeElement instanceof HTMLElement ? document.activeElement : undefined, feature);
  const subtitleDraft = isGlobal && looksLikeSubtitles(draft);
  const questionLimit = subtitleDraft ? assistantSubtitleQuestionLimit : globalChat ? assistantGlobalQuestionLimit : 1500;
  const [subtitlePasteError, setSubtitlePasteError] = useState(false);
  const mic = useAzureDictation((text) => {
    setDraftIntent(undefined);
    setDraft(current => (current + (!current || /\s$/.test(current) ? "" : " ") + text).slice(0, questionLimit));
    onAllowancesChanged?.();
  }, () => {
    onAllowancesChanged?.();
    openPremium("dictation");
  });
  const cancelDictation = mic.cancel;
  useEffect(() => {
    if (globalChat?.active === false) cancelDictation();
  }, [globalChat?.active, cancelDictation]);
  const [edges, setEdges] = useState({ top: false, bottom: false });
  const history = useRef<HTMLDivElement>(null),
    list = useRef<HTMLDivElement>(null),
    composer = useRef<HTMLTextAreaElement>(null);
  const request = useRef<AbortController | null>(null),
    follow = useRef(true);
  const questionAnchor = useRef<HTMLDivElement>(null);
  const scrollToQuestion = useRef(false);
  const searchStorageKey = discovery?.storageKey;
  const searchChat = discovery?.chat;
  useEffect(() => {
    const completed = turns.filter((turn) => turn.reply || turn.error);
    // Closing the panel cancels the request. Keep its unanswered question in the composer.
    const snapshot = {
      turns: completed,
      searchTurnCount,
      intent: draft ? draftIntent : completed.length < turns.length ? turns.at(-1)?.intent : undefined,
      draft:
        draft ||
        (completed.length < turns.length
          ? turns[turns.length - 1].question
          : ""),
    };
    session?.set(senseKey,snapshot);
    questionDrafts?.set(senseKey, {draft: snapshot.draft, intent: snapshot.intent});
    if (searchStorageKey && searchChat) saveSearchChat(searchStorageKey,searchChat,snapshot);
  }, [session, questionDrafts, senseKey, turns, draft, draftIntent, searchTurnCount, searchStorageKey, searchChat]);
  const updateEdges = () => {
    const h = history.current;
    if (h)
      setEdges({
        top: h.scrollTop > 4,
        bottom: h.scrollHeight - h.clientHeight - h.scrollTop > 4,
      });
  };
  useEffect(() => {
    const observer = new ResizeObserver(updateEdges);
    if (history.current) observer.observe(history.current);
    if (list.current) observer.observe(list.current);
    return () => {
      observer.disconnect();
      request.current?.abort();
    };
  }, []);
  useEffect(() => {
    const h = history.current;
    if (h && scrollToQuestion.current && questionAnchor.current) {
      scrollToQuestion.current = false;
      const top = h.scrollTop + questionAnchor.current.getBoundingClientRect().top - h.getBoundingClientRect().top;
      h.scrollTo?.({ top, behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth" });
    } else if (h && !isGlobal && follow.current) {
      h.scrollTop = h.scrollHeight;
    }
    updateEdges();
  }, [turns, pending, isGlobal]);
  useEffect(() => {
    const input = composer.current;
    if (input) {
      input.style.height = "auto";
      input.style.height = input.scrollHeight + "px";
    }
  }, [draft]);
  const pastedText = useRef("");
  const activeGlobalChat = useRef(globalChat);
  activeGlobalChat.current = globalChat;
  // A return to the same card or a reopened panel begins a new navigation lifetime.
  const draftNavigation = useRef<object | null>(null);
  const draftDestination = JSON.stringify([
    globalChat?.destinationLabel, languageCode, screen?.entryId, screen?.ordinal, screen?.cardTypeId,
    screen?.presentationIdentity ?? screen?.exercise, screen?.draftSense?.key,
  ]);
  const chatActive = globalChat?.active;
  useLayoutEffect(() => {
    if (!chatActive) return;
    draftNavigation.current = {};
    return () => { draftNavigation.current = null; };
  }, [chatActive, draftDestination]);

  const ask = async (value: string, intent?: string, retry = false) => {
    const question = value.trim();
    if (!question || screen?.pendingMeaning || request.current || mic.status !== "idle") return;
    if (free?.aiRepliesRemaining === 0) {
      openPremium();
      return;
    }
    // A newer search (including an empty result) supersedes an earlier selection.
    const lastList = turns.findLast(turn => turn.reply?.mode === "progress" || turn.reply?.mode === "collectionSearch" || turn.reply?.searched || turn.reply?.sources?.length || turn.additionReceipt);
    const selection = lastList?.reply?.mode === "progress" ? lastList : undefined;
    const collectionTurn = turns.findLast(turn => turn.reply?.mode === "collectionSearch" ||
      turn.additionReceipt || typeof turn.createdCollection === "object");
    const previousCollection = selectedCollection(collectionTurn);
    const collection = !collectionTurn?.selectionLanguage || collectionTurn.selectionLanguage === languageCode
      ? previousCollection : undefined;
    const trainingCollection = selectedCollection(lastList);
    const trainingSource = globalChat?.onPrepareTraining && trainingCollection &&
      (!lastList?.selectionLanguage || lastList.selectionLanguage === languageCode)
      ? { collection: trainingCollection, language: languageCode } : undefined;
    const previous = retry ? turns.at(-1) : undefined;
    const operation = previous?.retryOperationId ?? crypto.randomUUID();
    const attemptId = crypto.randomUUID();
    const attempt = { attemptId, traceId: previous?.attempt?.traceId ?? attemptId };
    const started = performance.now();
    let failure: AssistantFailureReason = "client_request_failed";
    let requestHeaders: Headers | undefined;
    let responseUncertain = false;
    const draftOrigin = draftNavigation.current;
    const controller = new AbortController();
    request.current = controller;
    follow.current = true;
    scrollToQuestion.current = Boolean(globalChat);
    const conversation: AssistantTurn[] = turns.flatMap(
      (turn): AssistantTurn[] =>
        turn.reply
          ? [
              { role: "user", text: turn.question },
              {
                role: "assistant",
                text: [
                  turn.reply.message,
                  ...(turn.reply.passageDrafts?.map(candidate => candidate.word + " — " + candidate.definition) ?? []),
                  ...(turn.reply.collectionAddition?.rows.slice(0,100).map(row =>
                    [row.term, ...row.candidates.map(candidate => candidate.definition)].join(" — ")) ?? []),
                  ...turn.reply.suggestions.map((p) => p.text),
                ].join("\n").slice(0,1500),
              },
            ]
          : [],
    );
    const pastedPassage = retry ? previous?.pastedPassage : isGlobal && pastedText.current === question;
    pastedText.current = "";
    setTurns((old) => [...old, { question, pastedPassage, intent, attempt, entryId: screen?.entryId, exclusionTarget, draftTarget, contextLabel, contextKey }]);
    setAnchor(null);
    if (!retry) {
      setDraft("");
      setDraftIntent(undefined);
    }
    setPending(true);
    try {
      const headers = new Headers(requestReply ? undefined : await authenticatedJsonHeaders(userId));
      headers.set(allowanceOperationHeader, operation);
      headers.set(assistantAttemptHeader, attempt.attemptId);
      headers.set(assistantTraceHeader, attempt.traceId);
      requestHeaders = headers;
      // A disconnected browser can deliver the original diagnostic when Retry reconnects.
      if (previous && !requestReply) reportBrowserFailure(headers, previous);
      const init = {
        method: "POST",
        headers,
        signal: controller.signal,
        body: JSON.stringify({
          word:(discovery || globalChat) && !word ? question.slice(0,300) : word,
          definition,
          article:screen?.draftSense ? {partOfSpeech:null,senses:[{definition,
            fields:screen.draftSense.examples.map(text => ({kind:"example",text}))}]} : context,
          selectedOrdinal: ordinal,
          question,
          pastedPassage: pastedPassage || undefined,
          languageCode,
          interfaceLanguage,
          intent: intent ?? (globalChat ? "global-request" : discovery ? "find-meaning" : undefined),
          ...(globalChat ? {
            surface: "global",
            editingDraft: Boolean(screen?.draftSense),
            collectionChoicePending: collectionTurn?.reply?.mode === "collectionSearch" && !collection && Boolean(collectionTurn.reply.collections?.length),
            canPrepareTraining: Boolean(globalChat.onPrepareTraining),
            savedCollectionName: trainingSource?.collection.name,
            collectionAdditionTargetName: collection?.name,
            savedCollectionId: collection?.id,
            progressSelectionSize: selection?.reply?.sources?.length ?? null,
            trainingScreen: globalChat.trainingFacts?.current ?? undefined,
            screenLabel: globalChat.destinationLabel,
            screenContext: screen?.entryId ? {
              entryId: screen.entryId, translation: screen.translation, translationLanguage: globalChat.translationLanguage,
              ordinal: screen.ordinal, examples: screen.examples?.slice(0, 12).map(text => text.slice(0, 1500)),
              editable: screen.editable, cardSide: screen.cardSide, cardTypeId: screen.cardTypeId,
              canOpenExclusion: Boolean(exclusionTarget),
              exercise: screen.exercise && {
                prompt: screen.exercise.prompt.slice(0, 1500),
                answer: screen.exercise.answer?.slice(0, 1500),
              },
            } : undefined,
            libraryScope: screen?.libraryScope,
          } : {}),
          searchCategory:screen?.searchCategory ?? discovery?.category,
          searchScope:screen?.scope ?? discovery?.scope,
          history: conversation
            .slice(-8)
            .map((t) => ({ ...t, text: t.text.slice(0, 1500) })),
        }),
      } satisfies RequestInit;
      responseUncertain = true;
      const response = requestReply ? await requestReply(init) : await fetch("/api/library/card-assistant", init);
      if (!response.ok) {
        const error = await response.json().catch(() => null);
        failure = readAssistantFailure(error?.error) ?? "http_error";
        if (failure === "assistant_operation_already_used") {
          setTurns(old => old.map((turn, i) => i === old.length - 1
            ? { ...turn, error: true, failure, alreadyProcessed: true } : turn));
          onAllowancesChanged?.();
          return;
        }
        responseUncertain = error?.error === "assistant_operation_unconfirmed";
        if (error?.error === "assistant_allowance_exhausted") {
          setTurns(old => old.slice(0, -1));
          setDraft(question);
          setDraftIntent(intent);
          onAllowancesChanged?.();
          openPremium();
          return;
        }
        throw new Error("request_failed");
      }
      failure = "client_invalid_response";
      const reply: AssistantReply = await response.json();
      if (!reply || typeof reply.message !== "string" || !Array.isArray(reply.suggestions)) {
        throw new Error("invalid_assistant_response");
      }
      responseUncertain = false;
      if (reply.editorDraft && globalChat) {
        const previousAddition = turns.findLast(turn => turn.reply?.collectionAddition);
        const preview = previousAddition?.reply?.collectionAddition;
        const lemma = reply.editorDraft.word.trim().toLocaleLowerCase();
        if (preview && previousAddition?.selectionLanguage === languageCode && !previousAddition.additionSubmitted &&
          preview.rows.some(row => row.term.trim().toLocaleLowerCase() === lemma)) {
          const owned = preview.collections.filter(item => item.ownership === "owned");
          const selected = previousAddition.selectedCollectionId ?? preview.selectedCollectionId;
          const target = owned.find(item => item.id === selected);
          if (owned.length) reply.editorDraft.collectionTarget = {collections:target ? [target] : owned, selectedCollectionId:target?.id};
        }
      }
      if (screen?.entryId && typeof reply.noteDraft === "string" && reply.noteDraft.trim()) {
        globalChat?.onNote?.(screen.entryId, reply.noteDraft, attemptId, true);
      }
      onAllowancesChanged?.();
      setTurns((old) =>
        old.map((turn, i) =>
          i === old.length - 1 ? { ...turn, reply, trainingSource:reply.mode === "training" ? trainingSource : undefined, selectionLanguage: reply.passageDrafts || reply.editorDraft || reply.mode === "progress" || reply.mode === "collectionSearch" || reply.mode === "collectionAddition" ? languageCode : undefined, collectionSource: reply.mode === "collection" && !reply.outOfScope ? selection?.attempt?.attemptId : undefined } : turn,
        ),
      );
      const currentChat = activeGlobalChat.current;
      if (reply.appAction === "open_feedback" && currentChat?.active && !controller.signal.aborted &&
          currentChat.destinationLabel === globalChat?.destinationLabel && currentChat.context?.entryId === screen?.entryId) {
        currentChat.onOpenFeedback?.(reply.feedbackDraft ?? "");
      }
      if (reply.editorDraft && draftOrigin && draftNavigation.current === draftOrigin && !controller.signal.aborted) {
        currentChat?.onEditorDraft?.(reply.editorDraft, languageCode, attemptId);
      }
    } catch {
      if (!controller.signal.aborted) {
        const durationMs = Math.round(performance.now() - started);
        if (requestHeaders && !requestReply) reportBrowserFailure(requestHeaders, { attempt, failure, durationMs });
        setTurns((old) =>
          old.map((turn, i) =>
            i === old.length - 1 ? { ...turn, error: true, failure, durationMs, retryOperationId: responseUncertain ? operation : undefined } : turn,
          ),
        );
      }
    } finally {
      request.current = null;
      if (!controller.signal.aborted) setPending(false);
    }
  };
  const initialSearch = useRef(free ? null : discoveryPrompt);
  const sendInitial = useRef(ask);
  sendInitial.current = ask;
  useEffect(() => {
    if (!initialSearch.current) return;
    const timer = window.setTimeout(() => { void sendInitial.current(initialSearch.current!); },0);
    return () => window.clearTimeout(timer);
  }, []);
  const currentExamples = context.senses[ordinal - 1]?.fields.filter(field => field.kind === "example") ?? [];
  function canApply(turn: Exchange, proposal: Suggestion, index: number) {
    const nounClassification = turn.reply?.suggestions.some((item, position) =>
      item.kind === "partOfSpeech" && partId(item.text) === "noun" && !turn.applied?.includes(position)
    );
    return !turn.applied?.includes(index) &&
      (proposal.kind !== "nounArticle" || (languageCode === "nl" &&
        (partId(context.partOfSpeech ?? "") === "noun" || nounClassification))) &&
      (proposal.kind !== "headword" || !word.trim()) &&
      (!proposal.replaces || currentExamples[proposal.replaces.ordinal - 1]?.text === proposal.replaces.text);
  }
  function apply(turnIndex: number, indexes: number[]) {
    const turn = turns[turnIndex];
    const proposals = turn.reply?.suggestions ?? [];
    const classification = proposals.findIndex(proposal => proposal.kind === "partOfSpeech");
    const selected = new Set(indexes);
    if (classification >= 0 && !turn.applied?.includes(classification) &&
      (indexes.some(index => proposals[index].kind === "headword") ||
        (partId(context.partOfSpeech ?? "") !== "noun"
          && partId(proposals[classification].text) === "noun"
          && indexes.some(index => proposals[index].kind === "nounArticle"))))
      selected.add(classification);
    const articleIndex = proposals.findIndex(proposal => proposal.kind === "nounArticle");
    if (articleIndex >= 0 && !turn.applied?.includes(articleIndex)
      && (indexes.some(index => proposals[index].kind === "headword")
        || (selected.has(classification) && partId(proposals[classification].text) === "noun")
        || (!context.nounArticle && partId(context.partOfSpeech ?? "") === "noun"))) {
      selected.add(articleIndex);
    }
    onApply(Array.from(selected, index => proposals[index]), senseKey);
    setTurns(old => old.map((item, index) => index === turnIndex
      ? { ...item, applied: [...(item.applied ?? []), ...selected] }
      : item));
  }
  function quote(text: string) {
    const cited = text.slice(0, 1500).split(/\r?\n/).map(line => "> " + line).join("\n");
    setDraft(current => (cited.slice(0, Math.max(0, 1498 - current.length)) + "\n\n" + current).slice(0, 1500));
    setDraftIntent(undefined);
    composer.current?.focus();
    window.requestAnimationFrame(() => {
      const input = composer.current;
      input?.setSelectionRange(input.value.length, input.value.length);
    });
  }
  function scroll(direction: number) {
    const h = history.current;
    h?.scrollBy({
      top: direction * h.clientHeight * 0.8,
      behavior: matchMedia("(prefers-reduced-motion: reduce)").matches
        ? "instant"
        : "smooth",
    });
  }
  const showStarter = !globalChat && !discovery && turns.length === 0 && !!word.trim();
  const promptTemplates = {
    check: t.check, fill: t.fill, example: t.addExample, synonym: t.suggestSynonym,
    reference: t.suggestReference, expression: t.suggestExpression, note: t.suggestNote,
    partOfSpeech: t.choosePartOfSpeech, compare: t.compare, search: t.search, similar: t.similar,
  };
  const latest = turns.at(-1);
  const latestReply = latest?.reply;
  const hasProposal = (kind: Suggestion["kind"]) => latestReply?.suggestions.some(
    (proposal, index) => proposal.kind === kind && latest && canApply(latest, proposal, index),
  );
  const composerPrompts: { label: string; intent: string }[] = [];
  if (showStarter) composerPrompts.push({ label: t.fill, intent: "fill" });
  if (latestReply?.mode === "provider" && !latestReply.outOfScope && !latestReply.needsClarification) {
    if (discovery && !latestReply.cardDraft && latest?.intent !== "draft-from-search") {
      composerPrompts.push({ label: t.draftFromSearch, intent: "draft-from-search" });
    } else if (!discovery && !definition.trim() && !latestReply.suggestions.length && latest?.intent !== "draft-in-editor") {
      composerPrompts.push({ label: t.draftFromSearch, intent: "draft-in-editor" });
    }
  }
  if (!discovery && word.trim() && definition.trim() && (!latest || latestReply?.mode === "provider")
    && !latestReply?.outOfScope && !latestReply?.needsClarification) {
    if (!currentExamples.some(example => example.text.trim()) && !hasProposal("example") && latest?.intent !== "example") {
      composerPrompts.push({ label: t.addExample, intent: "example" });
    }
    if (!context.partOfSpeech && context.kind !== "expression" && !hasProposal("partOfSpeech") && latest?.intent !== "partOfSpeech") {
      composerPrompts.push({ label: t.choosePartOfSpeech, intent: "partOfSpeech" });
    }
  }

  const renderedTurns = turns.map((turn, i) => {
    const proposals = discovery || globalChat ? [] : turn.reply?.suggestions ?? [];
    const applicable = proposals.flatMap((proposal, index) => canApply(turn, proposal, index) ? [index] : []);
    const targets = applicable.map(index => {
      const proposal = proposals[index];
      if (proposal.replaces) return "example:" + proposal.replaces.ordinal;
      return ["headword", "definition", "partOfSpeech", "nounArticle"].includes(proposal.kind) ? proposal.kind : index;
    });
    const draftWord = turn.reply?.suggestions.find(proposal => proposal.kind === "headword")?.text;
    const nounArticle = turn.reply?.suggestions.find(proposal => proposal.kind === "nounArticle")?.text;
    const displayedHeadword = nounArticle && draftWord ? nounArticle + " " + draftWord : draftWord;
    const replySources = turn.reply?.sources ?? [];
    const visibleSources = turn.reply?.mode !== "progress" && globalChat && turn.entryId && replySources.every(source => source.entryId === turn.entryId)
      ? [] : replySources;
    const terms = [discovery ? "" : word, draftWord ?? "", ...(turn.reply?.sources ?? []).map(source => source.word)];
    const sentence = globalChat && turn.reply?.exampleDraft;
    const message = turn.reply?.message ?? "";
    const sentenceAt = sentence ? message.indexOf(sentence) : -1;
    const introduction = sentenceAt < 0 ? message : message.slice(0,sentenceAt).replace(/[“«"*_]+$/u,"").trim();
    const explanation = sentence && sentenceAt >= 0
      ? message.slice(sentenceAt + sentence.length).replace(/^[”»"*_]+/u,"").trim().replace(/^—\s+/u,"") : "";
    const last = i === turns.length - 1;
    const turnKey = turn.attempt?.attemptId ?? String(i);
    const noteSaved = globalChat?.savedNoteTurns?.has(turnKey);
    const collectionSource = turn.collectionSource && turns.find(item => item.attempt?.attemptId === turn.collectionSource);
    const trainingSource = turn.trainingSource;
    const found = turn.reply?.mode === "collectionSearch" ? selectedCollection(turn) : undefined;
    const resultLanguage = turn.selectionLanguage ?? languageCode;
    const passageDrafts = turn.reply?.passageDrafts;
    const source = turn.reply?.importSource;
    const sourceLabel = source?.kind === "subtitles" ? catalog.features.personalAssistant.subtitleTitle :
      source?.kind === "web" ? catalog.features.collectionDetails.article : catalog.features.collectionDetails.text;
    const firstLine = (passageDrafts?.[0]?.example ?? "").split(/\s+/u).slice(0,8).join(" ");
    const collectionName = turn.importCollectionName ??
      (source?.title || [sourceLabel,firstLine].filter(Boolean).join(" · ")).slice(0,120).trim();
    const selectedDrafts = passageDrafts?.filter(candidate => turn.selectedPassageWords?.includes(candidate.word));
    const prepareTraining = globalChat?.onPrepareTraining;
    const showCollection = collectionSource && !turns.slice(i + 1).some(item => item.collectionSource === turn.collectionSource);
    const hiddenAnswer = screen?.cardSide === "front" && turn.entryId === screen.entryId;
    const showContext = !globalChat || (!hiddenAnswer && turn.contextLabel !== contextLabel && turn.contextLabel !== turns[i - 1]?.contextLabel);
    return <div key={i} ref={globalChat && last ? questionAnchor : undefined}
      className={globalChat && last ? s.latestTurn : undefined}>
      {(!turn.attempt || turn.attempt.traceId !== turns[i - 1]?.attempt?.traceId) &&
        <div>{showContext && turn.contextLabel && <small>{turn.contextLabel}</small>}{isGlobal && turn.question.length > 700 && looksLikeSubtitles(turn.question) ?
          <details className={s.subtitleMessage}><summary>{catalog.features.personalAssistant.subtitleTitle}</summary>
            <p className={s.bubble}>{turn.question}</p></details> : <p className={s.bubble}>{turn.question}</p>}</div>}
      {globalChat && last && pending && !turn.reply && !turn.error &&
        <ReadPlaceholder label={t.waiting}/>}
      {turn.reply && (
        <>
          {(turn.reply.mode === "preview" || turn.reply.mode === "dictionary") && (
            <small>
              {turn.reply.mode === "preview"
                ? t.demo
                : turn.reply.mode === "dictionary"
                  ? t.dictionary
                  : null}
            </small>
          )}
          {introduction && !turn.reply.collectionAddition && (!showCollection || !collectionSource.createdCollection) && (turn.reply.mode !== "note" || !globalChat?.onNote || turn.entryId !== screen?.entryId) &&
            <AssistantMessage message={introduction} terms={terms} className={globalChat && last ? s.newAnswer : undefined} />}
          {globalChat?.onEditorDrafts && passageDrafts && passageDrafts.length > 0 && (
            <fieldset className={s.passageSelection} aria-label={catalog.features.personalAssistant.passageChoose}>
              {passageDrafts.map(candidate => (
                <label key={candidate.word} className={s.passageOption}>
                  <input type="checkbox" aria-label={candidate.word} checked={turn.selectedPassageWords?.includes(candidate.word) ?? false}
                    onChange={event => {
                      const checked = event.currentTarget.checked;
                      setTurns(previous => previous.map(item => {
                        if (item.attempt?.attemptId !== turnKey) return item;
                        const words = item.selectedPassageWords ?? [];
                        return {...item, selectedPassageWords: checked ? [...words, candidate.word] : words.filter(word => word !== candidate.word)};
                      }));
                    }} />
                  <span lang={resultLanguage}><strong>{candidate.word}</strong><small>{candidate.definition}</small></span>
                </label>
              ))}
              {source && <div className={s.importCollection}>
                <label>{catalog.features.collectionDetails.collectionName}
                  <input value={collectionName} maxLength={120} readOnly={turn.importOpened} onChange={event => {
                    const value = event.currentTarget.value;
                    setTurns(old => old.map(item => item.attempt?.attemptId === turnKey ? {...item,importCollectionName:value} : item));
                  }} />
                </label>
                <small>{catalog.features.libraryOrganization.labels} · {[
                  ...(source.kind === "subtitles" ? ["video","subtitles"] : [source.kind]),
                  ...(source.platform ? [source.platform] : []),
                ].join(" · ")}</small>
                <small>{catalog.features.personalAssistant.importCollectionHint}</small>
              </div>}
              <ActionButton variant="primary" disabled={!selectedDrafts?.length || (!!source && !collectionName.trim())} onClick={() => {
                if (!selectedDrafts?.length) return;
                const opened = globalChat.onEditorDrafts?.(selectedDrafts.map(candidate => ({
                  word: candidate.word, definition: candidate.definition, article: null, partOfSpeech: null,
                  kind: /\s/u.test(candidate.word) ? "expression" : "word",
                  fields: candidate.example ? [{kind: "example", text: candidate.example}] : [],
                })), resultLanguage, turnKey, source ? {name:collectionName.trim(), source:source.kind, platform:source.platform, materialTitle:source.title, url:source.url} : undefined);
                if (source && opened !== false) setTurns(old => old.map(item => item.attempt?.attemptId === turnKey ?
                  {...item,importCollectionName:collectionName.trim(),importOpened:true} : item));
              }}>{catalog.features.personalAssistant.passageOpen}</ActionButton>
            </fieldset>
          )}
          {globalChat?.onOpenDictionary && userId && !!turn.reply.dictionaries?.length &&
            <AssistantDictionaryMatches userId={userId} locale={interfaceLanguage} active={globalChat.active}
              matches={turn.reply.dictionaries} onOpen={globalChat.onOpenDictionary}/>}
          {globalChat && turn.reply.collections && turn.reply.collections.length > 0 &&
            <div className={s.collectionMatches}>{turn.reply.collections.map((match, index, matches) => {
              const labels = catalog.features.libraryOrganization;
              const count = formatUiCount(interfaceLanguage, match.itemCount, labels, "meaning");
              const origin = match.ownership === "received" ? labels.received : labels.private;
              const chosen = found?.id === match.id;
              return <React.Fragment key={match.id}>
                {matches.length > 1 && <AssistantDestinationCard pressed={chosen} icon={FolderCheck} title={match.name}
                  action={`${index + 1} · ${origin} · ${count}`}
                  onClick={() => setTurns(old => old.map((item, n) => n === i ? { ...item, selectedCollectionId: match.id } : item))} />}
                {chosen && <>
                  <AssistantDestinationCard icon={FolderCheck} title={match.name} action={catalog.senseCard.collections.open}
                    onClick={() => globalChat.onOpenCollection(match, resultLanguage)} />
                  {prepareTraining && <AssistantDestinationCard icon={Play} title={match.name} action={catalog.ui.trainingOverview.create}
                    onClick={() => prepareTraining(match, resultLanguage)} />}
                </>}
              </React.Fragment>;
            })}</div>}
          {globalChat?.onEditTraining && Boolean(turn.reply.trainings?.length) &&
            <div className={s.collectionMatches}>{turn.reply.trainings?.map((match, index, matches) => {
              const labels = catalog.ui.trainingOverview;
              const size = match.sessionSize ?? defaultSessionLength;
              const details = [labels.editTraining, languageAutonym(match.languageCode),
                size === "all-due-today" ? labels.allDue : formatUiMessage(labels.sessionLimit, { count: readNumber.format(size) })];
              if (matches.length > 1) details.unshift(readNumber.format(index + 1));
              return <AssistantDestinationCard key={match.id} icon={Pencil} title={match.name}
                action={details.join(" · ")} onClick={() => globalChat.onEditTraining?.(match.id)} />;
            })}</div>}
          {prepareTraining && trainingSource &&
            <AssistantDestinationCard icon={Play} title={trainingSource.collection.name}
              action={catalog.ui.trainingOverview.create}
              onClick={() => prepareTraining(trainingSource.collection, trainingSource.language)} />}
          {globalChat && userId && turn.attempt && turn.reply.collectionAddition &&
            <CollectionAddition userId={userId} locale={interfaceLanguage} language={resultLanguage}
              preview={{...turn.reply.collectionAddition, selectedCollectionId:turn.selectedCollectionId ?? turn.reply.collectionAddition.selectedCollectionId}}
              onTargetChange={selectedCollectionId => setTurns(old => old.map(item => item.attempt?.attemptId === turnKey ? {...item,selectedCollectionId} : item))}
              operationId={turn.attempt.attemptId}
              submitted={turn.additionSubmitted} receipt={turn.additionReceipt} onOpen={globalChat.onOpenCollection}
              onSubmit={additionSubmitted => setTurns(old => old.map(item => item.attempt?.attemptId === turnKey ? {...item, additionSubmitted} : item))}
              onSaved={additionReceipt => setTurns(old => old.map(item => item.attempt?.attemptId === turnKey ? {...item, additionReceipt} : item))} />}
          {globalChat && showCollection && collectionSource?.reply?.sources && userId &&
            <CollectionFromSelection onOpen={globalChat.onOpenCollection} userId={userId} locale={interfaceLanguage} language={collectionSource.selectionLanguage ?? languageCode}
              operationId={turn.collectionSource!} entries={collectionSource.reply.sources} saved={collectionSource.createdCollection}
              onSaved={createdCollection => setTurns(old => old.map(item => item.attempt?.attemptId === turn.collectionSource
                ? {...item, createdCollection} : item))} />}
          {turn.reply.appAction === "exclude_meaning" && exclusionTarget && turn.exclusionTarget === exclusionTarget &&
            <button type="button" className={s.inlineAction} onClick={() => {
              onClose();
              screen?.onOpenExclusion?.();
            }}>{catalog.features.personalAssistant.excludeMeaningAction}</button>}
          {turn.reply.appAction === "open_feedback" && globalChat?.onOpenFeedback &&
            <button type="button" className={s.inlineAction} onClick={() => globalChat.onOpenFeedback?.(turn.reply!.feedbackDraft ?? "")}>
              {catalog.features.personalAssistant.openFeedbackAction}
            </button>}
          {globalChat?.onEditorDraft && turn.reply.editorDraft && turn.attempt && <AssistantDestinationCard
            icon={FilePenLine} title={turn.reply.editorDraft.word} action={t.openCardDraft}
            onClick={() => globalChat.onEditorDraft?.(turn.reply!.editorDraft!,resultLanguage,turn.attempt!.attemptId)} />}
          {globalChat && turn.reply.exampleDraft && (
            <section className={s.exampleCard} aria-label={t.example}>
              <span className={s.exampleLabel}>{t.example}</span>
              <blockquote lang={resultLanguage}>{turn.reply.exampleDraft}</blockquote>
              {explanation && <AssistantMessage message={explanation} terms={terms}/>}
              {turn.entryId && turn.entryId === screen?.entryId && screen.editable === false && <small>{t.readOnlyExample}</small>}
              <div className={s.exampleActions}>
                {screen?.draftSense && turn.draftTarget === draftTarget &&
                  <button type="button" className={s.inlineAction}
                    disabled={screen.draftSense.examples.includes(turn.reply.exampleDraft)}
                    onClick={() => screen.draftSense?.addExample(turn.reply!.exampleDraft!)}>
                    {t.exampleToDraft}
                  </button>}
                {turn.entryId && turn.entryId === screen?.entryId && globalChat.onNote && !noteSaved && (
                  <button type="button" className={s.inlineAction} disabled={globalChat.noteOpen}
                    onClick={() => globalChat.onNote?.(turn.entryId!, turn.reply!.exampleDraft!, turnKey)}>
                    {t.exampleToNote}
                  </button>
                )}
                {turn.entryId && turn.entryId === screen?.entryId && screen.onCopyToDictionary && (
                  <button type="button" className={s.inlineAction} onClick={screen.onCopyToDictionary}>
                    {catalog.features.independentEntryCopy.action}
                  </button>
                )}
                <button type="button" className={s.inlineAction} onClick={async () => {
                  let exampleCopy: Exchange["exampleCopy"] = "copied";
                  try { await navigator.clipboard.writeText(turn.reply!.exampleDraft!); }
                  catch { exampleCopy = "failed"; }
                  setTurns(old => old.map(item => item === turn ? { ...item, exampleCopy } : item));
                }}>
                  {turn.exampleCopy === "copied" ? t.copied : `${t.example} · ${t.copy}`}
                </button>
              </div>
            </section>
          )}
          {globalChat && turn.entryId && turn.entryId === screen?.entryId && screen.editable === true &&
            screen.onEditPersonal && (turn.reply.offerNote || turn.reply.exampleDraft) && !turn.reply.outOfScope &&
            <AssistantDestinationCard icon={FilePenLine} title={screen.cardSide === "front" ? screen.exercise?.prompt || globalChat.destinationLabel : screen.word} action={catalog.features.personalCard.editCard}
              onClick={() => { screen.onEditPersonal?.(); onClose(); }} />}
          {turn.exampleCopy === "failed" && <p role="alert">{t.error}</p>}
          {globalChat?.onNote && turn.entryId && turn.entryId === screen?.entryId && !turn.reply.outOfScope &&
            (turn.reply.noteDraft || turn.reply.offerNote) && !turn.reply.exampleDraft && !noteSaved &&
            <button type="button" disabled={globalChat.noteOpen} className={s.inlineAction}
              onClick={() => globalChat.onNote?.(turn.entryId!, turn.reply!.noteDraft ?? turn.reply!.message, turnKey)}>
              {turn.reply.noteDraft ? catalog.features.personalNote.title : catalog.features.personalNote.addReply}
            </button>}
          {globalChat?.noteEditor?.(turnKey)}
          {visibleSources.length > 0 && (
            <div className={s.sources}>
              <small>{t.sources}</small>
              {visibleSources.map((hit) => (
                <div key={hit.entryId}>
                  {openSource ? <button type="button" className={s.sourceLink} onClick={()=>openSource(hit)}>{hit.word}</button> : <strong>{hit.word}</strong>} · {hit.dictionary}
                  <p lang={languageCode}>{hit.definition}</p>
                  {hit.example && <p lang={languageCode}><i>{hit.example}</i></p>}
                </div>
              ))}
            </div>
          )}
          {discovery && turn.reply.mode === "provider" && !turn.reply.outOfScope
            && !turn.reply.needsClarification && i === turns.length - 1 && (
            turn.reply.cardDraft && turn.reply.suggestions.length > 0 && <button type="button" className={s.draftLink}
                  onClick={() => discovery.onDraft({turns, draft: "", searchTurnCount: i})}>
                  <FilePenLine size={16} aria-hidden="true" />
                  <span className={s.draftDestination}>
                    {displayedHeadword && <strong lang={languageCode}>{displayedHeadword}</strong>}
                    <span>{t.openCardDraft}</span>
                  </span>
                  <ArrowRight size={16} aria-hidden="true" />
                </button>
          )}
          {proposals.map((proposal, j) => {
            if (proposal.kind === "nounArticle" && displayedHeadword) return null;
            const text = proposal.kind === "headword" && displayedHeadword ? displayedHeadword :
              proposal.kind === "partOfSpeech" && proposal.text === "expression"
                ? personalCardCopy(interfaceLanguage).expression
                : proposal.kind === "partOfSpeech"
                ? (getPartOfSpeechLabel(
                    interfaceLanguage,
                    proposal.text,
                  ) ?? proposal.text)
                : proposal.text;
            const Icon = proposal.kind === "example" ? List
              : proposal.kind === "reference" || proposal.kind === "synonym" ? Link2
              : proposal.kind === "note" || proposal.kind === "expression" ? Quote : null;
            return (
              <section className={s.proposal} key={j}>
                <div className={s.proposalBody}>
                  <h4 className={reading.fieldHeading}>
                    {Icon && <Icon size={12} aria-hidden="true" />}
                    {proposal.kind === "headword" ? catalog.features.personalCard.word
                      : proposal.kind === "nounArticle" ? catalog.features.personalCard.article
                      : t[proposal.kind]}
                  </h4>
                  <p className={`${s.proposalText} ${proposal.kind === "example" ? reading.literary : reading.definitionText}`}
                    lang={proposal.kind === "partOfSpeech" ? interfaceLanguage : languageCode}>
                    {text}
                  </p>
                </div>
                <div className={s.proposalActions}>
                  <button type="button" className={s.inlineAction}
                    disabled={!canApply(turn, proposal, j)} onClick={() => apply(i, [j])}>
                    {turn.applied?.includes(j) ? t.used : proposal.replaces ? t.replaceExample : t.use}
                  </button>
                  <button type="button" className={s.inlineAction}
                    disabled={mic.status !== "idle" || draft.length > 1495} onClick={() => quote(text)}>{t.quote}</button>
                </div>
              </section>
            );
          })}
          {applicable.length > 1 && new Set(targets).size === targets.length && (
            <ActionButton variant="primary" className={s.applyAll} onClick={() => apply(i, applicable)}>{t.applyAll}</ActionButton>
          )}
        </>
      )}
      {turn.reply?.feedback && (
        <AssistantReplyFeedback active={globalChat?.active} replyRef={turn.reply.feedback.ref}
          locale={interfaceLanguage} savedVote={turn.feedbackVote}
          getHistory={() => turns.flatMap<AssistantFeedbackExchange>(item => {
            const shared = { question: item.question, intent: item.intent, ...item.attempt };
            if (item.reply) return [{
              ...shared, answer: item.reply.message, suggestions: item.reply.suggestions,
              policyRevision: item.reply.policyRevision,
              sources: item.reply.sources?.slice(0, assistantFeedbackSourcesLimit).map(source => ({
                entryId: source.entryId, word: source.word, dictionary: source.dictionary,
                definition: source.definition.slice(0, assistantFeedbackSourceTextLimit),
                example: source.example?.slice(0, assistantFeedbackSourceTextLimit),
              })),
            }];
            if (item.error) return [{ ...shared, failure: item.failure ?? "unknown" }];
            return [];
          })}
          onAllowancesChanged={onAllowancesChanged}
          onDictationExhausted={() => openPremium("dictation")}
          onVoted={vote => {
            if (vote === "down") follow.current = false;
            setTurns(old => old.map((item, index) => index === i ? { ...item, feedbackVote: vote } : item));
          }} />
      )}
      {turn.error && (!turn.attempt || turn.attempt.traceId !== turns[i + 1]?.attempt?.traceId) && (
        <>
          <p role="alert">{turn.alreadyProcessed ? payment.operationAlreadyProcessed : t.error}</p>
          {i === turns.length - 1 && !turn.alreadyProcessed && (!globalChat || turn.contextKey === contextKey) && (
            <ActionButton
              disabled={pending || mic.status !== "idle"}
              onClick={() => void ask(turn.question, turn.intent, true)}
            >
              {catalog.common.retry}
            </ActionButton>
          )}
        </>
      )}
    </div>;
  });
  return (
    <aside
      className={s.panel}
      aria-label={t.title}
      onKeyDown={(e) => {
        if (e.key === "Escape" && !e.nativeEvent.isComposing && !anchor) {
          e.stopPropagation();
          onClose();
        }
      }}
    >
      <header className={s.header}>
        <h3>
          <Sparkles size={16} />
          {globalChat || discovery ? recovery.chat : t.title}
        </h3>
        <div className={s.headerActions}>
          {!globalChat && shortcutWindow?.owner && <button type="button" className={s.inlineAction}
            onClick={shortcutWindow.showGeneral}>{t.generalChat}</button>}
          {(globalChat || discovery) && (turns.length > 0 || draft) && (
            <button type="button" className={s.inlineAction} disabled={pending || globalChat?.noteOpen} onClick={() => {
              mic.cancel();
              setTurns([]);
              setDraft("");
              setDraftIntent(undefined);
              discovery?.onClear();
              composer.current?.focus();
            }}>{recovery.clearChat}</button>
          )}
          <IconAction data-card-header-close label={t.close} onClick={onClose}><X size={17} /></IconAction>
        </div>
      </header>
      <p className={s.context} role={globalChat ? "status" : undefined}>
        {screen?.pendingMeaning ? <ReadPlaceholder label={catalog.senseCard.details.loading} inline/> : globalChat ? contextLabel : discovery ? [word,discovery.scope].filter(Boolean).join(" · ") : <>{word || t.word} · {t.sense} {ordinal} · {definition || t.noDef}</>}
      </p>
      {!globalChat && !discovery && <details className={s.articleContext}>
        <summary>
          {t.context} · {context.senses.length}
        </summary>
        {context.partOfSpeech && (
          <small>
            {getPartOfSpeechLabel(interfaceLanguage, context.partOfSpeech)}
          </small>
        )}
        <ol>
          {context.senses.map((sense, index) => (
            <li
              key={index}
              aria-current={index + 1 === ordinal ? "true" : undefined}
            >
              {index + 1 === ordinal && <small>{t.selected} · </small>}
              {sense.definition || t.noDef}
              {sense.fields.length > 0 && (
                <ul>
                  {sense.fields.map((f, j) => (
                    <li key={j}>
                      <small>{t[f.kind]}</small> {f.text}
                      {f.children?.map((c, k) => (
                        <div key={k}>
                          <small>{t[c.kind]}</small> {c.text}
                        </div>
                      ))}
                    </li>
                  ))}
                </ul>
              )}
            </li>
          ))}
        </ol>
      </details>}
      <div className={s.viewport}>
        {edges.top && (
          <button
            type="button"
            className={s.up}
            aria-label={t.earlier}
            onClick={() => scroll(-1)}
          >
            <ChevronUp size={15} />
          </button>
        )}
        <div
          ref={history}
          className={globalChat ? `${s.history} ${s.globalHistory}` : s.history}
          role="log"
          aria-label={t.title}
          tabIndex={0}
          onScroll={() => {
            updateEdges();
            const h = history.current;
            if (h)
              follow.current =
                h.scrollHeight - h.clientHeight - h.scrollTop < 12;
          }}
        >
          <div ref={list}>
            {searchTurnCount > 0 && (
              <details className={s.searchHistory}>
                <summary>{t.searchHistory}</summary>
                {renderedTurns.slice(0, searchTurnCount)}
              </details>
            )}
            {renderedTurns.slice(searchTurnCount)}
            {!globalChat && pending && <ReadPlaceholder label={t.waiting}/>}
          </div>
        </div>
        {edges.bottom && (
          <button
            type="button"
            className={s.down}
            aria-label={t.later}
            onClick={() => scroll(1)}
          >
            <ChevronDown size={15} />
          </button>
        )}
      </div>
      {free && !allowanceNoticeDismissed && <AllowanceNotice dismissLabel={catalog.senseCard.dismiss} onDismiss={() => {
        setAllowanceNoticeDismissed(true);
        try { localStorage.setItem(allowanceNoticeKey, "yes"); } catch { /* Valid for this panel if storage is unavailable. */ }
        composer.current?.focus({ preventScroll: true });
      }}>
        {turns.length === 0 && free.aiRepliesRemaining > 0 && <strong className={s.allowanceTitle}>{payment.assistantTrialNote}</strong>}
        <span>{formatUiMessage(payment.assistantAllowanceNote, {
          replies: readNumber.format(free.aiRepliesRemaining), dictations: readNumber.format(free.dictationsRemaining),
        })}</span>
      </AllowanceNotice>}
      <form
        className={s.composer}
        onSubmit={(e) => {
          e.preventDefault();
          void ask(draft, draftIntent);
        }}
      >
        {subtitlePasteError && <p role="alert">{catalog.features.personalAssistant.subtitleTooLong}</p>}
        <DictationComposer
          quiet={isGlobal}
          issueDismissLabel={isGlobal ? catalog.senseCard.dismiss : undefined}
          input={{
            ref: composer,
            className: s.draft,
            value: draft,
            maxLength: questionLimit,
            rows: 2,
            "aria-label": t.type,
            placeholder: showStarter ? t.promptHint : turns.length ? t.followUp : t.type,
            onPaste: event => {
              const input = event.currentTarget;
              const pasted = event.clipboardData.getData("text/plain").replace(/\r\n?/g,"\n");
              const combined = input.value.slice(0,input.selectionStart) + pasted + input.value.slice(input.selectionEnd);
              if (isGlobal && looksLikeSubtitles(combined) && combined.length > assistantGlobalQuestionLimit) {
                event.preventDefault();
                setSubtitlePasteError(combined.length > assistantSubtitleQuestionLimit);
                if (combined.length <= assistantSubtitleQuestionLimit) {
                  setDraft(combined);
                  setDraftIntent(undefined);
                  pastedText.current = combined.trim() === pasted.trim() ? combined.trim() : "";
                }
                return;
              }
              setSubtitlePasteError(false);
              if (isGlobal && input.selectionEnd - input.selectionStart === input.value.length) {
                pastedText.current = pasted.slice(0,questionLimit).trim();
              }
            },
            onChange: event => {
              setSubtitlePasteError(false);
              if (event.currentTarget.value.trim() !== pastedText.current) pastedText.current = "";
              setDraft(event.currentTarget.value);
              setDraftIntent(undefined);
            },
            onKeyDown: event => {
              if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
                event.preventDefault();
                void ask(draft, draftIntent);
              }
            },
          }}
          dictation={mic}
          speech={speech}
          recordLabel={t.mic}
          recordDisabled={(!mic.supported && free?.dictationsRemaining !== 0) || pending}
          onRecord={() => free?.dictationsRemaining === 0 ? openPremium("dictation") : void mic.toggle()}
          send={{
            label: t.send,
            disabled: pending || screen?.pendingMeaning || (!draft.trim() && free?.aiRepliesRemaining !== 0),
            onClick: () => { if (free?.aiRepliesRemaining === 0 && !draft.trim()) openPremium(); },
          }}
          leadingAction={(
            <>
              {!globalChat && !discovery && <IconAction
                label={t.scenarios}
                aria-expanded={!!anchor}
                aria-haspopup="menu"
                disabled={pending}
                onClick={(e) => setAnchor(e.currentTarget)}
              >
                <Plus size={17} />
              </IconAction>}
              {anchor && (
                <ActionMenu
                  anchor={anchor}
                  language={interfaceLanguage}
                  title={t.scenarios}
                  onClose={() => {
                    setAnchor(null);
                    anchor.focus();
                  }}
                  items={Object.entries(promptTemplates).map(([key, prompt]) => ({
                    id: key,
                    label: prompt,
                    disabled: key === "compare" && context.senses.length < 2,
                    onSelect: () => {
                      setDraft(current => (current.trim() ? current.trimEnd() + "\n" + prompt : prompt).slice(0, 1500));
                      setDraftIntent(draft.trim() ? undefined : key);
                      setAnchor(null);
                      composer.current?.focus();
                    },
                  }))}
                />
              )}
            </>
          )}
        >
          {!globalChat && !pending && !draft && mic.status === "idle" && composerPrompts.length > 0 && (
          <div className={s.composerPrompts}>
            {composerPrompts.map(({ label, intent }) => (
              <ActionButton key={intent} className={s.promptChip}
                onClick={() => void ask(label, intent)}>{label}</ActionButton>
            ))}
          </div>
        )}
        </DictationComposer>
      </form>
    </aside>
  );
}
