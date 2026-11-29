import React, { Fragment, type ReactNode } from "react";

/** Keep markup in the caller while the localized template controls word order. */
export function formatRichMessage(template: string, variables: Record<string, ReactNode>) {
  return template.split(/(\{[a-zA-Z]+\})/g).map((part, index) => {
    const key = /^\{([a-zA-Z]+)\}$/.exec(part)?.[1];
    return <Fragment key={index}>{key ? variables[key] : part}</Fragment>;
  });
}
