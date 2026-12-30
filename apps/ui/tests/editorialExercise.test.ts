import { expect, test } from "vitest";
import {parseEditorialExercise, trainingListOption} from "@/lib/collections/editorialExercise";

test("loads a complete exercise only from a curated non-starter list", () => {
  const row = {id:"test",name:"Field notes",type:"curated" as const,description:"C2 · Science · Reading\r\n\r\nStudy the text.\r\n\r\nWhat changed?"};
  expect(trainingListOption(row).exercise).toEqual({level:"C2",goal:"Science",skill:"Reading",task:"Study the text.",check:"What changed?"});
  expect(trainingListOption({...row,type:"user"})).not.toHaveProperty("exercise");
  expect(trainingListOption({...row,is_starter:true})).not.toHaveProperty("exercise");
});

test.each(["B2 · Travel","KNM · 1","B2 · Arts · Writing\n\nWrite.","B1 ·  · Speaking\n\nTalk\n\nWhy?", "B1 · Food · Review\n\nPrompt\n\nCheck"])("keeps other descriptions unstructured: %s", value => {
  expect(parseEditorialExercise(value)).toBeNull();
});
