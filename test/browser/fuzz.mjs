/**
 * A clumsy, impatient user in a real browser: random clicks, double clicks, keys, typing,
 * resizes and faults. Now and then everything is given time to settle, and then the page has
 * to be in order again. Not part of `npm test`.
 *
 *   npm install --no-save playwright && npx playwright install chromium
 *   npm run build && npm run preview
 *   node test/browser/fuzz.mjs [first seed] [number of seeds] [actions per seed]
 *
 * A failure is shortened to the fewest actions that still cause it and printed; play it
 * again with REPLAY='[…]'. APP is the address, CHROME a browser to use, HEADED=1 shows it.
 * PAGE=loom does all this to the loom instead of the front page.
 */
import assert from "node:assert/strict";
import { chromium } from "playwright";

/** Where to find things on the two pages of the app. */
const PAGES = {
  duet: {
    path: "",
    ready: ".lean",
    start: ".beginnings button",
    write: ".say .go",
    targets: "button, input, [role=option], label",
    drag: "input[type=range], .scroll",
    open: "dialog[open], .offers:not([hidden])",
    /** What the main button has to say for itself. */
    state: () => {
      if (document.querySelector(".leanings [role=alert], .leanings.is-asleep button")) return "failed";
      if (!document.querySelector(".lean")) return "loading";
      const busy = document.querySelector(".is-on, .is-fresh") || /waking/.test(document.querySelector(".say .go").textContent);
      return busy ? "writing" : document.querySelector(".say .go").disabled ? "stuck" : "ready";
    },
    bars: ".sky button, .say button, .say input",
    boxes: ".sky, .say, .band, .moment-do",
    poem: () => ({
      text: [...document.querySelectorAll(".cloth button.sq")].map((e) => e.ariaLabel).join(" "),
      note: document.querySelector(".memory")?.ariaLabel,
    }),
  },
  loom: {
    path: "loom.html",
    ready: ".sampler-compact .btn-primary:not([disabled])",
    start: ".starter-chip",
    write: ".sampler-compact .btn-primary",
    targets:
      "button, input, textarea, [role=button], [role=option], .take-card, .tok-interactive, .hairline-seam, .spine-body, .drawer-item, .drawer-backdrop, .palette-backdrop, .horizon-overlay-backdrop, svg g[style*=cursor], svg g[class*=node]",
    drag: "input[type=range], .takes-resizer, .panel-resizer, .loom-scroll, svg",
    open: ".drawer-backdrop, .palette-backdrop, .horizon-overlay-backdrop, .ctx-menu, .theme-menu, [role=dialog]",
    state: () => {
      const b = document.querySelector(".sampler-compact .btn-primary, .sampler-compact .btn-danger");
      if (b.className.includes("danger")) return "writing";
      return !b.disabled ? "ready" : { "Loading…": "loading", "No model": "failed" }[b.textContent.trim()] ?? "stuck";
    },
    bars: ".topbar button, .loom-whisper-bar button, .sampler-compact button, .is-invite button, .mobile-nav-bar button",
    boxes: ".topbar, .loom-whisper-bar, .takes-header, .sampler-compact, .sampler-advanced",
    home: '.synth-mode-btn:visible:has-text("Write"), .mobile-nav-btn:visible:has-text("Write")',
    poem: () => {
      const spine = document.querySelector(".loom-spine")?.cloneNode(true);
      spine?.querySelectorAll("rt, .hairline-seam, .spine-seam-bar, .how-it-works, .editor-starters, .editor-hint, button, svg").forEach((e) => e.remove());
      return { title: document.querySelector(".tree-picker-title")?.textContent, text: spine?.textContent.replace(/\s/g, "") };
    },
  },
};
const P = PAGES[process.env.PAGE ?? "duet"];
const APP = new URL(P.path, process.env.APP ?? "http://localhost:3840/").href;
const [firstSeed = 1, seeds = 8, length = 60] = process.argv.slice(2).map(Number);
const WIDTHS = [320, 360, 390, 600, 719, 720, 960, 1100, 1360, 1920];
const HEIGHTS = [480, 640, 844, 900];
const KEYS = [
  "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Shift+ArrowLeft", "Shift+ArrowRight",
  "Enter", "Escape", "Tab", "Shift+Tab", "Space", "Home", "End", "Backspace", "Delete",
  "1", "2", "4", "9", "m", "i", "k", "h", "/", "[", "]",
  "Control+Enter", "Control+k", "Control+z", "Control+Shift+z",
]; // prettier-ignore
const TEXTS = ["月", "今夜的月。", "愛你~", "hello 123", "爱们", "\n\n", "春風又來。".repeat(30)];
/** What can go wrong, and how often it did. */
const FAULTS = ["network 500", "network offline", "network cut short", "database", "settings", "worker crash", "worker failure"];
const hits = Object.fromEntries(FAULTS.map((f) => [f, 0]));
const done = {};

function random(seed) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
  };
}

/** The actions of one seed. They name targets by a number, so a shorter list still plays. */
function plan(seed) {
  const r = random(seed);
  const one = (list) => list[Math.floor(r() * list.length)];
  const actions = [{ do: "resize", width: one(WIDTHS), height: one(HEIGHTS) }, { do: "start", at: r() }];
  while (actions.length < length) {
    const x = r();
    const pause = one([0, 0, 0, 20, 80, 300]);
    if (x < 0.4) actions.push({ do: "click", at: r(), times: one([1, 1, 1, 2, 3]), pause });
    else if (x < 0.45) actions.push({ do: "menu", at: r(), pause });
    else if (x < 0.68) actions.push({ do: "key", key: one(KEYS), times: one([1, 1, 2, 5]), pause });
    else if (x < 0.74) actions.push({ do: "type", text: one(TEXTS), pause });
    else if (x < 0.77) actions.push({ do: "drag", at: r(), to: r(), pause });
    else if (x < 0.83) actions.push({ do: "resize", width: one(WIDTHS), height: one(HEIGHTS), pause });
    else if (x < 0.9) actions.push({ do: "fault", fault: one(FAULTS.slice(3)), pause });
    else if (x < 0.93) actions.push({ do: "reload", fault: one([null, ...FAULTS.slice(0, 3)]), pause });
    else actions.push({ do: "settle" });
  }
  return [...actions, { do: "settle" }];
}

/** Runs in the page before the app: things that fail on command. */
function breakable(seed) {
  const state = { on: new Set(window.name.split(",").filter(Boolean)), hits: {} }; // the name outlives a reload
  window.fuzz = state;
  const hit = (name) => (state.hits[name] = (state.hits[name] ?? 0) + 1);
  const failing = (name) => state.on.has(name) && (hit(name), true);
  for (const method of ["put", "delete"]) {
    const real = IDBObjectStore.prototype[method];
    IDBObjectStore.prototype[method] = function (...args) {
      if (failing("database")) throw new DOMException("The disk is full", "QuotaExceededError");
      return real.apply(this, args);
    };
  }
  for (const method of ["getItem", "setItem"]) {
    const real = Storage.prototype[method];
    Storage.prototype[method] = function (...args) {
      if (failing("settings")) throw new DOMException("Denied", "SecurityError");
      return real.apply(this, args);
    };
  }
  let n = seed; // the same branches for the same seed
  crypto.getRandomValues = (a) => a.map(() => (n = (Math.imul(n, 1664525) + 1013904223) >>> 0));
  window.Worker = class extends Worker {
    constructor(...args) {
      super(...args);
      this.addEventListener("message", (e) => {
        if (!state.on.has("worker crash") || e.data.type !== "steps") return;
        state.on.delete("worker crash");
        hit("worker crash");
        e.stopImmediatePropagation();
        super.terminate();
        this.dispatchEvent(new ErrorEvent("error", { message: "Injected crash" }));
      });
    }
    postMessage(message, ...rest) {
      if (message?.type === "call" && failing("worker failure")) {
        const data = { type: "failure", id: message.id, message: "Injected failure" };
        setTimeout(() => this.dispatchEvent(new MessageEvent("message", { data })));
      } else super.postMessage(message, ...rest);
    }
  };
}

/** Everything a pointer can reach now, in a fixed order. */
const reach = ([selector, at]) => {
  const free = [...document.querySelectorAll(selector)].flatMap((el) => {
    const b = el.getBoundingClientRect();
    const x = b.x + b.width / 2;
    const y = b.y + b.height / 2;
    const top = b.width && b.height && !el.disabled ? document.elementFromPoint(x, y) : null;
    return top && (el === top || el.contains(top) || top.contains(el)) ? [{ el, x, y }] : [];
  });
  const hit = free[Math.floor(at * free.length)];
  const name = hit && `${hit.el.className?.baseVal ?? hit.el.className} ${hit.el.title || hit.el.textContent}`;
  return hit ? { x: hit.x, y: hit.y, name: name.trim().slice(0, 60) } : null;
};

class Session {
  problems = [];
  network = null;
  trail = [];

  async open(browser, seed) {
    this.context = await browser.newContext({ acceptDownloads: true });
    this.context.setDefaultTimeout(8000);
    await this.context.addInitScript(breakable, seed);
    // The model comes from this server even if it is asked for elsewhere: no test traffic outside.
    await this.context.route(/model\.safetensors|\/config\.json|english[^/]*\.bin/, async (route) => {
      const url = route.request().url();
      if (this.network) hits[this.network]++;
      if (this.network === "network 500") return route.fulfill({ status: 500, body: "no" });
      if (this.network === "network offline") return route.abort("internetdisconnected");
      const file = url.endsWith(".bin") ? new URL(url) : new URL(`model/${url.includes("config.json") ? "config.json" : "model.safetensors"}`, APP);
      const response = await route.fetch({ url: file.href });
      const body = await response.body();
      const headers = { "access-control-allow-origin": "*", "cross-origin-resource-policy": "cross-origin" };
      await route.fulfill({ status: 200, headers, body: this.network ? body.subarray(0, body.length / 2) : body });
    });
    this.page = await this.context.newPage();
    this.page.on("dialog", (d) => d.accept().catch(() => {}));
    this.page.on("pageerror", (e) => this.problems.push(`page error: ${e.message}`));
    this.page.on("console", (m) => {
      if (!["error", "warning"].includes(m.type())) return;
      if (/Failed to load resource/.test(m.text()) && this.faulty) return; // the browser's own note
      this.problems.push(`console ${m.type()}: ${m.text().slice(0, 300)}`);
    });
    await this.page.goto(APP);
    await this.page.waitForSelector(P.ready);
  }

  async play(action) {
    const { page } = this;
    done[action.do] = (done[action.do] ?? 0) + 1;
    const target = (at, selector = P.targets) => page.evaluate(reach, [selector, at]);
    let t;
    switch (action.do) {
      case "start":
        t = await target(action.at, P.start);
        if (t) await page.mouse.click(t.x, t.y);
        break;
      case "click":
      case "menu":
        t = await target(action.at);
        if (!t) break;
        await page.mouse.move(t.x, t.y);
        for (let i = 0; i < (action.times ?? 1); i++) {
          await page.mouse.click(t.x, t.y, { button: action.do === "menu" ? "right" : "left", clickCount: i + 1 });
        }
        break;
      case "drag":
        t = await target(action.at, P.drag);
        if (!t) break;
        await page.mouse.move(t.x, t.y);
        await page.mouse.down();
        await page.mouse.move(t.x + (action.to - 0.5) * 300, t.y + (action.to - 0.5) * 200, { steps: 4 });
        await page.mouse.up();
        break;
      case "key":
        for (let i = 0; i < action.times; i++) await page.keyboard.press(action.key);
        break;
      case "type":
        await page.keyboard.insertText(action.text);
        break;
      case "resize":
        await page.setViewportSize({ width: action.width, height: action.height });
        break;
      case "fault":
        await page.evaluate((f) => window.fuzz.on.add(f), action.fault);
        if (action.fault === "settings") {
          await page.evaluate(() => (window.name = "settings"));
          await this.reload(null);
        } else if ((t = await target(0, P.write))) await page.mouse.click(t.x, t.y);
        break;
      case "reload":
        await this.reload(action.fault);
        break;
      case "settle":
        await this.settle();
    }
    this.trail.push(`${JSON.stringify(action)}${t ? `  → ${t.name}` : ""}`);
    if (action.pause) await page.waitForTimeout(action.pause);
    assert.deepEqual(this.problems, []);
  }

  async collectHits() {
    const got = await this.page.evaluate(() => {
      const { hits } = window.fuzz;
      window.fuzz.hits = {};
      return hits;
    });
    for (const [name, n] of Object.entries(got)) hits[name] += n;
  }

  async reload(fault) {
    await this.collectHits();
    this.network = fault;
    this.faulty = Boolean(fault);
    if (fault) await this.page.evaluate(() => caches.keys().then((all) => Promise.all(all.map((k) => caches.delete(k)))));
    await this.page.reload();
    await this.page.waitForSelector(fault ? P.write : P.ready);
  }

  /** The faults end and the user stops. From here on nothing may be stuck, lost or out of place. */
  async settle() {
    const { page } = this;
    await this.collectHits();
    const forgetful = await page.evaluate(() => {
      const denied = window.fuzz.on.has("settings");
      window.name = "";
      window.fuzz.on.clear();
      return denied;
    });
    this.network = null;

    // Escape leads out of everything.
    for (let i = 0; i < 8; i++) await page.keyboard.press("Escape");
    await page.waitForTimeout(150);
    const open = await page.evaluate((all) => [...document.querySelectorAll(all)].map((e) => e.className), P.open);
    assert.deepEqual(open, [], "Escape does not close it");

    // The model is ready, or a visible Retry makes it so.
    const state = () => page.evaluate(P.state);
    for (let i = 0; i < 100 && ["writing", "loading"].includes(await state()); i++) await page.waitForTimeout(100);
    if ((await state()) === "failed") {
      const retry = page.locator('button:visible:has-text("Retry"), button:visible:has-text("Try again")').first();
      assert.ok(await retry.count(), "no model and no way to try again");
      await retry.click();
      for (let i = 0; i < 100 && (await state()) !== "ready"; i++) await page.waitForTimeout(100);
    }
    assert.equal(await state(), "ready", "the main button is stuck");
    this.faulty = false;

    // Everything is within the window, and nothing covers the main controls.
    const layout = await page.evaluate(({ bars, boxes }) => {
      scrollTo(0, 0);
      const wide = document.documentElement.scrollWidth - innerWidth;
      const bad = [...document.querySelectorAll(bars)].flatMap((b) => {
        b.scrollIntoView({ block: "nearest" });
        const r = b.getBoundingClientRect();
        if (!r.width || !r.height || getComputedStyle(b).visibility === "hidden") return [];
        const top = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
        const name = `${b.className} “${b.textContent.trim().slice(0, 20)}”`;
        if (r.right > innerWidth + 1 || r.left < -1) return [`outside: ${name}`];
        return top && (b.contains(top) || top.closest(".notice, .toast, .banner, [class*=banner], [class*=toast]")) ? [] : [`covered by ${top?.className}: ${name}`];
      });
      for (const box of document.querySelectorAll(boxes)) {
        if (box.scrollWidth > box.clientWidth + 1) bad.push(`cut off: ${box.className}`);
      }
      return { wide, bad, size: `${innerWidth}x${innerHeight}` };
    }, { bars: P.bars, boxes: P.boxes });
    assert.ok(layout.wide <= 0 && layout.bad.length === 0, `layout: ${JSON.stringify(layout)}`);

    // Tab moves on.
    const focus = () => page.evaluate(() => { const all = [...document.querySelectorAll("*")]; return all.indexOf(document.activeElement); });
    const seen = new Set();
    for (let i = 0; i < 6; i++) {
      await page.keyboard.press("Tab");
      seen.add(await focus());
    }
    assert.ok(seen.size > 2, "Tab is trapped");
    await page.keyboard.press("Escape");

    // What is shown is what is stored, and a new visit shows it again.
    if (P.home) await page.locator(P.home).first().click();
    const poem = () => page.evaluate(P.poem);
    await page.evaluate(() => document.activeElement?.blur());
    const editing = await page.locator(".inline-textarea").count();
    if (editing) return; // a draft is open: closing it is up to the user
    await page.waitForTimeout(900);
    await page.waitForFunction(() => !/not being saved/.test(document.body.textContent), null, { timeout: 8000 });
    const before = await poem();
    const stored = await page.evaluate(
      () =>
        new Promise((ok, no) => {
          const r = indexedDB.open("mo");
          r.onerror = () => no(r.error);
          r.onsuccess = () => {
            const tx = r.result.transaction(["trees", "nodes"]);
            const trees = tx.objectStore("trees").getAll();
            const nodes = tx.objectStore("nodes").getAll();
            tx.oncomplete = () => {
              r.result.close();
              ok(trees.result.map((t) => ({ id: t.id, title: t.title, active: t.activeNodeId, nodes: nodes.result.filter((n) => n.treeId === t.id).map((n) => n.node) })));
            };
          };
        })
    );
    for (const tree of stored) {
      const by = new Map(tree.nodes.map((n) => [n.id, n]));
      assert.ok(by.has(tree.active), `“${tree.title}” is open at a part it does not have`);
      for (const n of tree.nodes) {
        for (const c of n.children) assert.equal(by.get(c)?.parentId, n.id, `“${tree.title}”: a branch is listed but not there`);
        if (n.parentId) assert.ok(by.get(n.parentId)?.children.includes(n.id), `“${tree.title}”: a branch is there but not listed`);
        assert.ok(!n.meta?.streaming, `“${tree.title}”: a branch is still being written`);
        if (n.tokens.length) assert.equal(n.tokens.map((t) => t.text).join(""), n.text, "text and characters differ");
      }
    }
    await this.reload(null);
    await page.waitForTimeout(500);
    // Without settings it cannot remember which document was open. All are still stored.
    if (!forgetful) assert.deepEqual(await poem(), before, "another poem after coming back");
  }
}

async function run(browser, seed, actions) {
  const s = new Session();
  try {
    await s.open(browser, seed);
    for (const action of actions) await s.play(action);
    await s.collectHits();
    return null;
  } catch (err) {
    const problem = s.problems[0] ?? err.message.split("\n")[0] + (err.expected === undefined ? "" : ` ${JSON.stringify(err.actual)?.slice(0, 300)} / ${JSON.stringify(err.expected)?.slice(0, 200)}`);
    if (process.env.SHOT) await s.page?.screenshot({ path: process.env.SHOT }).catch(() => {});
    return { problem, played: s.trail, count: s.trail.length + 1 };
  } finally {
    await s.context?.close().catch(() => {});
  }
}

const kind = (problem) => problem.replace(/[\d“”"].*/, "").slice(0, 50);

/** Leave out ever smaller pieces while the same problem still turns up. */
async function shorten(browser, seed, actions, problem, budget = 60) {
  let best = actions;
  for (let size = Math.ceil(best.length / 2); size >= 1 && budget > 0; size = size > 1 ? Math.ceil(size / 2) : 0) {
    for (let i = 0; i < best.length && budget > 0; ) {
      const shorter = [...best.slice(0, i), ...best.slice(i + size)];
      budget--;
      const again = await run(browser, seed, shorter);
      if (again && kind(again.problem) === kind(problem)) best = shorter.slice(0, again.count);
      else i += size;
    }
  }
  return best;
}

const browser = await chromium.launch({ executablePath: process.env.CHROME, headless: !process.env.HEADED });
let failures = 0;
if (process.env.REPLAY) {
  const result = await run(browser, firstSeed, JSON.parse(process.env.REPLAY));
  console.log(result ? `${result.problem}\n  ${result.played.join("\n  ")}` : "No problem");
  failures = result ? 1 : 0;
} else {
  for (let seed = firstSeed; seed < firstSeed + seeds; seed++) {
    const actions = plan(seed);
    const result = await run(browser, seed, actions);
    if (!result) {
      console.log(`seed ${seed}: in order after ${actions.length} actions`);
      continue;
    }
    failures++;
    console.log(`seed ${seed}: ${result.problem} (action ${result.count})`);
    if (process.env.SHORTEN === "0") {
      console.log(`  ${result.played.slice(-6).join("\n  ")}`);
      continue;
    }
    const short = await shorten(browser, seed, actions.slice(0, result.count), result.problem);
    const last = await run(browser, seed, short);
    console.log(`  REPLAY='${JSON.stringify(short)}' node test/browser/fuzz.mjs ${seed}\n  ${last ? `${last.problem}\n  ${last.played.join("\n  ")}` : "(not every time)"}`);
  }
  console.log({ done, hits });
}
await browser.close();
process.exitCode = failures ? 1 : 0;
