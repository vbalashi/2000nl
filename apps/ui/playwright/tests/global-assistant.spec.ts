import { expect, test, type Route } from "@playwright/test";
import { financeEntry, furnitureEntry, multiSenseBankGroup } from "../../tests/platformV2LibraryFixture";
import type { SavedTraining, TrainingSetupsSnapshot } from "../../lib/training/setups/model";
import { setupAuthenticatedTrainingAttributionPage } from "../support/trainingAttributionHarness";

const userId = "b764ef14-55c7-47ab-b691-8a962fccdfa0";
const seatId = "68100000-0000-4000-8000-000000000001";
const bankId = "68100000-0000-4000-8000-000000000002";
const entries = [furnitureEntry, financeEntry].map((entry, index) => {
  const entryId = index === 0 ? seatId : bankId;
  return { ...entry, entryId, translation: entry.translation && { ...entry.translation, entryId } };
});
const sourceHits = entries.map(entry => ({
  word: "bank", dictionary: "Example Dictionary", dictionaryId: "example",
  entryId: entry.entryId, definition: entry.contentNodes[0].text,
}));

for (const width of [1240, 390]) {
  test(`Global chat follows the selected meaning and saves its note at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.emulateMedia({ reducedMotion: width > 700 ? "no-preference" : "reduce" });
    const questions: { question: string; word: string; definition: string; screenContext?: { entryId?: string } }[] = [];
    const savedSelections: string[][] = [];
    await page.route("**/api/library/card-assistant/collection", route => {
      const body = route.request().postDataJSON();
      expect(body.name).toBe("Seats");
      savedSelections.push(body.entryIds);
      return route.fulfill({ json:{ collectionId:bankId } });
    });
    let failCardPreparation = false;
    let finishReply: (() => void) | undefined;
    const longAnswer = "First line of the long answer.\n" + "More explanation.\n".repeat(75);
    await page.route("**/api/library/card-assistant", async route => {
      if (route.request().method() === "GET") return route.fulfill({ json: { userId, allowed: true } });
      const body = route.request().postDataJSON();
      questions.push(body);
      if (body.question === "Can you add this word to my training?" && body.intent === "global-request") {
        return route.fulfill({ json: { mode: "provider", outOfScope: true, suggestions: [],
          message: "This training action is unavailable in chat. Open Training to review your settings." } });
      }
      if (body.question === "Why did my training fail?") {
        expect(body.trainingScreen).toMatchObject({studying:0, dueNow:0, newAvailable:1, sessionPlanned:1,
          sessionCompleted:0, error:"A card was selected, but its content could not be loaded."});
        return route.fulfill({json:{mode:"provider",message:"Try preparing the selected card again.",suggestions:[]}});
      }
      if (body.question.startsWith("Find my collection")) {
        const empty = body.question.endsWith("Missing");
        return route.fulfill({ json: { mode: "collectionSearch", message: empty ? "No matching collections" : "Matching collections",
          suggestions: [], collections: empty ? [] : [
            {id:seatId,name:"Practice",ownership:"received",itemCount:4},
            {id:bankId,name:"Practice",ownership:"owned",itemCount:1},
          ] } });
      }
      if (body.question === "Make a training from my choice") {
        expect(body.savedCollectionName).toBe("Practice");
        return route.fulfill({json:{mode:"training",message:"Review the settings.",suggestions:[]}});
      }
      if (body.question === "Make a training from that collection") {
        expect(body.savedCollectionName).toBe("Seats");
        return route.fulfill({ json:{ mode:"training",message:"Review the settings in the editor.",suggestions:[] } });
      }
      if (body.question === "Make a collection from those") {
        const ready = body.progressSelectionSize > 0;
        return route.fulfill({json:{mode:"collection",message:ready ? "Review this collection" : "No cards to collect",
          outOfScope:!ready,suggestions:[] }});
      }
      if (body.question === "Which cards have I never practised?" || body.question === "Check again") {
        const empty = body.question === "Check again";
        return route.fulfill({ json: { mode: "progress", suggestions: [], sources: empty ? [] : [sourceHits[0]],
          message: empty ? "No meanings without a rated attempt were found in your current selection." : "Your unpractised meanings" } });
      }
      const isSearch = body.question === "Find two meanings of bank";
      const long = body.question === "Explain in detail";
      if (long) await new Promise<void>(resolve => { finishReply = resolve; });
      return route.fulfill({ json: {
        mode: "provider", message: isSearch ? "Two dictionary entries." : long ? longAnswer : "Translation clarified.",
        ...(body.question === "Save this note: a comfortable seat" ? { noteDraft: "a comfortable seat" } : {}),
        ...(body.question === "What is the translation here?" ? { offerNote: true } : {}),
        ...(body.question === "Could you add an example?" ? { exampleDraft: "We zitten samen op de bank." } : {}),
        sources: isSearch ? sourceHits : [], suggestions: [],
      } });
    });
    let rejectNoteWrite = false;
    let loseNoteResponse = false;
    let noteWrites = 0;
    const notes = new Map<string, { revision: string; notes: string | null }>();
    await page.route("**/api/library/entries/*/note", async route => {
      const entryId = new URL(route.request().url()).pathname.split("/").at(-2)!;
      let note = notes.get(entryId) ?? { revision: "0", notes: null };
      if (route.request().method() === "PUT") {
        noteWrites++;
        if (rejectNoteWrite) return route.fulfill({ status: 503, json: { error: "sharing_writes_disabled" } });
        const command = route.request().postDataJSON();
        if (command.expectedRevision !== note.revision) return route.fulfill({ status: 409 });
        note = { revision: String(Number(note.revision) + 1), notes: command.notes };
        notes.set(entryId, note);
        if (loseNoteResponse) return route.abort("connectionreset");
      }
      return route.fulfill({ json: { entryId, ...note } });
    });
    await setupAuthenticatedTrainingAttributionPage(page, 0, {
      userId, visualProfile: "answer", useUuidSessionId: true,
      newCollectionEntry: {id:seatId, headword:"bank", definition:sourceHits[0].definition},
      settingsOverrides: { preferences: { onboardingCompleted: true, onboardingLanguage: "en" } },
    });
    await page.route("**/rpc/get_available_word_lists", route => {
      if (!savedSelections.length || route.request().postDataJSON().p_list_type !== "user") return route.fallback();
      return route.fulfill({ json:[{ id:bankId, name:"Seats", language_code:"nl", user_word_list_items:[{count:1}] }] });
    });
    let browsedCollection: string | undefined;
    let releaseArticle: (() => void) | undefined;
    let pendingRead: Promise<void> | undefined;
    async function lookup(route: Route) {
      if (route.request().postDataJSON()?.intent === "training-review") {
        if (failCardPreparation) return route.fulfill({status:503,json:{error:"unavailable"}});
        return route.fallback();
      }
      if (pendingRead) await pendingRead;
      const body = route.request().postDataJSON();
      if (body.material?.kind === "collection") browsedCollection = body.material.id;
      return route.fulfill({ json: {
        contractVersion: "platform-lookup-v2", query: body.query ?? "", request: { contentLanguageCode: body.contentLanguageCode ?? body.languageCode, translationTargetLanguageCode: body.translationTargetLanguageCode ?? null, cardTypeId: "word-to-definition", intent: "dictionary-lookup" },
        groups: [{ ...multiSenseBankGroup, entries }], page: { selectedTierComplete: true, nextGroupCursor: null },
        librarySearch: { totalGroups: 1, totalMeanings: 2, matchingEntryIds: [seatId, bankId] },
      } });
    }
    await page.route("**/api/platform/v2/lookup", lookup);
    await page.route("**/api/library/search", lookup);
    await page.route("**/api/library/articles", lookup);
    await page.route("**/api/library/category-search", route => route.fulfill({ json: { groups: [{
      id: route.request().postDataJSON().group, total: 2, wordGroupCount: 1,
      items: sourceHits.map(hit => ({ resultKey: hit.entryId, headwordGroupId: multiSenseBankGroup.headwordGroupId,
        entry: { id: hit.entryId, headword: hit.word, languageCode: "nl" } })),
      page: { hasMore: false, nextCursor: null },
    }] } }));
    await page.getByRole("button", { name: "Statistics", exact: true }).click();
    const trigger = page.locator('[data-tour="global-assistant"]');
    const panel = page.locator("#global-assistant-panel");
    await trigger.click();
    await expect(panel).toBeVisible();
    if (width > 700) {
      expect(await panel.evaluate(node => getComputedStyle(node).transitionDuration)).toContain("0.38s");
    }
    const composer = panel.getByRole("textbox", { name: "Message to the assistant" });
    async function ask(question: string) {
      await composer.fill(question);
      await expect(panel.getByRole("button", { name: "Send", exact: true })).toBeEnabled();
      await composer.press("Enter");
      await expect.poll(() => questions.at(-1)?.question).toBe(question);
    }
    await ask("Find two meanings of bank");
    async function selectMeaning(index: number) {
      const checkPending = width > 700 && index === 1;
      if (checkPending) pendingRead = new Promise(resolve => { releaseArticle = resolve; });
      await panel.getByRole("button", { name: "bank", exact: true }).nth(index).click();
      if (checkPending) {
        try {
          await expect(panel.getByRole("status").filter({ hasText: /loading/i })).toBeVisible();
          await composer.fill("What is the translation here?");
          await expect(panel.getByRole("button", { name: "Send", exact: true })).toBeDisabled();
          await composer.press("Enter");
          await expect(composer).toHaveValue("What is the translation here?");
          expect(questions).toHaveLength(1);
        } finally {
          releaseArticle?.();
          pendingRead = undefined;
        }
      }
      if (width <= 700) {
        await expect(page.getByTestId("library-sense-card-group")).toBeVisible();
        await trigger.click();
      }
      await expect(panel.getByText(`bank · Meaning ${index + 1} · ${sourceHits[index].definition}`, { exact: true })).toBeVisible();
    }
    await selectMeaning(1);
    await panel.getByRole("button",{name:"Clear history"}).click();
    await expect(panel.getByRole("button",{name:"My note",exact:true})).toHaveCount(0);
    await expect(panel.locator("[data-own-note-editor]")).toHaveCount(0);
    await ask("Find two meanings of bank");
    await ask("What is the translation here?");
    expect(questions.at(-1)).toMatchObject({ definition: sourceHits[1].definition, screenContext: { entryId: bankId, ordinal: 2, translation: financeEntry.translation?.text } });
    const addReply = panel.getByRole("button", { name: "Add reply to my note" });
    if (process.env.NEXT_PUBLIC_COLLECTION_SHARING_ENABLED === "true") {
      await addReply.click();
      const inlineNote = addReply.locator("..").locator("[data-own-note-editor]");
      const reveal = inlineNote.locator("../../..");
      const revealStyle = await reveal.evaluate(node => {
        const style = getComputedStyle(node);
        return { name: style.animationName, duration: parseFloat(style.animationDuration) };
      });
      if (width > 700) expect(revealStyle.duration).toBe(0.36);
      else expect(revealStyle.name).toBe("none");
      await expect(inlineNote.getByRole("textbox"))
        .toHaveValue("Translation clarified.");
    }
    await selectMeaning(0);
    await expect(addReply).toHaveCount(0);
    await ask("What does bank mean here?");
    await ask("Which cards have I never practised?");
    const progressTurn = panel.getByText("Your unpractised meanings").locator("..");
    await expect(progressTurn.getByRole("button", {name:"bank",exact:true})).toBeVisible();
    await ask("Make a collection from those");
    const form = panel.locator("form").filter({has:page.getByRole("textbox",{name:"Collection name"})});
    await expect(form.locator("li")).toHaveText(["bank · " + sourceHits[0].definition]);
    await form.getByRole("textbox").fill("Seats");
    expect(savedSelections).toHaveLength(0);
    await form.getByRole("button",{name:"Create",exact:true}).click();
    await expect(panel.getByRole("button",{name:"Open collection · Seats"})).toBeVisible();
    await ask("Make a collection from those");
    await expect(panel.getByRole("textbox",{name:"Collection name"})).toHaveCount(0);
    expect(savedSelections).toEqual([[seatId]]);
    const trainingEnabled = await page.locator('[data-training-today-setup="enabled"]').count() > 0;
    if (process.env.NEXT_PUBLIC_TRAINING_TODAY_SETUP_V1 === "true") expect(trainingEnabled).toBe(true);
    if (trainingEnabled) await ask("Make a training from that collection");
    await ask("Check again");
    await expect(panel.getByText("No meanings without a rated attempt were found in your current selection.")).toBeVisible();
    await ask("Make a collection from those");
    await expect(panel.getByText("No cards to collect")).toBeVisible();
    await expect(panel.getByRole("textbox",{name:"Collection name"})).toHaveCount(0);
    await ask("Can you add this word to my training?");
    await expect(panel.getByText("This training action is unavailable in chat.", { exact: false })).toBeVisible();
    await ask("Почему здесь переводится как диван?");
    expect(questions.at(-1)).toMatchObject({ intent: "global-request", word: "bank",
      definition: sourceHits[0].definition, screenContext: { entryId: seatId, ordinal: 1 } });
    await page.evaluate(() => {
      Object.defineProperty(navigator, "clipboard", { configurable: true, value: {
        writeText: async (text: string) => { sessionStorage.setItem("copied-example", text); },
      } });
    });
    await ask("Could you add an example?");
    await expect(panel.getByText("We zitten samen op de bank.", { exact: true })).toBeVisible();
    await expect(addReply).toHaveCount(0);
    await expect(panel.getByText("This dictionary entry is read-only.", { exact: false })).toBeVisible();
    if (process.env.NEXT_PUBLIC_INDEPENDENT_ENTRY_COPY_ENABLED === "true") {
      let requestedCopy = false;
      await page.route("**/api/library/entry-copies?**", route => {
        requestedCopy = new URL(route.request().url()).searchParams.get("sourceEntryId") === seatId;
        return route.fulfill({ json: {
          sourceEntryId: seatId, revision: "a".repeat(64), headword: "bank",
          languageCode: "nl", sourceDictionaryName: "Example Dictionary", meaningCount: 2,
        } });
      });
      await panel.getByRole("button", { name: "Copy to my dictionary", exact: true }).click();
      const dialog = page.getByRole("dialog", { name: "Copy “bank”?" });
      await expect(dialog).toBeVisible();
      await expect.poll(() => requestedCopy).toBe(true);
      await expect(dialog.getByRole("button", { name: "Copy", exact: true })).toBeEnabled();
      await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
    }
    if (process.env.NEXT_PUBLIC_COLLECTION_SHARING_ENABLED === "true") {
      await panel.getByRole("button", { name: "Add example to my note", exact: true }).click();
      const note = panel.locator("[data-own-note-editor]");
      await expect(note.getByRole("textbox")).toHaveValue("We zitten samen op de bank.");
      await note.getByRole("button", { name: "Save", exact: true }).click();
      await expect.poll(() => notes.get(seatId)?.notes).toBe("We zitten samen op de bank.");
      await expect(panel.getByRole("button", { name: "Add example to my note", exact: true })).toHaveCount(0);
      await expect(panel.getByRole("status").filter({ hasText: "My note · Saved" })).toBeVisible();
      if (width <= 700) await trigger.click();
      const article = page.getByTestId(`library-sense-card-${seatId}`);
      await expect(article.getByText("We zitten samen op de bank.", { exact: true })).toBeVisible();
      if (width <= 700) await trigger.click();

    }
    await panel.getByRole("button", { name: "Example · Copy", exact: true }).click();
    expect(await page.evaluate(() => sessionStorage.getItem("copied-example"))).toBe("We zitten samen op de bank.");
    await ask("And what does it mean here?");
    expect(questions.at(-1)).toMatchObject({ definition: sourceHits[0].definition, screenContext: { entryId: seatId, ordinal: 1, translation: furnitureEntry.translation?.text } });
    if (process.env.NEXT_PUBLIC_COLLECTION_SHARING_ENABLED === "true") {
      await ask("Save this note: a comfortable seat");
      const editor = panel.locator("[data-own-note-editor]");
      await expect(editor.getByRole("textbox")).toHaveValue("We zitten samen op de bank.\n\na comfortable seat");
      await expect(panel.getByRole("log").locator("[data-own-note-editor]")).toHaveCount(1);
      const text = "A bank can be a piece of furniture.";
      await editor.getByRole("textbox").fill(text);
      rejectNoteWrite = true;
      await editor.getByRole("button", { name: "Save", exact: true }).click();
      await expect(editor.getByRole("alert")).toContainText("Saving notes is temporarily turned off.");
      await expect(editor.getByRole("textbox")).toBeEnabled();
      await expect(editor.getByRole("textbox")).toHaveValue(text);
      expect(notes.get(seatId)?.notes).toBe("We zitten samen op de bank.");
      rejectNoteWrite = false;
      loseNoteResponse = true;
      await editor.getByRole("button", { name: "Save", exact: true }).click();
      await expect(editor.getByRole("alert")).toBeVisible();
      await expect(editor.getByRole("textbox")).toHaveValue(text);
      await editor.getByRole("button", { name: /check/i }).click();
      await expect.poll(() => notes.get(seatId)?.notes).toBe(text);
      expect(notes.has(bankId)).toBe(false);
      await expect(editor).toHaveCount(0);
      expect(noteWrites).toBe(3);
    } else {
      await expect(panel.locator("[data-global-note]")).toHaveCount(0);
    }
    await trigger.click();
    await page.getByRole("button", { name: "Statistics", exact: true }).click();
    await trigger.click();
    await expect(panel.locator("[data-global-note]")).toHaveCount(0);
    await expect(addReply).toHaveCount(0);
    await ask("Can you find another word?");
    expect(questions.at(-1)?.screenContext).toBeUndefined();
    await ask("Explain in detail");
    const waiting = panel.getByRole("log").getByRole("status").filter({ hasText: /^Thinking/ });
    await expect(waiting).toHaveCount(1);
    const indicator = await waiting.evaluate(node => {
      const style = getComputedStyle(node);
      return { fill: style.backgroundColor, clip: style.backgroundClip, animation: style.animationName };
    });
    expect(indicator.fill).toBe("rgba(0, 0, 0, 0)");
    if (width > 700) {
      expect(indicator.clip).toBe("text");
      expect(indicator.animation).not.toBe("none");
    } else {
      expect(indicator.animation).toBe("none");
    }
    finishReply?.();
    await expect(waiting).toHaveCount(0);
    await expect(panel.getByText(/^First line of the long answer/)).toBeInViewport();
    const question = panel.getByText("Explain in detail", { exact: true });
    await expect(question).toBeInViewport();
    await expect.poll(async () => {
      const logTop = (await panel.getByRole("log").boundingBox())!.y;
      const questionTop = (await question.boundingBox())!.y;
      return questionTop - logTop;
    }).toBeLessThan(35);
    const send = (await panel.getByRole("button", { name: "Send", exact: true }).boundingBox())!;
    const panelBox = (await panel.boundingBox())!;
    expect(panelBox.y + panelBox.height - (send.y + send.height)).toBeGreaterThan(10);
    await panel.getByRole("button",{name:"Open collection · Seats"}).click();
    await expect.poll(()=>browsedCollection).toBe(bankId);
    if (width <= 700) await expect(panel).not.toBeVisible();
    if (trainingEnabled) {
      if (width <= 700) await trigger.click();
      const trainingCard = panel.getByRole("button", { name: "Create training · Seats" });
      await expect(trainingCard.locator("strong")).toHaveText("Seats");
      await expect(trainingCard.locator("small")).toHaveText("Create training");
      await expect(trainingCard.locator("svg.lucide-play")).toBeVisible();
      await trainingCard.screenshot({path: test.info().outputPath("training-card.png")});
      await trainingCard.click();
      const save = page.getByRole("button",{name:"Save training",exact:true});
      await expect(save).toBeEnabled();
      await save.click();
      const dialog = page.getByRole("dialog");
      await dialog.getByRole("textbox").fill("Seat practice");
      const write = page.waitForRequest(req=>req.url().endsWith("/api/training/setups") && req.method()==="PUT");
      await dialog.getByRole("button",{name:"Save training",exact:true}).click();
      const document = (await write).postDataJSON().document;
      expect(document.trainings.find((item:{name:string})=>item.name==="Seat practice")?.draft)
        .toMatchObject({materialMode:"collection",listValue:"user:"+bankId});
    }
    if (!await panel.isVisible()) await trigger.click();
    await ask("Find my collection Missing");
    await expect(panel.getByText("No matching collections")).toBeVisible();
    await ask("Find my collection Practice");
    const results = panel.getByText("Matching collections", {exact:true}).locator("..");
    await expect(results.getByRole("button", {name:"Open collection · Practice"})).toHaveCount(0);
    await results.getByRole("button", {name:/2 · Personal · 1 meaning/}).click();
    await expect(results.getByRole("button", {pressed:true})).toHaveCount(1);
    browsedCollection = undefined;
    await results.getByRole("button", {name:"Open collection · Practice"}).click();
    await expect.poll(()=>browsedCollection).toBe(bankId);
    if (trainingEnabled) {
      if (!await panel.isVisible()) await trigger.click();
      await ask("Make a training from my choice");
      await panel.getByText("Review the settings.", {exact:true}).locator("..").getByRole("button", {name:"Create training · Practice"}).click();
      await expect(page.getByRole("button", {name:"Save training",exact:true})).toBeEnabled();
      const start = page.getByRole("button", {name:"Start training",exact:true});
      failCardPreparation = true;
      await start.click();
      await expect(page.getByRole("alert").filter({hasText:"A card was selected"})).toBeVisible();
      if (!await panel.isVisible()) await trigger.click();
      await ask("Why did my training fail?");
      await expect(panel.getByText("Try preparing the selected card again.")).toBeVisible();
      if (width <= 700) await trigger.click();
      failCardPreparation = false;
      await page.getByRole("button",{name:"Retry card preparation"}).click();
      await page.getByRole("button",{name:"Continue training"}).click();
      await expect(page.getByTestId("training-sense-card-v2")).toContainText("bank");
    }
  });

  test(`Global chat creates and reopens training from a collection chosen with bank open at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.emulateMedia({ reducedMotion: "reduce" });
    const practiceId = "68100000-0000-4000-8000-000000000003";
    const collections = [
      { id: bankId, name: "First collection", ownership: "owned", itemCount: 1 },
      { id: practiceId, name: "Chosen collection", ownership: "owned", itemCount: 2 },
    ];
    const writes: unknown[] = [];
    page.on("request", request => {
      if (request.url().endsWith("/api/training/setups") && request.method() === "PUT") {
        writes.push(request.postDataJSON().document);
      }
    });
    await setupAuthenticatedTrainingAttributionPage(page, 0, {
      userId, visualProfile: "answer", useUuidSessionId: true,
      settingsOverrides: { preferences: { onboardingCompleted: true, onboardingLanguage: "en" } },
    });
    await page.route("**/rpc/get_available_word_lists", route => {
      if (route.request().postDataJSON().p_list_type !== "user") return route.fallback();
      return route.fulfill({ json: collections.map(({ id, name, itemCount }) => ({
        id, name, language_code: "nl", user_word_list_items: [{ count: itemCount }],
      })) });
    });
    await page.route("**/api/library/card-assistant", route => {
      if (route.request().method() === "GET") return route.fulfill({ json: { userId, allowed: true } });
      const body = route.request().postDataJSON();
      if (body.question === "Find bank") {
        return route.fulfill({ json: { mode: "provider", message: "Bank found", sources: [sourceHits[0]], suggestions: [] } });
      }
      expect(body).toMatchObject({
        question: "Can you create a training for me?", intent: "global-request", canPrepareTraining: true,
        word: "bank", definition: sourceHits[0].definition, screenContext: { entryId: seatId, ordinal: 1 },
      });
      return route.fulfill({ json: { mode: "collectionSearch", message: "Matching collections", collections, suggestions: [] } });
    });
    const group = { ...multiSenseBankGroup, entries };
    const lookup = (route: Route) => route.fulfill({ json: {
      contractVersion: "platform-lookup-v2", query: "",
      request: { contentLanguageCode: "nl", translationTargetLanguageCode: null, cardTypeId: "word-to-definition", intent: "dictionary-lookup" },
      groups: [group], page: { selectedTierComplete: true, nextGroupCursor: null },
    } });
    await page.route("**/api/library/articles", lookup);
    await page.route("**/api/platform/v2/lookup", lookup);
    await page.route("**/api/library/category-search", route => route.fulfill({ json: { groups: [] } }));

    await expect(page.locator('[data-training-today-setup="enabled"]')).toBeAttached();
    await page.getByRole("button", { name: "Statistics", exact: true }).click();
    const trigger = page.locator('[data-tour="global-assistant"]');
    const panel = page.locator("#global-assistant-panel");
    const composer = panel.getByRole("textbox", { name: "Message to the assistant" });
    await trigger.click();
    await composer.fill("Find bank");
    await composer.press("Enter");
    await panel.getByRole("button", { name: "bank", exact: true }).click();
    await expect(page.getByTestId("library-sense-card-group")).toBeVisible();
    if (width <= 700) await trigger.click();
    await expect(panel.getByText(`bank · Meaning 1 · ${sourceHits[0].definition}`, { exact: true })).toBeVisible();

    await composer.fill("Can you create a training for me?");
    await composer.press("Enter");
    const choice = panel.getByRole("button", { name: /2 meanings · Chosen collection/ });
    await expect(choice).toBeVisible();
    await expect(panel.getByRole("button", { name: /^Create training ·/ })).toHaveCount(0);
    await choice.click();
    await expect(choice).toHaveAttribute("aria-pressed", "true");
    await panel.getByRole("button", { name: "Create training · Chosen collection", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Session builder" })).toBeVisible();
    const source = page.getByRole("button", { name: /^Source .*Chosen collection/ });
    await expect(source).toBeVisible();

    await page.getByRole("button", { name: "Save training", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: "Save training" });
    await dialog.getByRole("textbox", { name: "Training name" }).fill("Bank practice");
    expect(writes).toEqual([]);
    const savedResponse = page.waitForResponse(response => response.url().endsWith("/api/training/setups") &&
      response.request().method() === "PUT" && response.ok());
    await dialog.getByRole("button", { name: "Save training", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Bank practice", exact: true })).toBeVisible();
    await savedResponse;
    expect(writes).toEqual([expect.objectContaining({ trainings: [expect.objectContaining({
      name: "Bank practice", languageCode: "nl",
      draft: expect.objectContaining({ materialMode: "collection", listValue: "user:" + practiceId }),
    })] })]);

    await page.reload();
    const saved = page.getByRole("region", { name: "Saved Trainings" });
    await saved.getByRole("button", { name: "Edit Bank practice", exact: true }).click();
    await expect(page.locator('[data-onboarding="builder"]').getByRole("heading", { name: "Bank practice", exact: true })).toBeVisible();
    await expect(source).toBeVisible();
    expect(writes).toHaveLength(1);
  });
  test(`Global chat edits the chosen saved training when names match at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.emulateMedia({ reducedMotion: "reduce" });
    const name = "Bank practice";
    const draft: SavedTraining["draft"] = {
      scenarioId:"understanding", modes:["word-to-definition"], cardFilter:"both",
      listValue:"curated:list-attribution", materialMode:"collection", newReviewRatio:2,
      dateWindow:"all", sourceValue:"all", sessionSize:5,
    };
    const first = { id:"first-bank", name, languageCode:"nl", draft };
    const second = { id:"second-bank", name, languageCode:"nl", draft:{...draft, sessionSize:20} };
    let snapshot: TrainingSetupsSnapshot = {
      revision: 1, starterStatus:"not_applicable",
      document:{schemaVersion:1, mainTrainingId:first.id, trainings:[first, second]},
    };
    const writes: TrainingSetupsSnapshot["document"][] = [];
    await setupAuthenticatedTrainingAttributionPage(page, 0, {
      userId, visualProfile: "answer", useUuidSessionId: true,
      settingsOverrides: { preferences: { onboardingCompleted: true, onboardingLanguage: "en" } },
    });
    await page.route("**/api/training/setups", route => {
      if (route.request().method() === "POST") return route.fulfill({ json:{status:"not_applicable"} });
      if (route.request().method() === "PUT") {
        const { expectedRevision, document } = route.request().postDataJSON();
        expect(expectedRevision).toBe(snapshot.revision);
        writes.push(document);
        snapshot = { ...snapshot, revision:snapshot.revision + 1, document };
      }
      return route.fulfill({ json:snapshot });
    });
    await page.route("**/api/library/card-assistant", route => {
      if (route.request().method() === "GET") return route.fulfill({ json: { userId, allowed: true } });
      expect(route.request().postDataJSON()).toMatchObject({
        question: "Can you edit my Bank practice training?", canPrepareTraining: true, intent: "global-request",
      });
      return route.fulfill({ json:{
        mode:"trainingSearch", message:"Choose a saved training to edit.", suggestions:[],
        trainings:[first, second, {...second, id:"deleted-bank", draft:{...draft, sessionSize:30}}]
          .map(({id, name, languageCode, draft}) => ({id, name, languageCode, sessionSize:draft.sessionSize})),
      } });
    });
    await page.reload();
    await expect(page.getByRole("region", {name:"Saved Trainings"})).toBeVisible();
    await page.getByRole("button", {name:"Statistics", exact:true}).click();
    const trigger = page.locator('[data-tour="global-assistant"]');
    const panel = page.locator("#global-assistant-panel");
    await trigger.click();
    const composer = panel.getByRole("textbox", { name: "Message to the assistant" });
    await composer.fill("Can you edit my Bank practice training?");
    await composer.press("Enter");
    await expect(panel.getByRole("button", {name:/Edit training.*Bank practice/})).toHaveCount(3);
    const builder = page.getByRole("heading", {name:"Session builder"});

    await panel.getByRole("button", {name:/Edit training.*Up to 30.*Bank practice/}).click();
    await expect(page.getByText("No matching saved trainings.", {exact:true})).toBeVisible();
    await expect(builder).toHaveCount(0);
    expect(writes).toEqual([]);

    if (width <= 700) await trigger.click();
    await panel.getByRole("button", {name:/Edit training.*Up to 20.*Bank practice/}).click();
    await expect(builder).toBeVisible();
    await expect(page.getByRole("button", {name:/^Session .*20/})).toBeVisible();
    await page.getByRole("button", {name:"Training name", exact:true}).click();
    const trainingName = page.getByRole("textbox", {name:"Training name"});
    await trainingName.fill("Bank practice updated");
    await trainingName.press("Enter");
    if (width <= 700) await trigger.click();
    await panel.getByRole("button", {name:/Edit training.*Up to 5.*Bank practice/}).click();
    await expect(page.getByText("Save or close the current draft before opening another training.", {exact:true})).toBeVisible();
    await expect(page.getByRole("heading", {name:"Bank practice updated", exact:true})).toBeVisible();
    expect(writes).toEqual([]);

    const savedResponse = page.waitForResponse(response => response.url().endsWith("/api/training/setups") &&
      response.request().method() === "PUT" && response.ok());
    await page.getByRole("button", {name:"Save changes", exact:true}).click();
    await savedResponse;
    expect(writes).toEqual([{
      schemaVersion:1, mainTrainingId:first.id,
      trainings:[first, {...second, name:"Bank practice updated"}],
    }]);
  });

}
