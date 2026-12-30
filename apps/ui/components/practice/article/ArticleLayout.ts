import { createContext } from "react";

export const relationKey = (entryId: string, groupId: string) => JSON.stringify([entryId, groupId]);

export const emptyDefinitions: ReadonlyMap<string, string> = new Map();
export const RelationDefinitions = createContext<ReadonlyMap<string, string>>(emptyDefinitions);

// Display hints only. Follow actions always use the complete resolved target.
export const RelationOrdinals = createContext<ReadonlyMap<string, number>>(new Map());
