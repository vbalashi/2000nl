// Elided articles attach to the noun in both display and plain text.
export function articleSeparator(article: string): string {
  return /['’]$/.test(article) ? "" : " ";
}

export function headwordWithArticle(article: string | null | undefined, headword: string): string {
  return article ? article + articleSeparator(article) + headword : headword;
}

// Legacy search rows store either a grammatical gender label or the actual article.
export function searchResultArticle(language: string, gender?: string | null): string | null {
  if (!gender) return null;
  if (language === "fr") return /^(le|la|les|l['’])$/.test(gender) ? gender : null;
  if (language === "de") return /^(der|die|das)$/.test(gender) ? gender : null;
  if (language === "es") return /^(el|la|los|las)$/.test(gender) ? gender : null;
  return gender === "de" || gender === "het" ? gender : null;
}
