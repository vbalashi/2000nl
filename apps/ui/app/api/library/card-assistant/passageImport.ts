import { hasUnexpectedCardScript, type AssistantPassageDraft } from "@/lib/platform/personalCardAssistantContract";

export const passageCandidatesSchema = {type:"array", items:{type:"object",additionalProperties:false,
  properties:{word:{type:"string"},definition:{type:"string"}},required:["word","definition"],
}};

const importCommand = /^(?:(?:пожалуйста,?\s*)?(?:извлеки|выдели|выбери|найди|возьми|выпиши|импортируй)|(?:витягни|виокреми|випиши|обери)|(?:please\s+)?(?:extract|select|pick|import|find)|(?:haal|selecteer|kies|zoek))\s/iu;
const mentionsPassage = /(?:из (?:этого |следующего )?(?:абзаца|текста)|(?:з|із) (?:цього |наступного )?(?:абзацу|тексту|уривка)|(?:from|in) (?:this |the |the following |my )?(?:passage|paragraph|text)|words from$|woorden uit|^импортируй (?:абзац|текст)|^import (?:this |the )?(?:passage|paragraph|text))/iu;

export function explicitPassage(question: string) {
  const request = question.trim();
  const command = request.split(/[«“":\n]/u,1)[0].trim();
  if (!importCommand.test(command) || !mentionsPassage.test(command)) return null;
  if (!/(?:слова|словосочетания|словосполучення|words|vocabulary|woorden|^импортируй|^import\b)/iu.test(command)) return null;
  const quote = /«([^»]+)»|“([^”]+)”|"([^"]+)"/u.exec(request);
  const boundary = /:(?!\/\/)|\n/u.exec(request);
  if (boundary && (!quote || boundary.index < quote.index || boundary.index >= quote.index + quote[0].length)) {
    const source = request.slice(boundary.index+1).trim().split(/(?<=[.!?«»"“”])\s+(?=(?:дай выбрать|дайте выбрать|покажи слова|дозволь обрати|let me (?:choose|select)|laat me kiezen)(?:\s|[.!?]|$))/iu,1)[0].trim();
    // Only unwrap a quotation enclosing the entire passage. A dialogue can start with a short quotation.
    const wrapped = /^(?:«([^»]+)»|“([^”]+)”|"([^"]+)")$/u.exec(source);
    return (wrapped?.[1] ?? wrapped?.[2] ?? wrapped?.[3] ?? source) || null;
  }
  return quote ? (quote[1] ?? quote[2] ?? quote[3]).trim() || null : null;
}

function sentencesOf(text: string, language: string) {
  // The request may supply a free-form region suffix. Sentence breaking needs only the validated base language.
  return Array.from(new Intl.Segmenter(language.split("-")[0],{granularity:"sentence"}).segment(text), item => item.segment.trim());
}

// Two clauses can be either reading material or an ordinary message. The model
// distinguishes those cases; include dialogue questions and avoid assuming a particular vocabulary.
export function possiblePassage(question: string, learningLanguage: string, requestLanguage: string | undefined, pasted: boolean) {
  const language = learningLanguage.split("-")[0];
  if (requestLanguage && requestLanguage !== language) return false;
  if (pasted && (question.match(/[\p{L}\p{M}]+/gu)?.length ?? 0) >= 4) return true;
  return sentencesOf(question,language).filter(sentence => /\p{L}/u.test(sentence)).length > 1;
}

export function passageDrafts(source: string | string[], candidates: unknown, language: string): AssistantPassageDraft[] {
  if (!Array.isArray(candidates)) return [];
  const segments = typeof source === "string" ? [source] : source;
  const sentences = segments.flatMap(text=>sentencesOf(text.normalize("NFC"),language));
  const drafts = new Map<string,AssistantPassageDraft>();
  for (const candidate of candidates.slice(0,20)) {
    if (!candidate || typeof candidate.word !== "string" || typeof candidate.definition !== "string") continue;
    const word = candidate.word.trim().normalize("NFC"), definition = candidate.definition.trim();
    if (!word || word.length>80 || !definition || definition.length>1500 || hasUnexpectedCardScript(language,word) ||
        hasUnexpectedCardScript(language,definition) || !/^[\p{L}\p{M}]+(?:[-’' ]+[\p{L}\p{M}]+)*$/u.test(word)) continue;
    const key = word.toLowerCase();
    if (drafts.has(key)) continue;
    // The subset above contains no regex metacharacters. A phrase must occur contiguously in one sentence.
    const occurrence = new RegExp("(?<![\\p{L}\\p{M}\\p{N}’'-])"+word+"(?![\\p{L}\\p{M}\\p{N}’'-])","iu");
    const example = sentences.find(sentence => occurrence.test(sentence));
    const actualWord = example?.match(occurrence)?.[0];
    if (actualWord && example) drafts.set(key,{word:actualWord,definition,...(example.length<=1500?{example}:{})});
  }
  return [...drafts.values()];
}
