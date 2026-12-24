/**
 * The front page: what a newcomer needs, and what has been broken before. Runs like fuzz.mjs:
 *   npm run build && npm run preview, then node test/browser/duet.mjs
 */
import assert from "node:assert/strict";
import { chromium } from "playwright";

const APP = process.env.APP ?? "http://localhost:3840/";
const browser = await chromium.launch({ executablePath: process.env.CHROME });
let failed = 0;

/** She has finished, and the odds on show belong to the poem on show. */
const settle = (page) =>
  page.waitForFunction(() => document.querySelector(".lean") && !document.querySelector(".is-fresh, .is-on") && !/waking/.test(document.querySelector(".say .go").textContent) && !(document.querySelector(".you") && document.querySelector(".caret") === null && !document.querySelector(".is-here")), null, { timeout: 20000 });
const squares = (page) => page.locator(".cloth button.sq");
const text = (page) => page.$$eval(".cloth button.sq .ch", (all) => all.map((e) => e.textContent).join(""));
const answered = async (page) => {
  await page.waitForFunction(() => [...document.querySelectorAll(".cloth button.sq")].at(-1)?.classList.contains("she"));
  await settle(page);
};
const say = async (page, words) => {
  await page.fill(".say input", words);
  await page.keyboard.press("Enter");
  await answered(page);
};
const overflow = (page) => page.evaluate(() => document.documentElement.scrollWidth - innerWidth);

async function check(name, { width = 1360, height = 900, ...more }, test, address = APP, expected = []) {
  const phone = width < 760;
  const context = await browser.newContext({ viewport: { width, height }, hasTouch: phone, isMobile: phone, ...more });
  const page = await context.newPage();
  page.setDefaultTimeout(8000);
  const problems = [];
  page.on("pageerror", (e) => problems.push(e.message));
  page.on("console", (m) => ["error", "warning"].includes(m.type()) && problems.push(m.text()));
  try {
    await test(page, context, async () => {
      await page.goto(address);
      await page.waitForSelector(".lean, .take-card, .starter-chip");
    });
    assert.deepEqual(problems.filter((p) => !expected.some((e) => e.test(p))), []);
    assert.equal(await overflow(page), 0);
    console.log("ok  ", name);
  } catch (err) {
    failed++;
    console.log("FAIL", name, "|", err.message.split("\n").slice(0, 5).join(" "));
    if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT });
  }
  await context.close();
}

for (const [where, size] of [["desktop", {}], ["phone", { width: 390, height: 844 }], ["320 px", { width: 320, height: 640 }]]) {
  await check(`${where}: one touch and she answers, in both languages, with others to choose from`, size, async (page, _, open) => {
    await open();
    await page.locator(".beginnings button").first().click();
    await answered(page);
    assert.match(await text(page), /^娘，你在哪？./);
    assert.match(await page.textContent(".line.you"), /Mother, where are you\?/);
    assert.match(await page.textContent(".line.she .en"), /[a-z]/i);
    const others = page.locator(".others button");
    const n = await others.count();
    assert.ok(n >= 1 && n <= 3);
    const first = await text(page);
    const wanted = await others.nth(0).locator("[lang]").textContent();
    await others.nth(0).click();
    await settle(page);
    assert.equal((await text(page)).replace(/↵/g, ""), `娘，你在哪？${wanted.replace(/[ ↵]/g, "")}`);
    assert.equal(await others.count(), n, "the answer left behind can be chosen again");
    await page.keyboard.press("Control+z");
    await settle(page);
    assert.equal(await text(page), first);
  });
  await check(`${where}: every sheet opens, fits, and closes with Escape`, size, async (page, _, open) => {
    await open();
    await page.locator(".beginnings button").nth(3).click();
    await answered(page);
    for (const name of ["Read", "Poems", "Her manner", "About her"]) {
      const button = page.locator(`nav button[aria-label="${name}"]`);
      await button.click();
      const wide = await page.$eval("dialog[open] .panel-sheet", (e) => e.scrollWidth - e.clientWidth);
      assert.equal(wide, 0, name);
      await page.keyboard.press("Escape");
      await page.waitForSelector("dialog", { state: "detached" });
      assert.ok(await button.evaluate((b) => b === document.activeElement), `${name}: the focus comes back`);
    }
  });
}

await check("a phone's buttons stay in place however long the answers are", { width: 390, height: 844 }, async (page, _, open) => {
  await open();
  const place = () => page.$eval(".say .go", (b) => b.getBoundingClientRect().top);
  const before = await place();
  for (let i = 0; i < 6; i++) {
    await page.click(".say .go");
    await answered(page);
    assert.equal(await place(), before);
  }
});

await check("English, pinyin and Chinese all lead to her characters", {}, async (page, _, open) => {
  await open();
  const best = async (words) => {
    await page.fill(".say input", words);
    return page.locator(".offer.is-picked").textContent();
  };
  assert.match(await best("do you still remember me"), /^你還記得我嗎？/);
  assert.match(await best("the moon sings"), /^月唱。/);
  assert.match(await best("yue"), /^月/);
  assert.match(await best("我爱你"), /^我愛你/);
  assert.match(await page.textContent(".offers-note"), /traditional/);
  assert.match(await best("my computer dreams"), /夢/);
  assert.match(await page.textContent(".offers-note"), /no word for “computer”/);
  await page.fill(".say input", "xylophone");
  await page.click(".say .go");
  assert.ok(await page.locator(".offers-note").first().isVisible(), "what she cannot hear is explained");
  assert.equal(await text(page), "");
  await say(page, "I love you");
  assert.match(await text(page), /^我愛你。./);
});

await check("back to a moment, and on from there another way", {}, async (page, _, open) => {
  await open();
  await say(page, "今夜的月。");
  await say(page, "我愛你。");
  const before = await text(page);
  await squares(page).nth(3).click();
  assert.match(await page.textContent(".moment"), /的|月/);
  assert.equal(await page.locator(".is-here").count(), 1);
  assert.equal(await page.textContent(".say .go"), "Let her answer from here");
  await page.locator('.char[aria-label^="花,"]').click();
  await settle(page);
  assert.equal(await text(page), "今夜的花");
  assert.equal(await page.locator(".is-fork").getAttribute("data-index"), "3", "the other way is marked");
  await page.keyboard.press("Control+z");
  assert.equal(await text(page), before);
  // One character changed, and the rest kept.
  await squares(page).nth(3).click();
  await page.click(".moment-do .check");
  await page.locator('.char[aria-label^="花,"]').click();
  await settle(page);
  assert.equal(await text(page), before.replace("月", "花"));
  assert.equal(await page.locator(".cloth button.sq.is-fork").count(), 1);
});

await check("the keys: back and forth, choose, take back, begin to type", {}, async (page, _, open) => {
  await open();
  await say(page, "娘，你在哪？");
  const whole = await text(page);
  await squares(page).last().focus();
  await page.keyboard.press("ArrowUp");
  await page.keyboard.press("ArrowUp");
  assert.equal(await page.$eval(".is-here", (e) => Number(e.dataset.index)), Array.from(whole).length - 2);
  assert.ok(await page.$eval(".is-here", (e) => e === document.activeElement), "the focus goes along");
  await page.keyboard.press("Home");
  assert.equal(await page.$eval(".is-here", (e) => e.dataset.index), "0");
  await page.keyboard.press("Escape");
  assert.equal(await page.locator(".is-here").count(), 0);
  await page.keyboard.press("1");
  await settle(page);
  assert.notEqual(await text(page), whole);
  await page.keyboard.press("Backspace");
  await settle(page);
  assert.equal(await text(page), "娘，你在哪？", "her answer comes away as a whole");
  await page.keyboard.press("Backspace");
  assert.equal(await text(page), "娘，你在哪");
  await page.keyboard.press("m");
  assert.equal(await page.inputValue(".say input"), "m");
  await page.keyboard.press("Escape");
  assert.equal(await page.inputValue(".say input"), "");
});

await check("she sings on until she is stopped, forgets the beginning, and can be reminded", { reducedMotion: "no-preference" }, async (page, _, open) => {
  await open();
  await say(page, "娘，你在哪？");
  await page.click('.say button:has-text("sing on")');
  await page.waitForFunction(() => document.querySelectorAll(".cloth button.sq").length > 30, null, { timeout: 30000 });
  await page.click('.say button:has-text("Stop")');
  await settle(page);
  const n = await squares(page).count();
  await page.waitForTimeout(900);
  assert.equal(await squares(page).count(), n, "Stop stops her");
  while ((await squares(page).count()) < 135) {
    await page.click(".say .go");
    await page.waitForTimeout(60);
  }
  await settle(page);
  assert.match(await page.textContent(".memory.is-large"), /The first 63 are gone/);
  assert.equal(await page.locator(".cloth button.sq.is-lit").first().getAttribute("data-index"), "63");
  await squares(page).nth(2).click();
  await page.click('button:has-text("Remind her of this line")');
  await answered(page);
  const all = await text(page);
  assert.ok(all.indexOf("娘，你在哪？", 5) > 100, "the line is sung again at the end");
});

await check("without motion she answers at once", { reducedMotion: "reduce" }, async (page, _, open) => {
  await open();
  await page.locator(".beginnings button").first().click();
  await page.waitForSelector(".line.she .en:not(:empty)", { timeout: 1500 });
  assert.equal(await page.locator(".is-fresh").count(), 0);
});

await check("asked before the model is there, she answers as soon as it is", {}, async (page) => {
  let release;
  const gate = new Promise((ok) => (release = ok));
  await page.route(/model\.safetensors/, async (route) => (await gate, route.continue()));
  await page.goto(APP);
  await page.waitForSelector(".leanings.is-asleep");
  await page.locator(".beginnings button").first().click();
  assert.match(await page.textContent(".say .go"), /waking/);
  release();
  await answered(page);
});

const english = (page) => page.textContent(".line.you .en");
const BROKEN = "年年都愛你。"; // the rules make "Year after year all love you." of it
const RULES = /Year after year all love you/;

await check("better English comes for a line the rules read badly, and only then", {}, async (page, _, open) => {
  const fetched = [];
  page.on("request", (r) => /english.*\.bin/.test(r.url()) && fetched.push(r.url()));
  await open();
  await page.waitForTimeout(300);
  assert.equal(fetched.length, 0, "nobody needs it yet");
  await say(page, BROKEN);
  await page.waitForFunction(() => /love/.test(document.querySelector(".line.you .en").textContent) && !/year all love/.test(document.querySelector(".line.you .en").textContent));
  assert.equal(fetched.length, 1);
  await page.click('nav button[aria-label="Read"]');
  assert.doesNotMatch(await page.textContent(".reading"), RULES);
  assert.match(await page.textContent(".panel .fine"), /very small translator/);
});

await check("without the translator, by choice or by accident, the rules do", {}, async (page, _, open) => {
  let asked = 0;
  await page.route(/english.*\.bin/, (route) => (asked++, route.fulfill({ status: 404, body: "" })));
  await open();
  await say(page, BROKEN);
  await page.waitForTimeout(400);
  assert.equal(asked, 1);
  assert.match(await english(page), RULES);
  await page.click('nav button[aria-label="Her manner"]');
  assert.match(await page.textContent(".manner"), /could not be fetched/);
  const box = page.locator(".manner label", { hasText: "Better English" }).locator("input");
  assert.equal(await box.isChecked(), true);
  await box.uncheck();
  await page.reload();
  await page.waitForSelector(".lean");
  await say(page, BROKEN);
  await page.waitForTimeout(400);
  assert.equal(asked, 1, "nothing is fetched once it is switched off");
  assert.match(await english(page), RULES);
}, APP, [/404/]);

await check("a poem is still there after a reload, and in the loom, and back", {}, async (page, _, open) => {
  await open();
  await say(page, "春天來了。");
  const poem = await text(page);
  await page.waitForTimeout(900);
  await page.reload();
  await page.waitForSelector(".lean");
  assert.equal(await text(page), poem);
  await page.click('nav button[aria-label="Poems"]');
  await page.click('.panel a:has-text("loom")');
  await page.waitForSelector(".loom-spine");
  await page.waitForTimeout(500);
  const hers = (s) => s.replace(/[^\p{Script=Han}。，？！]/gu, "");
  const spine = await page.$eval(".loom-spine", (e) => {
    const copy = e.cloneNode(true);
    copy.querySelectorAll("rt, button, svg").forEach((x) => x.remove());
    return copy.textContent;
  });
  assert.ok(hers(spine).includes(hers(poem)), `${spine} / ${poem}`);
  await page.click("a.brand");
  await page.waitForSelector(".lean");
  assert.equal(await text(page), poem);
});

await check("poems: a new one, a name, back to the first, deleting one", {}, async (page, _, open) => {
  await open();
  await say(page, "今夜的月。");
  const first = await text(page);
  const sheet = () => page.click('nav button[aria-label="Poems"]');
  await sheet();
  await page.click('button:has-text("Begin a new poem")');
  await page.waitForSelector(".beginnings");
  await say(page, "花落了。");
  await sheet();
  assert.equal(await page.locator(".poems li").count(), 2);
  await page.locator(".poems li.is-open button:has-text('Rename')").click();
  await page.keyboard.type("Petals");
  await page.keyboard.press("Enter");
  await page.waitForSelector('.poems b:has-text("Petals")');
  await page.locator('.poem:has-text("Tonight")').click();
  await page.waitForSelector("dialog", { state: "detached" });
  await page.waitForFunction((t) => [...document.querySelectorAll(".cloth button.sq .ch")].map((e) => e.textContent).join("") === t, first);
  await sheet();
  const petals = page.locator('.poems li:has-text("Petals")');
  await petals.locator("button:has-text('Delete')").click();
  await petals.locator("button:has-text('Delete for good')").click();
  await petals.waitFor({ state: "detached" });
  assert.equal(await page.locator(".poems li").count(), 1);
});

await check("two tabs: what one sings, the other shows", {}, async (page, context, open) => {
  await open();
  await say(page, "今夜的月。");
  await page.waitForTimeout(900);
  const other = await context.newPage();
  await other.goto(APP);
  await other.waitForSelector(".cloth button.sq");
  await say(page, "我愛你。");
  const poem = await text(page);
  await other.waitForFunction((t) => [...document.querySelectorAll(".cloth button.sq .ch")].map((e) => e.textContent).join("") === t, poem);
});

await browser.close();
console.log(failed ? `${failed} failed` : "all passed");
process.exitCode = failed ? 1 : 0;
