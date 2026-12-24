"use client";

import { useBackLayer } from "@/components/navigation/useBackLayer";
import { PendingLabel } from "@/components/practice/ui/ReadPlaceholder";
import {headwordWithArticle} from "@/lib/languages/nounArticle";
import React from "react";
import { useAssistantShortcut } from "@/components/navigation/AssistantShortcutContext";
import { createPortal } from "react-dom";
import { Check, ChevronDown, Sparkles, Trash2, X } from "lucide-react";
import { ActionMenu } from "@/components/practice/ui/ActionMenu";
import { AddAction } from "@/components/practice/ui/AddAction";
import { ProductionArticleReading } from "@/components/practice/article/ProductionArticleReading";
import {
  SenseCardHeaderAction,
  SenseCardTranslateIcon,
  SenseCardHeadwordLockup,
} from "../SenseCardChrome";
import { languageDisplayName } from "@/lib/languages/languageDisplayName";
import { getPartOfSpeechLabel } from "@/lib/uiMessages";
import { getInterfaceCatalog } from "@/lib/i18n/catalog";
import { platformV2Message } from "@/lib/platform/platformV2ClientI18n";
import { hasUnexpectedCardScript } from "@/lib/platform/personalCardAssistantContract";
import {
  VOCABULARY_PARTS,
  partId,
  partCode,
} from "@/lib/vocabulary/partsOfSpeech";
import {
  movePersonalMeaning,
  savePersonalArticle,
  PersonalSaveRejected, PersonalImportAlreadySaved, readPersonalEditor,
  type PersonalEditorSnapshot, type PersonalSaveRequest,
  type PersonalField,
} from "@/lib/training/personalArticleClient";
import { formatUiMessage, getUiMessages } from "@/lib/uiMessages";
import type { AssistantAllowanceKind, AssistantAllowances } from "@/lib/platform/assistantAllowanceContract";
import type { OnboardingLanguage } from "@/lib/onboardingI18n";
import {
  PersonalCardAssistant,
  type AssistantSession,
  type QuestionDrafts,
  type AssistantSnapshot,
  type Suggestion,
} from "./PersonalCardAssistant";
import {
  AddData,
  draftField,
  fieldPayload,
  InlineText,
  PersonalCardField,
  PersonalFieldGroup,
  type DraftField,
} from "./PersonalCardField";
import { DraftWordAudio } from "./DraftWordAudio";
import { PersonalMoveDialog } from "./PersonalMoveDialog";
import { PersonalDraftTranslation } from "./PersonalDraftTranslation";
import {rememberPersonalSave,forgetPersonalSave} from "./personalSaveRecovery";
import {applySavedSense,rebasePersonalDraft,personalDraftConflicts} from "./personalEditorMerge";
import { personalCardCopy } from "./personalCardCopy";
import surfaces from "@/components/practice/article/articleSurfaces.module.css";
import reading from "@/components/practice/article/articleContent.module.css";
import actions from "@/components/practice/article/articleActions.module.css";
import chrome from "@/components/practice/article/senseChrome.module.css";
import s from "./personalDictionaryEntryDraft.module.css";

export type PendingPersonalSave = {senseKey:string; request:PersonalSaveRequest};
export type InitialPersonalSense = {
  key?: string;
  entryId?: string;
  definition: string;
  dirty?: boolean;
  fields?: PersonalField[];
};
type DraftSense = {
  key: string;
  entryId?: string;
  definition: string;
  fields: DraftField[];
  dirty: boolean;
  fresh?: boolean;
};
export type PersonalHeader = { article: "de" | "het" | null; kind: "word" | "expression" };
type SavedSense = PersonalHeader & {
  importCollection?: import("@/lib/platform/personalCardAssistantContract").ImportCollectionReceipt;
  senseKey?:string;
  id: string;
  word: string;
  definition: string;
  partOfSpeech: string | null;
};
type Props = {
  active?: boolean;
  importCollection?: PersonalSaveRequest["importCollection"];
  importedSenseKey?: string;
  initialImportConflict?: {entryId:string | null};
  onImportConflict?: (conflict:{entryId:string | null}) => void;
  onImportSaved?: (entryId: string, collection: NonNullable<SavedSense["importCollection"]>) => void;
  onDraftSense?: (value:import("./GlobalAssistantContext").AssistantDraftSense | null)=>void;
  userId?: string;
  word: string;
  definition: string;
  onChange: (patch: { word?: string; definition?: string }) => void;
  languageCode: string;
  interfaceLanguage: OnboardingLanguage;
  translationLanguage?: string | null;
  initialArticle?: PersonalHeader["article"];
  initialKind?: PersonalHeader["kind"];
  initialPart?: string | null;
  initialSenses?: InitialPersonalSense[];
  anchorEntryId?: string;
  focusedEntryId?: string;
  baseline?: PersonalEditorSnapshot;
  initialPending?: PendingPersonalSave;
  recovery?: "confirmed"|"unknown";
  onSaveState?: (patch:{pending?:PendingPersonalSave; baseline?:PersonalEditorSnapshot; anchorEntryId?:string; initialSenses:InitialPersonalSense[]})=>void;
  onDraftChange?: (
    senses: InitialPersonalSense[],
    part: string | null,
    headerDirty: boolean,
    header: PersonalHeader,
  ) => void;
  initiallyDirty?: boolean;
  initialHeaderDirty?: boolean;
  onPartialSave?: (entry: SavedSense, senses: InitialPersonalSense[]) => void;
  mobile: boolean;
  assistantAvailable: boolean;
  onExplorePremium?: (opener?: HTMLElement, feature?: AssistantAllowanceKind) => void;
  onExplorePersonalMeanings?: (opener?: HTMLElement) => void;
  allowances?: AssistantAllowances | null;
  onAllowancesChanged?: () => void;
  saveArticle?: typeof savePersonalArticle;
  assistantHost?: HTMLElement | null;
  initialConversation?: AssistantSnapshot;
  questionDrafts?: QuestionDrafts;
  onAssistantOpenChange?: (open: boolean) => void;
  onClose: () => void;
  onDeleteDraft?: () => void;
  onRead: (entryId: string) => void;
  onSaved: (entry: SavedSense) => void;
};
function draftSense(value: InitialPersonalSense): DraftSense {
  return {
    key: value.key ?? value.entryId ?? crypto.randomUUID(),
    entryId: value.entryId,
    dirty: value.dirty ?? !value.entryId,
    definition: value.definition,
    fields: (value.fields ?? []).map((f) => draftField(f)),
  };
}
function snapshotSense({
  key, entryId,
  definition,
  fields,
  dirty,
}: DraftSense): InitialPersonalSense {
  return {
    key, entryId,
    definition,
    dirty,
    fields: fields.map(({ key: _key, fresh: _fresh, children, ...field }) => ({
      ...field,
      children: children?.map(({ kind, text }) => ({ kind, text })),
    })),
  };
}
const kinds = [
  "example",
  "note",
  "synonym",
  "reference",
  "expression",
] as const;

export function PersonalDictionaryEntryDraft({
  active = true,
  word,
  definition,
  onChange,
  languageCode,
  interfaceLanguage,
  translationLanguage,
  initialPart,
  initialArticle = null,
  initialKind = "word",
  onRead,
  initialSenses, importCollection, importedSenseKey, initialImportConflict, onImportConflict, onImportSaved,
  initiallyDirty = false,
  initialHeaderDirty = false,
  onPartialSave, onDraftSense,
  onDraftChange,
  anchorEntryId, focusedEntryId, baseline:initialBaseline, initialPending, recovery, onSaveState,
  onClose,
  onDeleteDraft,
  onSaved,
  mobile,
  assistantAvailable,
  onExplorePremium,
  onExplorePersonalMeanings,
  allowances,
  onAllowancesChanged,
  saveArticle = savePersonalArticle,
  assistantHost,
  userId,
  initialConversation,
  questionDrafts,
  onAssistantOpenChange,
}: Props) {
  const copy = personalCardCopy(interfaceLanguage);
  const offerCopy = getUiMessages(interfaceLanguage).settings.premiumOffer;
  const remainingMeanings = allowances?.premium === false ? allowances.personalMeaningsRemaining : null;
  const dictionaryLabel = `${copy.source} · ${languageDisplayName(interfaceLanguage, languageCode)}`;
  const [senses, setSenses] = React.useState(() =>
    (initialSenses?.length ? initialSenses : [{ key: importedSenseKey, definition }]).map(draftSense),
  );
  const [part, setPart] = React.useState(initialPart ?? null);
  const [article, setArticle] = React.useState(initialArticle);
  const [kind, setKind] = React.useState(initialKind);
  const [articleAnchor, setArticleAnchor] = React.useState<HTMLButtonElement | null>(null);
  const showArticle = languageCode === "nl" && partId(part ?? "") === "noun" && kind === "word";
  const [posAnchor, setPosAnchor] = React.useState<HTMLButtonElement | null>(
    null,
  );
  const [busy, setBusy] = React.useState(false);
  const [importConflict, setImportConflict] = React.useState(initialImportConflict);
  const [failed, setFailed] = React.useState(false);
  const [dirty, setDirty] = React.useState(initiallyDirty);
  const [headerDirty, setHeaderDirty] = React.useState(initialHeaderDirty);
  const [anchor, setAnchor] = React.useState(anchorEntryId);
  const [baseline,setBaseline] = React.useState(initialBaseline);
  const [pending,setPending] = React.useState(initialPending);
  const [conflict,setConflict] = React.useState<PersonalEditorSnapshot | null>(null);
  const [choices,setChoices] = React.useState<Record<string,"saved"|"draft">>({});
  const [mixedHeader,setMixedHeader] = React.useState(false);
  const mounted = React.useRef(false);
  React.useLayoutEffect(()=>{
    mounted.current=true;
    return ()=>{mounted.current=false;};
  },[]);
  const mirror = React.useRef(onDraftChange);
  mirror.current = onDraftChange;
  React.useEffect(() => {
    if (dirty) mirror.current?.(senses.map(snapshotSense), part, headerDirty, {article, kind});
  }, [dirty, senses, part, headerDirty, article, kind]);
  const [assistant, setAssistant] = React.useState<string | null>(
    () => initialConversation && assistantAvailable ? senses[0].key : null,
  );
  const [moveTarget, setMoveTarget] = React.useState<DraftSense | null>(null);
  const [translated, setTranslated] = React.useState(false);
  const lock = React.useRef(false);
  const [assistantSession] = React.useState<AssistantSession>(() =>
    initialConversation ? new Map([[senses[0].key, initialConversation]]) : new Map(),
  );
  const askButton = React.useRef<HTMLButtonElement | null>(null);
  const root = React.useRef<HTMLElement>(null);
  const chosen = senses.find((s) => s.key === assistant);
  const requestedSenseKey = senses.find(sense => sense.entryId && sense.entryId === focusedEntryId)?.key;
  const [focusedSenseKey, setFocusedSenseKey] = React.useState(requestedSenseKey);
  const lastSense = React.useRef<string | null>(null);
  if (assistant) lastSense.current = assistant;
  const resumeSense = active ? focusedSenseKey ?? chosen?.key ?? lastSense.current : null;
  const shortcut = useAssistantShortcut(active && Boolean(chosen), resumeSense, askButton,
    () => setAssistant(null), button => {
      askButton.current = button;
      if (lastSense.current) setAssistant(lastSense.current);
    });
  React.useEffect(() => {
    if (!active) setAssistant(null);
    if (!shortcut.shared && initialConversation && assistantAvailable) onAssistantOpenChange?.(true);
  }, [active, shortcut.shared, initialConversation, assistantAvailable, onAssistantOpenChange]);
  React.useEffect(() => {
    if (!requestedSenseKey || !root.current) return;
    setFocusedSenseKey(requestedSenseKey);
    Array.from(root.current.querySelectorAll<HTMLElement>("[data-sense-entry-id]"))
      .find(node => node.dataset.senseEntryId === focusedEntryId)?.scrollIntoView?.({block:"nearest"});
  }, [focusedEntryId, requestedSenseKey]);
  const activeSense = chosen ?? senses.find(sense => sense.key === focusedSenseKey) ?? (senses.length === 1 ? senses[0] : null);
  React.useLayoutEffect(() => {
    if (!activeSense || !onDraftSense || !word.trim() || !activeSense.definition.trim() || busy || conflict || pending) return;
    const examples = activeSense.fields.filter(f => f.kind === "example").map(f => f.text);
    onDraftSense({key:activeSense.key,word,definition:activeSense.definition,examples,addExample:text => {
      if (!mounted.current || lock.current || examples.includes(text)) return;
      edit();
      const field = draftField({kind:"example",text});
      setSenses(current => current.map(sense => sense.key === activeSense.key &&
        !sense.fields.some(f => f.kind === "example" && f.text === text)
        ? {...sense,dirty:true,fields:[...sense.fields,field]} : sense));
    }});
    return () => onDraftSense(null);
  },[activeSense,onDraftSense,word,busy,conflict,pending]);
  const hasUnsaved = headerDirty || senses.some(sense => sense.dirty || !sense.entryId);
  const ready = (sense: DraftSense) =>
    !!word.trim() &&
    !!sense.definition.trim() &&
    (sense.dirty || headerDirty) &&
    !sense.fields.some(field => !field.text.trim() && field.children?.some(child => child.text.trim()));
  const canTranslate =
    !!translationLanguage &&
    translationLanguage !== "off" &&
    !!word.trim() &&
    senses.some((s) => s.definition.trim());
  function edit() {
    setDirty(true);
    setFailed(false);
    setTranslated(false);
    setMixedHeader(false);
  }
  function changeHeadword(value: string) {
    edit();
    setHeaderDirty(true);
    onChange({ word: value });
  }
  function changeSense(key: string, patch: Partial<DraftSense>) {
    edit();
    setSenses((current) =>
      current.map((sense) =>
        sense.key === key ? { ...sense, ...patch, dirty: true } : sense,
      ),
    );
    if (key === senses[0].key && patch.definition !== undefined)
      onChange({ definition: patch.definition });
  }
  function focusSense(key: string) {
    setFocusedSenseKey(key);
    if (shortcut.shared) setAssistant(current => current && current !== key ? null : current);
  }
  function toggleAssistant(key: string | null) {
    setAssistant(key);
    if (!shortcut.shared) onAssistantOpenChange?.(!!key);
    if (!key && !shortcut.shared) askButton.current?.focus({ preventScroll: true });
  }
  function closeEditor() {
    if (lock.current) return;
    toggleAssistant(null);
    onClose();
  }
  // An imported conversation can open at the same time as its editor.
  useBackLayer(active && mobile, closeEditor, -2);

  async function save(sense: DraftSense, opener: HTMLButtonElement) {
    if (
      lock.current ||
      conflict || (importConflict && sense.key === importedSenseKey) ||
      (pending && pending.senseKey !== sense.key) ||
      (!pending && !ready(sense))
    )
      return;
    if (!pending && !sense.entryId && remainingMeanings === 0 && onExplorePersonalMeanings) {
      onExplorePersonalMeanings(opener);
      return;
    }
    lock.current = true;
    setBusy(true);
    setFailed(false);
    let currentAnchor = anchor;
    let base = baseline;
    let currentSenses = senses;
    let entryId = sense.entryId;
    let savedCollection: SavedSense["importCollection"];
    const fields = sense.fields
      .filter((field) => field.text.trim())
      .map((field) => ({
        ...field,
        children: field.children?.filter((child) => child.text.trim()),
      }));
    function makeRequest(): PersonalSaveRequest {
      const changeArticleHeader =
        !base ||
        base.word !== word.trim() ||
        base.partOfSpeech !== part ||
        base.article !== article ||
        base.kind !== kind;
      return {
        requestId: crypto.randomUUID(),
        ...(!entryId && sense.key === importedSenseKey && importCollection && { importCollection }),
        changeArticleHeader,
        expectedUserId: userId,
        expectedRevision: base?.revision ?? null,
        languageCode,
        headword: word.trim(),
        partOfSpeech: part,
        article,
        kind,
        anchorEntryId: currentAnchor,
        beforeEntryId: entryId
          ? undefined
          : senses.slice(senses.indexOf(sense) + 1).find((s) => s.entryId)?.entryId,
        senses: [{ entryId, definition: sense.definition.trim(), fields: fields.map(fieldPayload) }],
      };
    }
    function checkpoint(attempt: PendingPersonalSave | undefined) {
      setPending(attempt);
      onSaveState?.({
        pending: attempt,
        baseline: base,
        anchorEntryId: currentAnchor,
        initialSenses: currentSenses.map(snapshotSense),
      });
    }
    async function submit(request: PersonalSaveRequest) {
      sent = request;
      checkpoint({ senseKey: sense.key, request });
      rememberPersonalSave(userId, request.anchorEntryId ?? undefined, request.requestId);
      const receipt = await saveArticle(request);
      if (!mounted.current) return false;
      forgetPersonalSave(userId, request.anchorEntryId ?? undefined, request.requestId);
      entryId = receipt.ids[0];
      if (receipt.importCollection) {
        savedCollection = receipt.importCollection;
        onImportSaved?.(entryId, savedCollection);
      }
      currentAnchor ??= entryId;
      base = applySavedSense(base, request, entryId, receipt.revision);
      currentSenses = currentSenses.map((item) => (item.key === sense.key ? { ...item, entryId } : item));
      setBaseline(base);
      setAnchor(currentAnchor);
      setSenses(currentSenses);
      checkpoint(undefined);
      onAllowancesChanged?.();
      return true;
    }
    let sent: PersonalSaveRequest | undefined;
    try {
      const current = makeRequest();
      if (pending) {
        const same =
          JSON.stringify(pending.request) ===
          JSON.stringify({ ...current, requestId: pending.request.requestId });
        // The previous commit may already exist. Resolve its immutable receipt
        // before applying newer draft text to the returned entry and revision.
        if (!(await submit(pending.request))) return;
        if (!same) {
          // An emptied/incomplete draft is retained even after its earlier save is confirmed.
          if (!ready(sense)) return;
          if (!(await submit(makeRequest()))) return;
        }
      } else {
        if (!(await submit(current))) return;
      }
      const saved = {
        id: entryId!,
        ...(savedCollection && { importCollection: savedCollection }),
        word: word.trim(),
        definition: sense.definition.trim(),
        partOfSpeech: part,
        article,
        kind,
      };
      const next = currentSenses.map((item) =>
        item.key === sense.key ? { ...item, dirty: false, fields } : item,
      );
      setHeaderDirty(false);
      if (next.some((item) => item.dirty || !item.entryId)) {
        setSenses(next);
        onPartialSave?.(saved, next.map(snapshotSense));
      } else {
        toggleAssistant(null);
        onSaved({...saved,senseKey:sense.key});
      }
    } catch (error) {
      if (!mounted.current) return;
      if (error instanceof PersonalSaveRejected) {
        if (sent) forgetPersonalSave(userId, sent.anchorEntryId ?? undefined, sent.requestId);
        checkpoint(undefined);
      }
      if (error instanceof PersonalImportAlreadySaved) {
        const savedElsewhere = { entryId: error.entryId };
        setImportConflict(savedElsewhere);
        onImportConflict?.(savedElsewhere);
      } else if (currentAnchor && error instanceof Error && error.message === "personal_article_changed") {
        const latest = await readPersonalEditor(currentAnchor).catch(() => null);
        if (!mounted.current) return;
        if (latest) {
          setChoices({});
          setConflict(latest);
        } else setFailed(true);
      } else if (error instanceof Error && error.message === "personal_article_mixed_header")
        setMixedHeader(true);
      else if (
        error instanceof Error &&
        error.message === "personal_meaning_allowance_exhausted" &&
        onExplorePersonalMeanings
      ) {
        onAllowancesChanged?.();
        onExplorePersonalMeanings(opener);
      } else setFailed(true);
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  const collisions =
    baseline && conflict
      ? personalDraftConflicts(
          baseline,
          conflict,
          { word, partOfSpeech: part, article, kind },
          senses.map(snapshotSense),
          (name) => copy[name],
        )
      : [];
  function conflictValue(key: string, value: string) {
    if (key === "partOfSpeech") return getPartOfSpeechLabel(interfaceLanguage, value) || copy.unset;
    if (key === "kind") return value === "expression" ? copy.expression : copy.word;
    return value || copy.unset;
  }
  function reviewConflict() {
    if (!baseline || !conflict || collisions.some((change) => !choices[change.key])) return;
    const current = rebasePersonalDraft(
      baseline,
      conflict,
      { word, partOfSpeech: part, article, kind },
      senses.map(snapshotSense),
      choices,
    );
    setBaseline(conflict);
    setSenses(current.senses.map(draftSense));
    setPart(current.header.partOfSpeech);
    setArticle(current.header.article);
    setKind(current.header.kind);
    setHeaderDirty(current.headerDirty);
    onChange({ word: current.header.word, definition: current.senses[0]?.definition ?? "" });
    onSaveState?.({
      baseline: conflict,
      initialSenses: current.senses,
      pending: undefined,
      anchorEntryId: anchor,
    });
    setConflict(null);
  }
  async function move(sense: DraftSense, target: string | null) {
    if (!sense.entryId || hasUnsaved || lock.current) return;
    lock.current = true;
    setBusy(true);
    setFailed(false);
    try {
      await movePersonalMeaning(sense.entryId, target);
      toggleAssistant(null);
      onSaved({
        id: sense.entryId,
        word,
        definition: sense.definition,
        partOfSpeech: part,
        article, kind,
      });
    } catch {
      setMoveTarget(null);
      setFailed(true);
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  function choosePart(value: string | null) {
    edit();
    setHeaderDirty(true);
    setKind("word");
    setPart(value);
    if (partId(value ?? "") !== "noun") setArticle(null);
    setPosAnchor(null);
    posAnchor?.focus();
  }
  function applySuggestions(suggestions: Suggestion[], key: string) {
    const target = senses.find((sense) => sense.key === key);
    if (!target || target.key !== assistant) return;
    const patch: Partial<DraftSense> = {};
    const proposedArticle = suggestions.find(item => item.kind === "nounArticle")?.text;
    const proposedPart = suggestions.find(item => item.kind === "partOfSpeech")?.text ?? part;
    let fields = target.fields;
    for (const suggestion of suggestions) {
      if (suggestion.kind === "headword") {
        if (!word.trim()) changeHeadword(suggestion.text);
      } else if (suggestion.kind === "definition") {
        patch.definition = suggestion.text;
      } else if (suggestion.kind === "partOfSpeech") {
        const id = partId(suggestion.text);
        if (suggestion.text === "expression") {
          edit();
          setHeaderDirty(true);
          setKind("expression");
          setPart(null);
          setArticle(null);
        } else if (id) choosePart(partCode(id));
      } else if (suggestion.kind === "nounArticle") {
        continue;
      } else if (suggestion.replaces) {
        const { ordinal, text } = suggestion.replaces;
        const previous = fields.filter((field) => field.kind === "example")[ordinal - 1];
        if (previous?.text === text) {
          fields = fields.map((field) => field.key === previous.key ? { ...field, text: suggestion.text } : field);
        }
      } else {
        fields = [...fields, draftField({ kind: suggestion.kind, text: suggestion.text })];
      }
    }
    if (languageCode === "nl" && partId(proposedPart ?? "") === "noun"
      && (proposedArticle === "de" || proposedArticle === "het")) {
      edit();
      setHeaderDirty(true);
      setArticle(proposedArticle);
    }
    if (fields !== target.fields) patch.fields = fields;
    if (patch.definition !== undefined || patch.fields) changeSense(key, patch);
  }
  const assistantPanel = chosen && (
    <aside data-personal-assistant="" className={s.assistant}>
      <PersonalCardAssistant
        key={chosen.key}
        session={assistantSession}
        questionDrafts={questionDrafts}
        article={{
          kind,
          nounArticle: article,
          partOfSpeech: part,
          senses: senses.map((s) => ({
            definition: s.definition,
            fields: s.fields.map(fieldPayload),
          })),
        }}
        word={word}
        definition={chosen.definition}
        languageCode={languageCode}
        interfaceLanguage={interfaceLanguage}
        senseKey={chosen.key}
        ordinal={senses.indexOf(chosen) + 1}
        userId={userId}
        allowances={allowances}
        onAllowancesChanged={onAllowancesChanged}
        onPremiumRequired={(opener, feature) => onExplorePremium?.(opener ?? askButton.current ?? undefined, feature)}
        onClose={shortcut.close ?? (() => toggleAssistant(null))}
        onApply={(suggestions, key) => applySuggestions(suggestions, key)}
      />
    </aside>
  );
  const panelHost = mobile ? null :
    assistantHost ??
    (assistant &&
      root.current?.closest<HTMLElement>("[data-practice-palette]")) ??
    null;
  const deleteDraft = !anchor && onDeleteDraft && (
    <button type="button" className={s.deleteDraft} onClick={onDeleteDraft}>
      <Trash2 size={16} aria-hidden="true" />
      {copy.deleteDraft}
    </button>
  );
  return (
    <section
      ref={root}
      data-mobile-editor={mobile || undefined}
      className={`${surfaces.group} ${s.editor}`}
      aria-label={copy.source}
    >
      <fieldset className={s.fieldset} disabled={busy}>
        <div className={s.editorContent}>
        <header
          className={`shrink-0 px-4 pb-5 pt-4 sm:px-7 ${surfaces.header} ${s.editorHeader}`}
        >
          <SenseCardHeadwordLockup
            headword={word || copy.word}
            interfaceLanguage={interfaceLanguage}
            variant="article"
            tone="light"
            dictionaryLabel={dictionaryLabel}
            article={showArticle ? article : null}
            articleContent={showArticle && (
              <button type="button" className={s.articlePicker} aria-label={copy.article}
                aria-haspopup="menu" aria-expanded={!!articleAnchor}
                onClick={event => setArticleAnchor(event.currentTarget)}>
                {article ?? copy.article}<ChevronDown size={12}/>
              </button>
            )}
            metadataContent={
              <button
                type="button"
                aria-haspopup="menu"
                aria-expanded={!!posAnchor}
                className={s.pos}
                title={copy.pos}
                onClick={(e) => setPosAnchor(e.currentTarget)}
              >
                <span
                  aria-hidden="true"
                  className={`${chrome.dot} ${part ? "" : s.unset}`}
                />
                {kind === "expression" ? copy.expression : getPartOfSpeechLabel(interfaceLanguage, part) || copy.unset}
                <ChevronDown size={12} />
              </button>
            }
            headerActions={
              <>
                <DraftWordAudio
                  word={word}
                  languageCode={languageCode}
                  locale={interfaceLanguage}
                />
                <SenseCardHeaderAction
                  accent
                  label={platformV2Message(
                    interfaceLanguage,
                    "senseCard.translation.request",
                  )}
                  pressed={translated}
                  disabled={!canTranslate}
                  onClick={() => setTranslated((v) => !v)}
                >
                  <SenseCardTranslateIcon />
                </SenseCardHeaderAction>
                {!mobile && deleteDraft}
                <span data-card-header-close="" data-onboarding="details-close"
                  className={deleteDraft && !mobile ? s.closeNextToDelete : surfaces.closeAction}>
                  <SenseCardHeaderAction
                    label={copy.close}
                    onClick={closeEditor}
                  >
                    <X size={18} />
                  </SenseCardHeaderAction>
                </span>
              </>
            }
            headwordContent={
              <InlineText
                value={word}
                placeholder={copy.word}
                label={copy.editWord}
                onChange={changeHeadword}
              />
            }
          />
          {articleAnchor && <ActionMenu anchor={articleAnchor} title={copy.article}
            language={interfaceLanguage} onClose={() => {setArticleAnchor(null); articleAnchor.focus();}}
            items={([null,"de","het"] as const).map(value => ({
              id:value ?? "none", label:value ?? copy.noArticle, checked:value === article,
              onSelect:() => {if (value !== article) {edit(); setHeaderDirty(true); setArticle(value);} setArticleAnchor(null); articleAnchor.focus();}
            }))}/>}
          {posAnchor && (
            <ActionMenu
              anchor={posAnchor}
              title={copy.pos}
              language={interfaceLanguage}
              onClose={() => {
                setPosAnchor(null);
                posAnchor.focus();
              }}
              items={[
                {id:"expression", label:copy.expression, checked:kind === "expression",
                  onSelect:() => {edit(); setHeaderDirty(true); setKind("expression"); setPart(null); setArticle(null); setPosAnchor(null); posAnchor.focus();}},
                ...[{ code: null, label: copy.unset },
                  ...VOCABULARY_PARTS.map((part) => ({
                    code: part.code,
                    label: getPartOfSpeechLabel(interfaceLanguage, part.code) ?? part.id,
                  })),
                  { code: "other", label: getInterfaceCatalog(interfaceLanguage).partOfSpeech.other },
                ].map(({code,label}) => ({
                  id:code ?? "none", label, separatorBefore:code === null,
                  checked:kind === "word" && part === code,
                  trailingIcon:kind === "word" && part === code ? <Check size={14}/> : undefined,
                  onSelect:() => choosePart(code)
                })),
              ]}
            />
          )}
        </header>
        <div className={`${s.scroll} ${surfaces.readingRegion}`}>
          {recovery && <p role="status">{recovery==="confirmed" ? copy.previousSaveConfirmed : copy.previousSaveUnknown}</p>}
          {senses.map((sense, i) => (
            <React.Fragment key={sense.key}>
              <article
                data-sense-entry-id={sense.entryId}
                onFocus={() => focusSense(sense.key)}
                onClick={() => focusSense(sense.key)}
                className={`${surfaces.card} ${s.card}`}
                lang={languageCode}
              >
                <span className={`absolute ${surfaces.ordinal}`}>{i + 1}</span>
                <div
                  className={`${surfaces.frameExposure} ${s.status}`}
                  lang={interfaceLanguage}
                >
                  {sense.dirty || headerDirty ? copy.draft : copy.saved}
                  {i > 0 && !sense.entryId && pending?.senseKey !== sense.key && (
                    <button
                      type="button"
                      aria-label={copy.removeMeaning}
                      className={s.mini}
                      onClick={() => {
                        edit();
                        setSenses((current) =>
                          current.filter((x) => x.key !== sense.key),
                        );
                        if (chosen?.key === sense.key) toggleAssistant(null);
                      }}
                    >
                      <X size={13} />
                    </button>
                  )}
                </div>
                <ProductionArticleReading>
                  <div className={reading.definitionText}>
                    <InlineText
                      value={sense.definition}
                      placeholder={copy.definition}
                      label={copy.editDefinition}
                      autoEdit={sense.fresh}
                      onChange={(value) =>
                        changeSense(sense.key, { definition: value })
                      }
                    />
                  </div>
                  {translated && canTranslate && sense.definition.trim() && (
                    <PersonalDraftTranslation
                      word={word}
                      definition={sense.definition}
                      locale={interfaceLanguage}
                      language={translationLanguage!}
                    />
                  )}
                  {(
                    [
                      "synonym",
                      "example",
                      "expression",
                      "note",
                      "reference",
                    ] as const
                  ).map((kind) => {
                    const fields = sense.fields.filter((f) => f.kind === kind);
                    if (!fields.length) return null;
                    return (
                      <PersonalFieldGroup
                        key={kind}
                        kind={kind}
                        locale={interfaceLanguage}
                        copy={copy}
                      >
                        {fields.map((field) => (
                          <PersonalCardField
                            key={field.key}
                            field={field}
                            copy={copy}
                            locale={interfaceLanguage}
                            languageCode={languageCode}
                            change={(next) =>
                              changeSense(sense.key, {
                                fields: sense.fields.map((f) =>
                                  f.key === field.key ? next : f,
                                ),
                              })
                            }
                            remove={() =>
                              changeSense(sense.key, {
                                fields: sense.fields.filter(
                                  (f) => f.key !== field.key,
                                ),
                              })
                            }
                          />
                        ))}
                      </PersonalFieldGroup>
                    );
                  })}
                </ProductionArticleReading>
                {!sense.entryId && remainingMeanings !== null && <p className={s.allowanceNote}>{formatUiMessage(offerCopy.personalMeaningAllowanceNote, {
                  remaining: new Intl.NumberFormat(interfaceLanguage).format(remainingMeanings),
                })}</p>}
                {(sense.dirty || headerDirty) && (
                  <>
                    {[word, sense.definition, ...sense.fields.filter(field => field.kind === "example").map(field => field.text)]
                      .some(text => hasUnexpectedCardScript(languageCode, text)) &&
                      <p lang={interfaceLanguage} className={s.allowanceNote}>{copy.checkFieldLanguage}</p>}
                  </>
                )}
                <div className={s.actions} lang={interfaceLanguage}>
                  {sense.entryId && !sense.dirty && !headerDirty ? (
                    <button type="button" className={actions.primary} onClick={() => {toggleAssistant(null); onRead(sense.entryId!);}}>
                      {copy.read}
                    </button>
                  ) : <button
                    type="button"
                    className={actions.primary}
                    disabled={busy || !!conflict || (!!importConflict && sense.key === importedSenseKey) || (pending ? pending.senseKey !== sense.key : !ready(sense))}
                    onClick={event => void save(sense, event.currentTarget)}
                  >
                    <PendingLabel pending={busy}>{copy.save}</PendingLabel>
                  </button>}
                  {(assistantAvailable || onExplorePremium) && <button
                    type="button"
                    className={actions.primary}
                    onClick={(e) => {
                      if (assistantAvailable || assistantSession.get(sense.key)?.turns.length) {
                        askButton.current = e.currentTarget;
                        toggleAssistant(sense.key);
                      } else {
                        onExplorePremium?.(e.currentTarget);
                      }
                    }}
                  >
                    <Sparkles size={15} />
                    {copy.ask}
                  </button>}
                </div>
              </article>
              <footer className={s.footer} lang={interfaceLanguage}>
                {i === senses.length - 1 && (
                  <AddAction
                    onClick={() => {
                      edit();
                      setSenses((current) => [
                        ...current,
                        { ...draftSense({ definition: "" }), fresh: true },
                      ]);
                    }}
                  >
                    {copy.another}
                  </AddAction>
                )}
                <span className={s.spacer} />
                <AddData
                  choices={kinds}
                  copy={copy}
                  locale={interfaceLanguage}
                  moreItems={
                    sense.entryId
                      ? [
                          {
                            id: "move",
                            label: copy.move,
                            disabled: hasUnsaved,
                            onSelect: () => setMoveTarget(sense),
                          },
                          ...(senses.length > 1
                            ? [
                                {
                                  id: "detach",
                                  label: copy.detach,
                                  disabled: hasUnsaved,
                                  onSelect: () => void move(sense, null),
                                },
                              ]
                            : []),
                        ]
                      : []
                  }
                  onSelect={(kind) =>
                    changeSense(sense.key, {
                      fields: [
                        ...sense.fields,
                        draftField({ kind, text: "" }, true),
                      ],
                    })
                  }
                />
              </footer>
            </React.Fragment>
          ))}
          {conflict && <div role="alert" className={s.error}>
            <p>{copy.saveConflict}</p>
            <strong>{headwordWithArticle(conflict.article,conflict.word)}</strong>
            <p>{conflict.kind === "expression" ? copy.expression : getPartOfSpeechLabel(interfaceLanguage,conflict.partOfSpeech) || copy.unset}</p>
            <ol>{conflict.senses.map(item => <li key={item.entryId}>
              {item.definition}
              <ul>{item.fields.map((field,index) => <li key={index}>
                {copy[field.kind]} · {field.text} {field.children?.map(child=>child.text).join(" · ")}
              </li>)}</ul>
            </li>)}</ol>
            {collisions.map(change=><fieldset key={change.key}>
              <legend>{copy[change.messageKey]}{change.ordinal ? ` · ${change.ordinal}` : ""}</legend>
              {(["saved","draft"] as const).map(option=><label key={option}>
                <input type="radio" name={change.key} checked={choices[change.key]===option}
                  onChange={()=>setChoices(previous=>({...previous,[change.key]:option}))}/>
                {copy[option]} · {conflictValue(change.key,change[option])}
              </label>)}
            </fieldset>)}
            <button type="button" disabled={collisions.some(change=>!choices[change.key])} onClick={reviewConflict}>{copy.mergeDraft}</button>
          </div>}
          {importConflict && <div role="alert" className={s.error}>
            <p>{copy.importAlreadySaved}</p>
            {importConflict.entryId && <button type="button" onClick={() => onRead(importConflict.entryId!)}>{copy.read}</button>}
          </div>}
          {mixedHeader && <p role="alert" className={s.error}>{copy.mixedHeader}</p>}
          {failed && (
            <p role="alert" className={s.error}>
              {copy.error}
            </p>
          )}
        </div>
        {mobile && deleteDraft && (
          <footer className={s.draftFooter}>{deleteDraft}</footer>
        )}
        </div>
      </fieldset>
      {moveTarget?.entryId && (
        <PersonalMoveDialog
          sourceId={moveTarget.entryId}
          word={word}
          definition={moveTarget.definition}
          copy={copy}
          busy={busy}
          onClose={() => {
            if (!busy) setMoveTarget(null);
          }}
          onMove={(id) => void move(moveTarget, id)}
        />
      )}
      {shortcut.shared ? shortcut.render(assistantPanel) : panelHost && assistantPanel
        ? createPortal(assistantPanel, panelHost)
        : assistantPanel}
    </section>
  );
}
