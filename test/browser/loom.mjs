/**
 * The loom: what a newcomer needs, and what fuzz.mjs has broken before. Runs like fuzz.mjs:
 *   npm run build && npm run preview, then node test/browser/loom.mjs
 */
import assert from "node:assert/strict";
import { chromium } from "playwright";

const APP = new URL("loom.html", process.env.APP ?? "http://localhost:3840/").href;
const browser = await chromium.launch({ executablePath: process.env.CHROME });
let failed = 0;

const settle = async (page) => {
  await page.waitForSelector(".sampler-compact .btn-primary:not([disabled])", { timeout: 20000 });
  await page.waitForTimeout(400);
};
const begin = async (page) => {
  await page.locator(".starter-chip").first().click();
  await page.waitForSelector(".take-card");
  await settle(page);
};
const pick = async (page, i) => {
  await page.locator(".take-card").nth(i).click();
  await settle(page);
};
const write = async (page) => {
  await page.click(".sampler-compact .btn-primary");
  await settle(page);
};
const cards = (page) => page.locator(".take-card").count();
/** Parts of a bar that are cut off or lie over one another. */
const crowded = (page, bar, items) =>
  page.evaluate(
    ([bar, items]) => {
      const box = document.querySelector(bar);
      const parts = [...box.querySelectorAll(items)].map((e) => [e, e.getBoundingClientRect()]).filter(([, r]) => r.width);
      const bad = parts.filter(([, r]) => r.right > Math.min(innerWidth, box.getBoundingClientRect().right) + 1);
      for (const [a, r] of parts) {
        for (const [b, q] of parts) {
          if (a !== b && !a.contains(b) && !b.contains(a) && r.x < q.x && r.right > q.x + 1 && r.bottom > q.y + 1 && q.bottom > r.y + 1) bad.push([a]);
        }
      }
      return bad.map(([e]) => e.className || e.textContent);
    },
    [bar, items]
  );

async function check(name, { width = 1360, height = 900 }, test) {
  const phone = width < 720;
  const context = await browser.newContext({ viewport: { width, height }, hasTouch: phone, isMobile: phone });
  const page = await context.newPage();
  page.setDefaultTimeout(8000);
  const problems = [];
  page.on("pageerror", (e) => problems.push(e.message));
  page.on("console", (m) => ["error", "warning"].includes(m.type()) && problems.push(m.text()));
  try {
    await page.goto(APP);
    await settle(page);
    await test(page);
    assert.deepEqual(problems, []);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), 0);
    console.log("ok  ", name);
  } catch (err) {
    failed++;
    console.log("FAIL", name, "|", err.message.split("\n").slice(0, 4).join(" "));
  }
  await context.close();
}

for (const [where, size] of [["desktop", {}], ["phone", { width: 390, height: 844 }]]) {
  await check(`${where}: after a pick it says what is next and how to go back`, size, async (page) => {
    await begin(page);
    await pick(page, 1);
    const dock = page.locator(".takes-dock");
    assert.match((await dock.count()) ? await dock.textContent() : "", /What comes next.*other 3 branches/);
    await page.click(".write-on-btn.is-back");
    await settle(page);
    assert.equal(await cards(page), 4);
    assert.equal(await page.locator(".take-card.is-down-target").count(), 1);
    await pick(page, 1);
    await page.click(".write-on-btn:not(.is-back)");
    await page.waitForSelector(".take-card");
    await settle(page);
    assert.equal(await cards(page), 4);
  });
  await check(`${where}: no branch looks chosen before one is`, size, async (page) => {
    await begin(page);
    assert.equal(await page.locator(".take-card.is-down-target, .take-num.is-target").count(), 0);
  });
  await check(`${where}: the number in the poem leads to the branches it counts`, size, async (page) => {
    await begin(page);
    await pick(page, 2);
    await write(page);
    await pick(page, 0);
    await page.locator(".hairline-seam").first().click();
    await settle(page);
    assert.match(await page.textContent(".whisper-turn-label"), /Start/);
    assert.equal(await cards(page), 4);
  });
}
await check("one black button at the start, and nothing to cancel", {}, async (page) => {
  assert.equal(await page.locator(".btn-primary:visible").count(), 1);
  assert.equal(await page.locator('button:visible:has-text("Cancel")').count(), 0);
  await page.fill(".inline-textarea", "月");
  assert.equal(await page.locator('button:visible:has-text("Cancel")').count(), 1);
});
await check("the arrow keys open the first branch or the chosen one", {}, async (page) => {
  await begin(page);
  await page.keyboard.press("ArrowDown");
  await settle(page);
  assert.match(await page.textContent(".pager-label"), /1 of 4/);
  await page.keyboard.press("ArrowUp");
  await settle(page);
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("ArrowDown");
  await settle(page);
  assert.match(await page.textContent(".pager-label"), /2 of 4/);
});

await check("Escape closes Lookahead where it lies over the page", { width: 390, height: 844 }, async (page) => {
  await begin(page);
  await page.click('.mobile-nav-btn:has-text("Lookahead")');
  await page.waitForSelector(".horizon-overlay-backdrop");
  await page.keyboard.press("Escape");
  await page.waitForTimeout(300);
  assert.equal(await page.locator(".horizon-overlay-backdrop").count(), 0);
});
await check("Escape right after / leaves nothing open", {}, async (page) => {
  await begin(page);
  await page.evaluate(async () => {
    const press = (key) => document.body.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
    press("/");
    for (let i = 0; i < 20; i++) await null;
    press("Escape");
  });
  await page.waitForTimeout(300);
  assert.equal(await page.locator(".palette-backdrop").count(), 0);
  await page.keyboard.press("/");
  assert.equal(await page.inputValue(".palette-backdrop input"), "");
});
await check("the top bar fits a small tablet", { width: 720, height: 900 }, async (page) => {
  assert.deepEqual(await crowded(page, ".topbar", "button, .brand-name"), []);
});
for (const width of [320, 390]) {
  await check(`${width} px: the settings are not cut off`, { width, height: 844 }, async (page) => {
    await page.click(".sampler-more-btn");
    assert.deepEqual(await crowded(page, ".sampler-advanced", "input, button, .sampler-val"), []);
  });
  await check(`${width} px: the poem's header holds with many branches and a long text`, { width, height: 844 }, async (page) => {
    await page.fill(".inline-textarea", "春風又來。".repeat(30));
    await page.click(".sampler-compact .btn-primary");
    await page.waitForSelector(".take-card");
    await settle(page);
    await write(page);
    await write(page);
    await pick(page, 10);
    assert.deepEqual(await crowded(page, ".loom-whisper-bar", "button, .pager-label, .whisper-stat"), []);
  });
}
await check("what could not be saved is saved later without another change", {}, async (page) => {
  await page.evaluate(() => {
    const { put } = IDBObjectStore.prototype;
    window.full = true;
    window.refused = 0;
    IDBObjectStore.prototype.put = function (...args) {
      if (window.full && ++window.refused) throw new DOMException("The disk is full", "QuotaExceededError");
      return put.apply(this, args);
    };
  });
  await begin(page);
  await page.waitForSelector("text=not being saved");
  assert.ok(await page.evaluate(() => window.refused > 0));
  await page.evaluate(() => (window.full = false));
  await page.waitForSelector("text=not being saved", { state: "detached" });
  const poem = await page.locator(".take-card").first().textContent();
  await page.reload();
  await settle(page);
  assert.equal(await page.locator(".take-card").first().textContent(), poem);
});

await browser.close();
console.log(failed ? `${failed} failed` : "all passed");
process.exitCode = failed ? 1 : 0;
