import { expect, it } from "vitest";
import { extractArticle, extractArticleText } from "@/app/api/library/card-assistant/extractArticleText";

const first = "De veerboot vertrekt vroeg in de ochtend vanaf de oude kade.";
const second = "Op het water zien we vogels en vissers aan het werk.";
const chrome = "Visit our other pages for the latest news and information.";

it("takes the article’s visible prose, decodes entities and preserves inline text and paragraph breaks", () => {
  const html = `<main><p>${chrome}</p><article><header><p>${chrome}</p></header>
    <p>De <b>veerboot</b> vertrekt vroeg in de ochtend vanaf de oude kade.
    <p>Vissers &amp; vogels zwemmen in het water.</article></main>`;
  expect(extractArticleText(html)).toBe(first + "\n\nVissers & vogels zwemmen in het water.");
});

it.each(['itemprop="articleBody"', 'class="wp-block-post-content"', 'class="entry-content"'])(
  "finds a CMS body (%s) and excludes links, chrome, metadata and hidden text", marker => {
    const html = `<main><p>${chrome}</p><div ${marker}><section><p>${first}</p>
      <aside><p>${chrome}</p></aside><div role="navigation"><p>${chrome}</p></div>
      <p hidden>${chrome}</p><p style="display: none !important">${chrome}</p>
      <p aria-hidden="true">${chrome}</p><div class="related-posts"><p>${chrome}</p></div>
      <ul><li><a href="/news">${chrome}</a></li></ul><p><a>${chrome}</a></p><script>throw new Error('test')</script>
      <style>body{display:none}</style><noscript>${chrome}</noscript><template><p>${chrome}</p></template>
      <p>${second}</p></section></div><footer><p>${chrome}</p></footer></main>`;
    expect(extractArticleText(html)).toBe(first + "\n\n" + second);
  },
);

it("reads ordinary page sections without a semantic wrapper", () => {
  expect(extractArticleText(`<div><section>${first}</section><div>${second}</div></div>`)).toBe(first + "\n\n" + second);
});

it("returns empty text for navigation, search results, headings and too-short content", () => {
  expect(extractArticleText(`<nav><p>${first}</p></nav><h1>${first}</h1>
    <p><a href="/news">${second}</a></p><article><p>Hallo wereld.</p></article>`)).toBe("");
});

it("stops at a complete sentence within the output limit", () => {
  const text = extractArticleText(`<article><p>${(first + " ").repeat(200)}</p></article>`);
  expect(text.length).toBeLessThanOrEqual(8000);
  expect(text.length).toBeGreaterThan(7000);
  expect(text.endsWith(first)).toBe(true);
});

it("keeps a list introduced by prose, including short clauses, and excludes linked menus and feedback", () => {
  const lead = "De medewerkers vertellen welke spullen je mee moet nemen:";
  const html = `<main><p>${first}</p><p>${lead}</p>
    <ul><li>genoeg water voor de reis;</li><li>een broodje.</li></ul>
    <ul><li><a href="/">Meer over de reis.</a></li><li><a href="/contact">Contact</a></li></ul>
    <div class="feedback-bar"><p>Heeft deze informatie u geholpen?</p></div></main>`;
  expect(extractArticleText(html)).toBe([first, lead, "genoeg water voor de reis;", "een broodje."].join("\n\n"));
});


it("returns the document title separately from the article body",()=>{
  const html='<html><head><title>Cycling &amp; walking</title></head><body><main><p>'+first+'</p></main></body></html>';
  expect(extractArticle(html)).toEqual({title:"Cycling & walking",text:first});
});
