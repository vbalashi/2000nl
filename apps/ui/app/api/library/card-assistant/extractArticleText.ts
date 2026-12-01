import { parse, type DefaultTreeAdapterTypes } from "parse5";

type Element = DefaultTreeAdapterTypes.Element;
type Node = DefaultTreeAdapterTypes.Node;
type Region = { priority: number; paragraphs: string[]; length: number };

const outputLimit = 8000;
const ignoredTags = new Set("head script style template noscript nav header footer aside form dialog button input select textarea iframe object embed svg math canvas audio video figure table dl menu h1 h2 h3 h4 h5 h6 pre code".split(" "));
const textBlocks = new Set("body article main section div p blockquote address br hr ul ol li".split(" "));
const noise = /(?:^|[\s_-])(?:nav(?:igation)?|menu|breadcrumbs?|sidebar|footer|comments?|related|recommendations?|share|sharing|social|newsletter|feedback|survey|cookie|advert(?:isement|ising)?|ads?|hidden|sr-only|visually-hidden)(?:$|[\s_-])/i;
const cmsBody = /(?:^|\s)(?:entry-content|post-content|article(?:[-_](?:body|content)|Body)|story[-_](?:body|content)|mw-parser-output|wp-block-post-content)(?:\s|$)/i;
const hasSentence = /[.!?…。！？؟।]/u;

function attr(element: Element, name: string) {
  return element.attrs.find(attribute => attribute.name === name)?.value;
}

function hiddenOrChrome(element: Element, labels: string) {
  return ignoredTags.has(element.tagName) || attr(element, "hidden") !== undefined || attr(element, "inert") !== undefined ||
    attr(element, "aria-hidden")?.trim().toLowerCase() === "true" ||
    /^(?:navigation|banner|contentinfo|complementary|menu|menubar|dialog|search)$/i.test(attr(element, "role") ?? "") ||
    /(?:^|;)\s*(?:display\s*:\s*none|visibility\s*:\s*(?:hidden|collapse)|content-visibility\s*:\s*hidden)\b/i.test(attr(element, "style") ?? "") ||
    noise.test(labels);
}

function regionPriority(element: Element, labels: string) {
  if (attr(element, "itemprop")?.split(/\s+/).includes("articleBody") || cmsBody.test(labels)) return 3;
  if (element.tagName === "article" || attr(element, "role") === "article") return 2;
  if (element.tagName === "main" || attr(element, "role") === "main") return 1;
  return 0;
}

export function extractArticle(html: string): {text:string;title?:string} {
  let title: string | undefined;
  const regions: Region[] = [];
  function newRegion(priority: number) {
    const region: Region = {priority, paragraphs: [], length: 0};
    regions.push(region);
    return region;
  }
  let fragments: string[] = [];
  let linked = 0;
  let rawLength = 0;
  function flush(region: Region, listIntro?: boolean) {
    const text = fragments.join("").replace(/\s+/gu, " ").trim();
    const mostlyLinks = linked > rawLength * 0.5;
    fragments = [];
    linked = rawLength = 0;
    if (mostlyLinks) return;
    // A prose lead ending in a colon introduces fragments that can be very short.
    const prose = hasSentence.test(text) || text.endsWith(":");
    const listClause = listIntro || (listIntro === false && text.endsWith(";"));
    if (!prose && !listClause) return;
    const words = text.match(/[\p{L}\p{M}]+/gu)?.length ?? 0;
    const cjk = text.match(/[\p{sc=Han}\p{sc=Hiragana}\p{sc=Katakana}]/gu)?.length ?? 0;
    if (words < (listIntro ? 2 : 4) && cjk < 12) return;
    region.paragraphs.push(text);
    region.length += text.length;
  }

  function visit(node: Node, region: Region, inLink: boolean, depth: number, listIntro?: boolean) {
    if (depth > 160) return;
    if ("value" in node) {
      fragments.push(node.value);
      const length = node.value.replace(/\s/gu, "").length;
      rawLength += length;
      if (inLink) linked += length;
      return;
    }
    if (!("childNodes" in node)) return;
    let block = false;
    if ("tagName" in node) {
      const labels = [attr(node, "class"), attr(node, "id")].filter(Boolean).join(" ");
      if (node.tagName === "head") {
        const element = node.childNodes.find(child=>"tagName" in child && child.tagName==="title");
        if (element && "childNodes" in element) {
          const value=element.childNodes.map(child=>"value" in child ? child.value : "").join("").replace(/\s+/gu," ").trim();
          if (value) title=value.slice(0,200);
        }
      }
      if (hiddenOrChrome(node, labels)) return;
      const priority = regionPriority(node, labels);
      block = textBlocks.has(node.tagName) || priority > 0;
      if (block) flush(region, listIntro);
      if (node.tagName === "ul" || node.tagName === "ol") {
        listIntro = region.paragraphs.at(-1)?.endsWith(":") ?? false;
      }
      if (priority >= region.priority && priority > 0) region = newRegion(priority);
      inLink ||= node.tagName === "a";
    }
    for (const child of node.childNodes) visit(child, region, inLink, depth + 1, listIntro);
    if (block) flush(region, listIntro);
  }

  visit(parse(html), newRegion(0), false, 0);
  const candidates = regions.filter(region => region.length >= 50 &&
    (region.priority > 0 || region.paragraphs.length >= 2 || region.length >= 110));
  candidates.sort((left, right) => right.priority - left.priority || right.length - left.length);
  const article = candidates[0];
  if (!article) return {text:""};
  const result = article.paragraphs.join("\n\n");
  if (result.length <= outputLimit) return {text:result,title};
  const prefix = result.slice(0, outputLimit);
  const end = Math.max(...Array.from(prefix.matchAll(/[.!?…。！？؟।](?=\s|$)|[。！？]/gu), match => match.index + 1), 0);
  return {text:prefix.slice(0,end),title};
}

export function extractArticleText(html: string): string {
  return extractArticle(html).text;
}
