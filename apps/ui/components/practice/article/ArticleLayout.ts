import { createContext } from "react";

export const relationKey = (entryId: string, groupId: string) => JSON.stringify([entryId, groupId]);

export const emptyDefinitions: ReadonlyMap<string, string> = new Map();
export const RelationDefinitions = createContext<ReadonlyMap<string, string>>(emptyDefinitions);
