import { expect, test, type Page } from "@playwright/test";
import { multiSenseBankGroup } from "../../tests/platformV2LibraryFixture";
import { setupAuthenticatedTrainingAttributionPage } from "../support/trainingAttributionHarness";

const own = "12200000-0000-4000-8000-000000000111";
const pick = "12200000-0000-4000-8000-000000000112";
const name = "Dutch at work";
const topic = {id:own, title:name, personal:true, known:6, total:18};
const goals = [
  {key:"uA2", section:"Programme", label:"Up to A2", known:31, total:383},
  {key:"personal", section:"Your words", label:"My collections", known:6, total:18},
];
const goalKey = "2000nl:words:training-attribution-user:nl:goal";

async function install(page:Page) {
  const fixture = await setupAuthenticatedTrainingAttributionPage(page, 0, {
    visualProfile:"answer", settingsOverrides:{preferences:{onboardingCompleted:true, onboardingLanguage:"en"}},
  });
  const practice = {id:"test-plan", name, languageCode:"nl", draft:{
    family:"meaning", scenarioId:"understanding", modes:["word-to-definition"], cardFilter:"both",
    listValue:"user:"+own, materialMode:"collection", newReviewRatio:2, dateWindow:"all", sourceValue:"all", sessionSize:15,
  }};
  await page.route("**/api/training/setups", route => route.fulfill({json:{
    revision:1, document:{schemaVersion:1, mainTrainingId:practice.id, trainings:[practice]},
  }}));
  await page.route("**/rpc/get_available_word_lists", route => route.fulfill({
    json:route.request().postDataJSON().p_list_type === "user" ? [
      {id:own,name,language_code:"nl",user_word_list_items:[{count:18}]},
    ] : [
      {id:"list-attribution",name:"Base",language_code:"nl",word_list_items:[{count:40}]},
      {id:pick,name:"Winkelen",description:"A2 · Winkelen",language_code:"nl",word_list_items:[{count:2}]},
    ],
  }));
  await page.route("**/api/library/collection-words?*", route =>
    route.fulfill({json:{id:own,kind:"user",language:"nl",known:6,started:13,total:18}}));
  await page.route("**/api/training/word-progress?*", route => {
    const params = new URL(route.request().url()).searchParams;
    const goal = goals.find(item => item.key === params.get("goal")) ?? goals[0];
    const points = Array.from({length:goal.total},(_,i) => ({
      id:String(i),direct:i<goal.known?2:0,reverse:i<goal.known?2:0,
    }));
    return route.fulfill({json:{goal,goals,version:"v1",points,
      topics:goal.key === "personal" ? [topic] : [], topic:params.get("topic") === own ? topic : undefined}});
  });
  const requests: {id:string;collectionType:string}[] = [];
  await page.route("**/api/platform/v2/lookup", route => {
    const body = route.request().postDataJSON();
    if (!String(body.entryId).startsWith("entry-bank-")) return route.fallback();
    return route.fulfill({json:{
      contractVersion:"platform-lookup-v2",query:"bank",request:body,groups:[multiSenseBankGroup],
      page:{selectedTierComplete:true,nextGroupCursor:null},
    }});
  });
  await page.route("**/api/library/search", route => {
    const body = route.request().postDataJSON();
    if (body.material) requests.push(body.material);
    return route.fulfill({json:{
      contractVersion:"platform-lookup-v2",query:body.query ?? "",request:body,groups:[multiSenseBankGroup],
      page:{selectedTierComplete:true,nextGroupCursor:null},
      librarySearch:{totalGroups:1,totalMeanings:2,unavailableEntryCount:0,matchingEntryIds:multiSenseBankGroup.entries.flatMap(entry => "entryId" in entry ? [entry.entryId] : [])},
    }});
  });
  await page.reload();
  return {requests,fixture};
}

for (const mobile of [true,false]) {
  test.describe(mobile ? "narrow" : "wide", () => {
    test.use({viewport:mobile ? {width:390,height:844} : {width:1440,height:900},hasTouch:mobile,
      colorScheme:mobile ? "dark" : "light"});
    test("@pilot keeps the personal goal and the selected Pick across Words and history", async ({page}) => {
      const {requests,fixture} = await install(page);
      const button = (name:string | RegExp) => page.getByRole("button",{name,exact:typeof name === "string"});
      const words = page.getByRole("navigation",{name:"Library",exact:true}).getByRole("button",{name:"Words",exact:true});
      const row = page.getByTestId("library-headword-group-group-bank").filter({visible:true});
      await button("6 of 18 meanings known").click();
      await expect(words).toHaveAttribute("aria-current","page");
      await expect.poll(() => requests.at(-1)).toMatchObject({id:own,collectionType:"user",progress:"all"});
      await expect(row).toBeVisible();
      await page.goBack();
      await button(/My Words.*31 of 383/).click();
      await button(/Goal.*Up to A2/).click();
      await page.getByRole("menuitemradio",{name:/My collections/}).click();
      await expect.poll(() => page.evaluate(key=>localStorage.getItem(key),goalKey)).toBe("personal");
      await button(/Dutch at work.*6 of 18/).click();
      const view = button(/View in Words/);
      await expect(view).toBeVisible();
      requests.length=0;
      await view.click();
      await expect(words).toHaveAttribute("aria-current","page");
      await expect.poll(() => requests.at(-1)).toMatchObject({id:own,collectionType:"user",progress:"all"});
      await expect(row).toBeVisible();
      await page.goBack();
      await expect(view).toBeVisible();
      await page.goForward();
      await expect(words).toHaveAttribute("aria-current","page");
      await button("Picks").click();
      if (mobile) {
        await button(/Winkelen/).click();
        const article = page.locator("section[data-dragging]").getByTestId("library-sense-card-group");
        await row.click();
        await expect(article).toBeVisible();
        await page.goBack();
        await expect(article).toHaveCount(0);
        await page.goBack();
        await expect(button("Back · Picks")).toHaveCount(0);
        await page.goForward();
        await expect(button("Show in Library")).toBeVisible();
        await page.goForward();
        await expect(article).toBeVisible();
        await page.goBack();
        await expect(article).toHaveCount(0);
      }
      await button("Show in Library").click();
      await expect(words).toHaveAttribute("aria-current","page");
      await expect.poll(() => requests.at(-1)).toMatchObject({id:pick,collectionType:"curated"});
      await expect(row).toBeVisible();
      if (mobile) {
        const article = page.locator("section[data-dragging]").getByTestId("library-sense-card-group");
        await row.click();
        await expect(article).toBeVisible();
        await page.goBack();
        await expect(article).toHaveCount(0);
        await page.goForward();
        await expect(article).toBeVisible();
        await page.goBack();
        await expect(article).toHaveCount(0);
      }
      await page.goBack();
      await expect(button("Show in Library")).toBeVisible();
      await page.goForward();
      await expect(words).toHaveAttribute("aria-current","page");
      await page.goBack();
      await expect(button("Show in Library")).toBeVisible();
      if (mobile) {
        await page.goBack();
        await expect(button("Back · Picks")).toHaveCount(0);
        await page.goForward();
        await expect(button("Show in Library")).toBeVisible();
      }
      await page.reload();
      await expect(words).toBeVisible();
      expect(await page.evaluate(key => localStorage.getItem(key),goalKey)).toBe("personal");
      expect(fixture.requests.progressActions).toHaveLength(0);
      expect(fixture.requests.sessionStarts).toHaveLength(0);
    });
  });
}

test.describe("touch history", () => {
  test.use({viewport:{width:390,height:844}, hasTouch:true});
  test("@pilot standalone edge swipes restore the Pick, its preview and Words", async ({page,browserName}) => {
    test.skip(browserName !== "chromium", "CDP delivers real browser touch events to the emulated standalone shell.");
    await page.addInitScript(() => Object.defineProperty(navigator, "standalone", {value:true,configurable:true}));
    await install(page);
    const button = (name:string | RegExp) => page.getByRole("button",{name,exact:typeof name === "string"});
    const session = await page.context().newCDPSession(page);
    async function swipe(back:boolean) {
      for (let i=0;i<8;i++) {
        const offset = 4 + 20*i;
        await session.send("Input.dispatchTouchEvent", {type:i?"touchMove":"touchStart",
          touchPoints:[{x:back ? offset : 390-offset, y:405}]});
      }
      await session.send("Input.dispatchTouchEvent", {type:"touchEnd",touchPoints:[]});
    }
    await button("6 of 18 meanings known").tap();
    await expect(button("Words")).toHaveAttribute("aria-current","page");
    await swipe(true);
    await expect(button("6 of 18 meanings known")).toBeVisible();
    await swipe(false);
    await button("Picks").tap();
    await button(/Winkelen/).tap();
    await button("Show in Library").tap();
    await expect(button("Words")).toHaveAttribute("aria-current","page");
    await swipe(true);
    await expect(button("Show in Library")).toBeVisible();
    await swipe(true);
    await expect(button(/Winkelen/)).toBeVisible();
    await swipe(false);
    await expect(button("Show in Library")).toBeVisible();
    await swipe(false);
    await expect(button("Words")).toHaveAttribute("aria-current","page");
  });
});

test("@pilot opening source progress after Back keeps the same session resumable", async ({page}) => {
  await page.setViewportSize({width:390,height:844});
  const {fixture} = await install(page);
  const button = (name:string) => page.getByRole("button",{name,exact:true});
  await button("Start training").click();
  const chrome = page.getByTestId("training-session-chrome");
  await expect(chrome).toBeVisible();
  await expect.poll(() => page.evaluate(() => history.state?.__backLayer)).toBe(1);
  await page.goBack();
  await expect(button("Continue training")).toBeEnabled();
  await button("6 of 18 meanings known").click();
  await expect(button("Words")).toHaveAttribute("aria-current","page");
  await page.goBack();
  await button("Continue training").click();
  await expect(chrome).toBeVisible();
  expect(fixture.requests.sessionStarts).toHaveLength(1);
  expect(fixture.requests.progressActions).toHaveLength(0);
});

test("@pilot returning from Training to a Pick keeps the browser Forward destination", async ({page}) => {
  await page.setViewportSize({width:390,height:844});
  await install(page);
  const button = (name:string | RegExp) => page.getByRole("button",{name,exact:typeof name === "string"});
  await button("6 of 18 meanings known").click();
  await button("Picks").click();
  await button(/Winkelen/).click();
  await expect(button("Show in Library")).toBeVisible();
  await button("Training").click();
  await expect(button("6 of 18 meanings known")).toBeVisible();
  await page.goBack();
  await expect(button("Show in Library")).toBeVisible();
  await page.goForward();
  await expect(button("6 of 18 meanings known")).toBeVisible();
});
