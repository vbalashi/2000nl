export const assistantSubtitleQuestionLimit = 128000;
export const assistantSubtitleTextLimit = 48000;

export function looksLikeSubtitles(raw: string): boolean {
  return /^[\t \uFEFF]*WEBVTT(?:[ \t]|\r?$)/imu.test(raw) ||
    /^[\t ]*\d+:\d[^\r\n]*?(?:-->|->|→)/mu.test(raw) ||
    /^[\t ]*\d+[\t ]*\r?\n[^\r\n]*-->/mu.test(raw) ||
    /^(?:извлеки|импортируй|выбери|import|extract|pick|імпортуй|витягни|haal|selecteer)[^\r\n]{0,180}(?:субтитр|subtitle|ondertitel|\bSRT\b|\bWebVTT\b)[^\r\n]{0,80}(?::|\r?\n)/iu.test(raw.trimStart());
}
