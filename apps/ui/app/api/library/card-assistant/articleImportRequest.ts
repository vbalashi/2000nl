// A link in a vocabulary question, note or feedback report is just text.
// Fetch only a lone HTTP(S) URL or a command explicitly asking to import the linked material.
const importCommands = [
  /^(?:пожалуйста,?\s*)?(?:импортируй(?:те)?|(?:извлеки|извлеките|выбери|выберите|подбери|подберите|выпиши|найди|возьми|дай выбрать|добавь)\s+(?:мне\s+)?(?:слова|лексику|выражения)|(?:сделай|создай|подготовь)\s+(?:личные\s+)?карточки)(?:\s+(?:(?:из|с|со|в|на|по)\s+)?(?:этой?\s+|этого\s+|следующей\s+)?(?:стать[ияеи]|страниц[аеуы]|ссылк[аеуи]|текст[ау]?|материала|сайта)|\s+для (?:моих )?(?:личных )?карточек)*(?:\s+(?:из|с|со|по))?$/iu,
  /^(?:(?:please|can you|could you)\s+)?(?:import(?:\s+(?:words|vocabulary|cards))?|(?:extract|select|pick|find|choose)\s+(?:vocabulary|words|phrases)(?:\s+for (?:my |personal )?(?:cards|flashcards))?|(?:create|make|prepare)\s+(?:flashcards|cards))(?:\s+(?:from|at|in))?(?:\s+(?:this|the|that))?(?:\s+(?:article|link|page|webpage|website|text))?$/iu,
  /^(?:будь ласка,?\s*)?(?:імпортуй(?:те)?|(?:витягни|випиши|обери|вибери|знайди|підбери)\s+(?:слова|лексику)|(?:створи|зроби)\s+картки)(?:\s+(?:(?:з|із|зі|за|на)\s+)?(?:цієї\s+|цим\s+)?(?:статті|сторінки|посиланням|посилання|тексту))*$/iu,
  /^(?:(?:kun je|kunt u)\s+)?(?:importeer(?:\s+(?:woorden|woordenschat|kaartjes))?|(?:haal|kies|zoek|selecteer)\s+(?:woorden|woordenschat)|maak\s+(?:kaartjes|flashcards))(?:\s+(?:uit|van|op))?(?:\s+(?:dit|deze|het|de))?(?:\s+(?:artikel|tekst|pagina|link|website))?$/iu,
];

export function articleImportRequest(question: string): {url: string | null} | null {
  const request = question.trim();
  if (/^www\.[^/\s?#<>"]+\.[^/\s?#<>"]+(?:[/?#][^\s<>"]*)?$/iu.test(request)) return {url:"https://"+request};
  const links = [...request.matchAll(/https?:\/\/[^\s<>"«»“”]+/giu)];
  if (!links.length) return null;
  const command = request.replace(/<?https?:\/\/[^\s<>"«»“”]+>?/giu, " ").trim().replace(/^[\s:—–-]+|[\s.:,!?—–-]+$/gu, "").trim();
  if (command && !importCommands.some(pattern => pattern.test(command))) return null;
  if (links.length !== 1) return {url:null};
  const url = links[0][0];
  return {url:command ? url.replace(/[.,;!]$/u,"") : url};
}


export function articleSourceUrl(input: string): string | undefined {
  const url = new URL(input);
  if (!["http:","https:"].includes(url.protocol) || url.username || url.password) return undefined;
  // Dropping an article ID or another functional query could point at a different page.
  if ([...url.searchParams.keys()].some(key=>!/^utm_|^(?:gclid|fbclid)$/iu.test(key))) return undefined;
  url.search="";
  url.hash="";
  return url.href;
}
