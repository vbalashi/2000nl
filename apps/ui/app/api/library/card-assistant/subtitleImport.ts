import { looksLikeSubtitles } from "@/lib/platform/subtitleImportLimits";
import { parseFragment, type DefaultTreeAdapterTypes } from "parse5";
import type { AssistantImportSource } from "@/lib/platform/personalCardAssistantContract";

const ignoredBlock = /^(?:NOTE|STYLE|REGION)(?:\s|$)/u;
const timestamp = /^(?:(\d+):)?([0-5]?\d):([0-5]\d)(?:[.,](\d{1,3}))?$/u;
const timingLike = /^\d+:\d[^\n]*?(?:-->|->|→)/u;

function seconds(value: string) {
  const match = timestamp.exec(value);
  if (!match) return NaN;
  const [, hours, minutes, seconds, fraction] = match;
  return Number(hours ?? 0) * 3600 + Number(minutes) * 60 + Number(seconds) + Number("0." + (fraction ?? "0"));
}

function validTiming(line: string) {
  const match = /^(\S+?)\s*-->\s*([^\s]+)(?:[ \t].*)?$/u.exec(line);
  return !!match && seconds(match[1]) < seconds(match[2]);
}

function spokenText(fragment: string) {
  const tree = parseFragment(fragment.replace(/<\d+:[\d:]+[.,]\d+>/gu, "").replace(/\{\\[^}]*\}/gu, ""));
  const nodes: DefaultTreeAdapterTypes.Node[] = [tree];
  let text = "";
  for (let node = nodes.pop(); node; node = nodes.pop()) {
    if ("value" in node) text += node.value;
    else if ("tagName" in node && ["rt", "script", "style", "template"].includes(node.tagName)) continue;
    else if ("tagName" in node && node.tagName === "br") text += " ";
    else if ("childNodes" in node) {
      for (let i = node.childNodes.length - 1; i >= 0; i--) nodes.push(node.childNodes[i]);
    }
  }
  return text.replace(/\[[^\]]*\]|【[^】]*】/gu, " ").replace(/\s+/gu, " ").trim();
}

function cueUtterances(lines: string[]) {
  // A wrapped line belongs to the same utterance. A new named voice or dialogue dash starts another.
  const parts = lines.join("\n").replace(/<v(?:\.[^ >]+)*\s+[^>]*>/giu, "\n— ")
    .split(/(?:^|\n)\s*[-–—]\s*|\n(?=\s*[\p{Lu}][\p{L}'’.-]*(?:\s+(?:[\p{Lu}][\p{L}'’.-]*|\d+)){0,2}:\s)/u);
  return parts.map(part => spokenText(part).replace(/^[\p{Lu}][\p{L}'’.-]*(?:\s+(?:[\p{Lu}][\p{L}'’.-]*|\d+)){0,2}:\s+/u, "").trim())
    .filter(text => /[\p{L}\p{N}]/u.test(text));
}

function metadata(lines: string[]): AssistantImportSource {
  const source: AssistantImportSource = { kind: "subtitles" };
  const headerLines = lines.join("\n").split(/\n{2,}/u)
    .filter(block => !ignoredBlock.test(block))
    .flatMap(block => block.split("\n"));
  for (const raw of headerLines) {
    const line = raw.replace(/^WEBVTT(?:\s*[-–—]\s*|\s+)/u, "").trim();
    const title = /^(?:Title|Titel|Название|Назва)\s*:\s*(.+)$/iu.exec(line)?.[1];
    if (title && !source.title && title.length <= 200) source.title = title.trim();
    const platform = /^(?:Source|Platform|Bron|Источник|Платформа|Джерело)\s*:\s*(.+)$/iu.exec(line)?.[1] ?? "";
    if (/^YouTube(?:\s|$)/iu.test(platform) || /^https?:\/\/(?:(?:www|m)\.)?(?:youtube\.com|youtu\.be)\//iu.test(platform) ||
      /^(?:(?:extract|import|pick).*?\b)?(?:these )?subtitles? (?:from|on) YouTube(?:\s|[.:,]|$)/iu.test(line) ||
      /^(?:(?:извлеки|выбери|импортируй|обери|витягни).*? )?субтитр(?:ы|и|ов|ів) (?:с|из|з|із) YouTube(?:\s|[.:,]|$)/iu.test(line) ||
      /^(?:(?:haal|kies|importeer).*? )?ondertitels van YouTube(?:\s|[.:,]|$)/iu.test(line)) source.platform = "youtube";
  }
  return source;
}

export function subtitleImport(question: string): { utterances: string[]; source: AssistantImportSource } | null {
  const lines = question.trim().replace(/^\uFEFF/u, "").split(/\r\n?|\n/u).map(line => line.trim());
  if (!looksLikeSubtitles(question)) return null;
  const firstTiming = lines.findIndex(line => timingLike.test(line));
  const source = metadata(lines.slice(0, firstTiming < 0 ? lines.length : firstTiming));
  const utterances: string[] = [];
  for (const block of lines.join("\n").split(/\n{2,}/u)) {
    const items = block.split("\n");
    if (ignoredBlock.test(items[0])) continue;
    let payload: string[] | null = null;
    for (const [index, line] of items.entries()) {
      if (timingLike.test(line)) {
        if (payload) utterances.push(...cueUtterances(payload));
        payload = validTiming(line) ? [] : null;
      } else if (payload && !(/^\d+$/u.test(line) && timingLike.test(items[index + 1] ?? ""))) {
        payload.push(line);
      }
    }
    if (payload) utterances.push(...cueUtterances(payload));
  }
  return { utterances, source };
}
