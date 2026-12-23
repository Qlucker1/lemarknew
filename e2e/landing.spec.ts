import { expect, test, type Page } from "@playwright/test";
import { load } from "cheerio";
import original from "../src/content/original-home.json";
import { chapters, mediaPath } from "../src/hero/chapters";
import { heroHtml } from "../src/hero/markup";

const story = (page: Page) => page.locator(".lm-story-v13");
const video = (page: Page) => story(page).locator("video");
const choices = (page: Page) => story(page).locator(".lm-story__index > a");
const cta = (page: Page) => story(page).locator(".lm-story__cta");
const chapter = (page: Page, i: number) => expect(story(page)).toHaveAttribute("data-active-chapter", chapters[i].key);
const phase = (page: Page, state: string) => expect(story(page)).toHaveAttribute("data-state", state);
const atTop = (page: Page) => expect.poll(() => page.evaluate(() => scrollY)).toBeLessThan(3);

test.beforeEach(async ({ page, baseURL }, info) => {
  await page.route("**/*", (route) => {
    const url = new URL(route.request().url());
    return url.origin === baseURL && route.request().method() === "GET" ? route.continue() : route.abort();
  });
  await page.addInitScript((firstVisit) => {
    if (!firstVisit) sessionStorage.setItem("visited", "true");
    sessionStorage.setItem("giftPopupClosed", "1");
    localStorage.setItem("cookies_accepted", "true");
  }, info.title.startsWith("cold open"));
});

async function ready(page: Page) {
  await page.goto("/", { waitUntil: "domcontentloaded" });
  await expect(story(page)).toHaveAttribute("data-ready", "true");
  await expect(choices(page)).toHaveCount(chapters.length);
  await expect(page.locator(".preload")).toBeHidden({ timeout: 10_000 });
  await atTop(page);
}

function requests(page: Page) {
  const net: string[] = [];
  page.on("request", (r) => {
    if (/\/media\/lemark\/v(?:9|11|12|13)\/[^/]+\.mp4$/.test(r.url())) net.push(new URL(r.url()).pathname);
  });
  return () => [...new Set(net)];
}

async function movement(page: Page, mobile: boolean, direction = 1) {
  if (!mobile) {
    await page.mouse.move(900, 600);
    await page.mouse.wheel(0, 100 * direction);
    return;
  }
  const session = await page.context().newCDPSession(page);
  await session.send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 1 });
  const start = direction > 0 ? 610 : 258;
  await session.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: 180, y: start, id: 0 }] });
  for (let i = 1; i < 13; i++) {
    await session.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: 180, y: start - direction * i * 19, id: 0 }] });
    await page.waitForTimeout(15);
  }
  await session.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  await session.detach();
}

async function clickChoice(page: Page, mobile: boolean, i: number) {
  if (mobile) await choices(page).nth(i).tap();
  else await choices(page).nth(i).click();
}

async function mediaReady(page: Page, i: number, mobile: boolean) {
  await chapter(page, i);
  await expect(video(page)).toHaveCount(1);
  await expect(video(page)).toHaveAttribute("src", mediaPath(chapters[i].key, mobile, "mp4"));
  await expect(story(page)).toHaveAttribute("data-video-ready", "true");
  await expect(choices(page).nth(i)).toHaveAttribute("aria-current", "step");
  await expect(story(page).locator("h1 > span")).toHaveText([...chapters[i].title]);
  await expect(cta(page)).toHaveAttribute("href", chapters[i].href);
  const props = await video(page).evaluate((v: HTMLVideoElement) => ({
    muted: v.muted, inline: v.playsInline, paused: v.paused, ready: v.readyState,
    width: v.videoWidth, height: v.videoHeight, duration: v.duration, loop: v.loop,
  }));
  expect(props).toMatchObject({ muted: true, inline: true, loop: true });
  expect(props.ready).toBeGreaterThanOrEqual(2);
  expect(props.duration).toBeGreaterThan(2);
  expect(mobile ? props.height > props.width : props.width > props.height).toBeTruthy();
}

test("cold open automatically starts only the factory; the first real gesture advances before the clip ends", async ({ page }, info) => {
  const mobile = info.project.name.includes("mobile");
  const assetPaths = requests(page);
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await ready(page);
  await mediaReady(page, 0, mobile);
  await phase(page, "playing");
  await expect.poll(() => video(page).evaluate((el: HTMLVideoElement) => el.currentTime)).toBeGreaterThan(0.08);
  await atTop(page);
  expect(assetPaths()).toEqual([mediaPath("factory", mobile, "mp4")]);
  await page.waitForTimeout(230);
  expect(await video(page).evaluate((el: HTMLVideoElement) => el.ended)).toBeFalsy();
  await movement(page, mobile);
  await mediaReady(page, 1, mobile);
  await phase(page, "playing");
  await atTop(page);
  expect(assetPaths()).toEqual([mediaPath("factory", mobile, "mp4"), mediaPath("furniture", mobile, "mp4")]);
  await page.waitForTimeout(230);
  await movement(page, mobile, -1);
  await mediaReady(page, 0, mobile);
  const replay = await video(page).evaluate((el: HTMLVideoElement) => el.currentTime);
  expect(replay).toBeLessThan(1.65);
  expect(errors).toEqual([]);
});

// Two real decoder wraps for every middle scene, in the same chapter/element,
// without synthetic seeks, playback-rate changes or further input.
for (const i of [1, 2, 3, 4]) {
  test(chapters[i].key + " plays two native cycles without an end or chapter change", async ({ page }, info) => {
    const mobile = info.project.name.includes("mobile");
    const net = requests(page);
    await ready(page);
    await mediaReady(page, 0, mobile);
    await clickChoice(page, mobile, i);
    await mediaReady(page, i, mobile);
    await phase(page, "playing");
    const result = await video(page).evaluate((v: HTMLVideoElement) => new Promise<{
      wraps: number; ended: number; sameNode: boolean; keptAdvancing: boolean;
    }>((resolve) => {
      let previous = v.currentTime, wraps = 0, ended = 0, crossed = false;
      const watch = () => {
        if (previous - v.currentTime > v.duration / 2) { wraps++; crossed = true; }
        else if (crossed && wraps >= 2 && v.currentTime > previous + 0.02) {
          v.removeEventListener("timeupdate", watch);
          resolve({ wraps, ended, sameNode: v === document.querySelector(".lm-story__video"), keptAdvancing: !v.paused });
        }
        previous = v.currentTime;
      };
      v.addEventListener("ended", () => { ended++; });
      v.addEventListener("timeupdate", watch);
    }));
    expect(result).toEqual({ wraps: 2, ended: 0, sameNode: true, keptAdvancing: true });
    await chapter(page, i);
    expect(net()).toEqual([mediaPath("factory", mobile, "mp4"), mediaPath(chapters[i].key, mobile, "mp4")]);
  });
}

test("visitor pause survives a hidden tab and chapter navigation; resume uses the selected chapter", async ({ page }, info) => {
  const mobile = info.project.name.includes("mobile");
  const net = requests(page);
  await ready(page);
  await mediaReady(page, 0, mobile);
  const control = story(page).locator(".lm-story__playback");
  await phase(page, "playing");
  await expect(control).toHaveAccessibleName("Приостановить видео");
  await control.focus();
  await page.keyboard.press("Space");
  await phase(page, "paused");
  await expect(control).toHaveAccessibleName("Воспроизвести видео");
  const pausedTime = await video(page).evaluate((v: HTMLVideoElement) => v.currentTime);
  await page.evaluate(() => {
    Object.defineProperty(document, "visibilityState", { value: "hidden", configurable: true });
    document.dispatchEvent(new Event("visibilitychange"));
    Reflect.deleteProperty(document, "visibilityState");
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await page.waitForTimeout(225);
  expect(await video(page).evaluate((v: HTMLVideoElement) => v.currentTime)).toBeCloseTo(pausedTime, 2);
  expect(await video(page).evaluate((v: HTMLVideoElement) => v.paused)).toBe(true);
  await clickChoice(page, mobile, 4);
  await chapter(page, 4);
  await phase(page, "paused");
  await expect(video(page)).toHaveCount(0);
  expect(net()).toEqual([mediaPath("factory", mobile, "mp4")]);
  await expect(story(page).locator(".lm-story__poster--current img").last()).toBeVisible();
  await control.click();
  await phase(page, "playing");
  await mediaReady(page, 4, mobile);
  expect(net()).toEqual([mediaPath("factory", mobile, "mp4"), mediaPath("cleanrooms", mobile, "mp4")]);
});

test("desktop wheel distinguishes a gentle trackpad, strong impulses and a fast series", async ({ page }, info) => {
  test.skip(info.project.name.includes("mobile"), "Mobile uses one touch gesture per step");
  const net = requests(page);
  await ready(page);
  await page.mouse.move(900, 600);
  const trackpad = await page.context().newCDPSession(page);
  await Promise.all([9,12,10,15,20,20,27,24,17,11,7,5].map(async (deltaY, i) => {
    await new Promise((resolve) => setTimeout(resolve, i * 14));
    return trackpad.send("Input.dispatchMouseEvent", { type: "mouseWheel", x: 900, y: 600, deltaX: 0, deltaY, pointerType: "mouse" });
  }));
  await trackpad.detach();
  await mediaReady(page, 1, false);
  await atTop(page);
  await page.waitForTimeout(240);
  await page.mouse.wheel(0, 230);
  await mediaReady(page, 3, false);
  expect(net()).toEqual(["factory", "furniture", "maf"].map((k) => mediaPath(k, false, "mp4")));
  await page.waitForTimeout(240);
  await page.mouse.wheel(0, -230);
  await mediaReady(page, 1, false);

  // A fresh page opens on the active factory; the strong action jumps to MAF.
  await ready(page);
  const fastNet = requests(page);
  await page.mouse.move(900, 600);
  const wheel = await page.context().newCDPSession(page);
  await page.evaluate(() => {
    const notes: number[][] = [];
    Object.assign(window, { lemarkObservedWheel: notes });
    document.querySelector(".lm-story__stage")!.addEventListener("wheel", (e) => {
      notes.push([e.timeStamp, (e as WheelEvent).deltaY]);
    }, { capture: true, passive: true });
  });
  const pulses = [[0, 120], [9, 120], [18, 120], [27, 120], [47, 55], [65, 47], [87, 19], [116, 6]];
  // Dispatch momentum in the same window as the wheel spin, not after waiting
  // several hundred milliseconds for an MP4 to decode.
  await Promise.all(pulses.map(async ([offset, deltaY]) => {
    await new Promise((resolve) => setTimeout(resolve, offset));
    return wheel.send("Input.dispatchMouseEvent", { type: "mouseWheel", x: 900, y: 600, deltaX: 0, deltaY, pointerType: "mouse" });
  }));
  const observed = await page.evaluate(() => (window as unknown as { lemarkObservedWheel: number[][] }).lemarkObservedWheel);
  console.log("Actual wheel timestamps/delta:", observed.map(([time, delta]) => [Math.round(time - observed[0][0]), delta]));
  await mediaReady(page, 3, false);
  await chapter(page, 3);
  expect(fastNet().filter((p) => !p.includes("/factory-"))).toEqual([mediaPath("maf", false, "mp4")]);
  await atTop(page);

  await ready(page);
  await page.mouse.move(900, 600);
  // A second full notch just after the small-gesture deadline, unlike a weakening tail,
  // can correct the destination once without running away to further chapters.
  await page.evaluate(() => {
    const target = document.querySelector(".lm-story__stage")!;
    const notch = () => target.dispatchEvent(new WheelEvent("wheel", { deltaY: 120, bubbles: true, cancelable: true }));
    notch();
    setTimeout(notch, 112);
  });
  await mediaReady(page, 2, false);

  await ready(page);
  await page.mouse.move(900, 600);
  await page.mouse.wheel(0, 425);
  await mediaReady(page, 3, false);
  await page.waitForTimeout(240);
  await page.mouse.wheel(0, 425);
  await expect.poll(() => page.evaluate(() => scrollY)).toBeGreaterThan(35);
  await expect(video(page)).toHaveCount(0);
  expect(net()).not.toContain(mediaPath("cleanrooms", false, "mp4"));
  expect(net()).not.toContain(mediaPath("transport", false, "mp4"));
});

test("direct navigation skips intermediates, continues relative to selection and releases page at the end", async ({ page }, info) => {
  const mobile = info.project.name.includes("mobile");
  const net = requests(page);
  await ready(page);
  await mediaReady(page, 0, mobile);
  await clickChoice(page, mobile, 3);
  await mediaReady(page, 3, mobile);
  expect(net()).toEqual([mediaPath("factory", mobile, "mp4"), mediaPath("maf", mobile, "mp4")]);
  const startTime = await video(page).evaluate((el: HTMLVideoElement) => el.currentTime);
  expect(startTime).toBeLessThan(1.35);
  await movement(page, mobile);
  await mediaReady(page, 4, mobile);
  expect(net()).toEqual(["factory", "maf", "cleanrooms"].map((k) => mediaPath(k, mobile, "mp4")));
  await clickChoice(page, mobile, 5);
  await mediaReady(page, 5, mobile);
  await movement(page, mobile);
  await expect.poll(() => page.evaluate(() => scrollY)).toBeGreaterThan(25);
  // A real swipe has native inertia. Let it settle before programmatically
  // re-entering the hero to test the separate "Далее" control.
  await page.evaluate(() => new Promise<void>((resolve) => {
    let previous = window.scrollY;
    let stableSince = performance.now();
    const sample = (now: number) => {
      if (Math.abs(window.scrollY - previous) > 0.1) {
        previous = window.scrollY;
        stableSince = now;
      }
      if (now - stableSince >= 145) resolve();
      else requestAnimationFrame(sample);
    };
    requestAnimationFrame(sample);
  }));
  await page.evaluate(() => window.scrollTo({ top: 0, behavior: "instant" }));
  await page.waitForTimeout(220);
  await atTop(page);
  await story(page).locator(".lm-story__skip").click();
  await expect(page.locator("main > .section-m").first()).toBeFocused();
  await expect(page.locator("main > .section-m").first()).toBeInViewport();
  await expect(video(page)).toHaveCount(0);
});

test("a slow cross-dissolve holds the decoded previous frame before the target arrives", async ({ page }, info) => {
  const mobile = info.project.name.includes("mobile");
  await page.route("**/media/lemark/v13/furniture-*", async (route) => {
    await new Promise((resolve) => setTimeout(resolve, route.request().url().endsWith(".jpg") ? 520 : 690));
    return route.continue();
  });
  await ready(page);
  await mediaReady(page, 0, mobile);
  await page.waitForTimeout(325);
  await movement(page, mobile);
  await chapter(page, 1);
  const outgoing = story(page).locator("canvas.lm-story__held--visible");
  await expect(outgoing).toBeVisible({ timeout: 450 });
  expect(await outgoing.evaluate((el: HTMLCanvasElement) => {
    const ctx = el.getContext("2d")!;
    const rgba = ctx.getImageData(el.width >> 1, el.height >> 1, 1, 1).data;
    return rgba[0] + rgba[1] + rgba[2];
  })).toBeGreaterThan(15);
  await mediaReady(page, 1, mobile);
  await expect(outgoing).toHaveCount(0);
});

test("failed video remains a poster, reduced motion and low-data stay native and never request an MP4", async ({ page }, info) => {
  const mobile = info.project.name.includes("mobile");
  const net = requests(page);
  await page.route("**/media/lemark/{v9,v11,v12,v13}/*.mp4", (route) => route.abort());
  await ready(page);
  await phase(page, "fallback");
  await expect(video(page)).toHaveCount(0);
  await expect(story(page).locator(".lm-story__poster--current img").last()).toBeVisible();
  expect(net()).toEqual([mediaPath("factory", mobile, "mp4")]);

  const freshNet = requests(page);
  if (mobile) await page.addInitScript(() => Object.defineProperty(navigator, "connection", { value: { saveData: true } }));
  else await page.emulateMedia({ reducedMotion: "reduce" });
  await ready(page);
  await phase(page, "static");
  await clickChoice(page, mobile, 3);
  await chapter(page, 3);
  await expect(cta(page)).toHaveAttribute("href", chapters[3].href);
  await movement(page, mobile);
  await expect.poll(() => page.evaluate(() => scrollY)).toBeGreaterThan(25);
  await expect(video(page)).toHaveCount(0);
  expect(freshNet()).toEqual([]);
});

test("exact original page outside the new hero, legacy menu and local form untouched", async ({ page, request }) => {
  const response = await request.get("/");
  const html = await response.text();
  expect(response.ok()).toBeTruthy();
  expect(html.replace(heroHtml, "<!--LEMARK_HERO-->")
    .replace('href="/hero-v13.css"', 'href="/hero-v3.css"')
    .replace('src="/hero-v13.js"', 'src="/hero-v3.js"')).toBe(original.html);
  await ready(page);
  const reference = load(original.html);
  for (const selector of [".composition", ".about", ".advantages", ".factory", ".partners", ".contacts-2", ".text-section", "footer"]) {
    const expected = reference(selector).first().text().replace(/\s+/g, " ").trim();
    const actual = await page.locator(selector).first().evaluate((el) => el.textContent!.replace(/\s+/g, " ").trim());
    expect(actual).toBe(expected);
  }
  expect(await page.locator("header").evaluate((el) => getComputedStyle(el).backgroundColor)).toBe("rgb(255, 255, 255)");
  await page.locator(".header__menu-button").click();
  await expect(page.locator(".menu")).toHaveClass(/menu_opened/);
  await page.locator(".menu__close-button").click();
  await expect(page.locator(".menu")).not.toHaveClass(/menu_opened/);
  await expect(page.locator(".gbp-form [type=submit]")).toBeDisabled();
});

test("responsive layout at eight widths, with independent keyboard controls", async ({ page }, info) => {
  test.skip(info.project.name.includes("mobile"), "One responsive matrix");
  await page.emulateMedia({ reducedMotion: "reduce" });
  await ready(page);
  for (const [width, height] of [[320,568],[390,844],[568,320],[667,375],[768,1024],[1024,768],[1440,900],[1920,1080]]) {
    await page.setViewportSize({ width, height });
    for (const i of [0, 3, 4, 5]) {
      await choices(page).nth(i).click();
      const bounds = await story(page).evaluate((el) => {
        const get = (s: string) => el.querySelector(s)!.getBoundingClientRect();
        return { copyEnd: get(".lm-story__copy").bottom, controlTop: get(".lm-story__controls").top, heroWidth: el.clientWidth, viewportWidth: innerWidth };
      });
      expect(bounds.copyEnd, "height " + width + "x" + height + ", chapter " + i).toBeLessThan(bounds.controlTop + 1);
      expect(bounds.heroWidth).toBeLessThanOrEqual(bounds.viewportWidth);
      await expect(cta(page)).toBeInViewport();
    }
  }
  await choices(page).first().focus();
  await page.keyboard.press("End");
  await chapter(page, 5);
  await page.keyboard.press("Home");
  await chapter(page, 0);
});

async function wheelBurst(page: Page, pulses: Array<[number, number, number]>) {
  const pointer = await page.context().newCDPSession(page);
  await Promise.all(pulses.map(async ([delay, deltaX, deltaY]) => {
    await new Promise((resolve) => setTimeout(resolve, delay));
    return pointer.send("Input.dispatchMouseEvent", { type: "mouseWheel", x: 900, y: 600, deltaX, deltaY, pointerType: "mouse" });
  }));
  await pointer.detach();
}

test("precise trackpad: tiny entry, sharp near-diagonal, accelerated and mixed reverse gestures", async ({ page }, info) => {
  test.skip(info.project.name.includes("mobile"), "Desktop trackpad");
  await ready(page);
  await page.evaluate(() => window.scrollTo({ top: 8, behavior: "instant" }));
  await expect.poll(() => page.evaluate(() => scrollY)).toBe(8);
  await wheelBurst(page, [[0,0,2],[23,0,2],[47,0,2]]);
  await mediaReady(page, 1, false);
  await expect.poll(() => page.evaluate(() => scrollY)).toBe(8);

  await page.evaluate(() => window.scrollTo({ top: 0, behavior: "instant" }));
  await ready(page);
  await wheelBurst(page, [[0,17,12],[18,28,18],[36,4,43],[54,2,97],[72,1,114],[90,0,69],[108,0,36]]);
  await mediaReady(page, 1, false);
  await atTop(page);

  await page.waitForTimeout(245);
  // A precision burst crosses legacy aggregate three-step thresholds but stays one chapter.
  const accelerated: Array<[number, number, number]> = [[0,0.3,1.3],[14,0.7,4.7],[29,1,12.4],[44,1.6,27.8],[58,2,58.4],[71,2.1,137.6],[85,1.5,179.1],[101,0.4,94.2],[115,0,45],[132,0,23]];
  await wheelBurst(page, accelerated);
  await mediaReady(page, 2, false);
  await atTop(page);

  await page.waitForTimeout(245);
  // A sub-threshold positive prefix does not choose direction over the real reverse.
  await wheelBurst(page, [[0,0,1.4],[17,0,1.8],[34,0,2.6],[51,0,-19],[68,0,-57],[86,0,-114],[103,0,-140],[120,0,-67],[137,0,-30],[155,0,-12],[176,0,-4]]);
  await mediaReady(page, 1, false);
  await atTop(page);

  await clickChoice(page, false, 1);
  await mediaReady(page, 1, false);
  const loaded = requests(page);
  // A second, clearly opposite weak gesture need not wait for the full mouse-inertia gap.
  await wheelBurst(page, [[0,0,3],[16,0,3],[34,0,3],[51,0,3],[148,0,-3],[163,0,-3],[184,0,-3]]);
  await mediaReady(page, 1, false);
  expect(loaded()).toContain(mediaPath("construction", false, "mp4"));
  await atTop(page);
});

test("transport still loops continuously, keeping the same cue and respecting visibility and page exit", async ({ page }, info) => {
  const mobile = info.project.name.includes("mobile");
  const assetPaths = requests(page);
  await ready(page);
  await mediaReady(page, 0, mobile);
  await clickChoice(page, mobile, 5);
  await mediaReady(page, 5, mobile);
  await phase(page, "playing");
  const cue = story(page).locator(".lm-story__hint");
  const expectedCue = mobile ? "Смахните вверх, чтобы продолжить" : "Прокрутите, чтобы продолжить";
  await expect(cue).toHaveText(expectedCue);
  await video(page).evaluate((node: HTMLVideoElement) => {
    const probe = { node, previous: node.currentTime, wraps: 0, ended: 0 };
    Object.assign(window, { lemarkTransportProbe: probe });
    node.addEventListener("timeupdate", () => {
      if (probe.previous - node.currentTime > 1.5) probe.wraps++;
      probe.previous = node.currentTime;
    });
    node.addEventListener("ended", () => { probe.ended++; });
  });
  const result = () => page.evaluate(() => {
    const probe = (window as unknown as { lemarkTransportProbe: { node: HTMLVideoElement; wraps: number; ended: number } }).lemarkTransportProbe;
    return {
      wraps: probe.wraps, ended: probe.ended, same: document.querySelector(".lm-story__video") === probe.node,
      at: probe.node.currentTime, paused: probe.node.paused, duration: probe.node.duration,
    };
  });
  await expect.poll(async () => (await result()).wraps, { timeout: 14_000 }).toBeGreaterThanOrEqual(2);
  expect(await result()).toMatchObject({ ended: 0, same: true, paused: false, duration: 4.375 });
  await expect(cue).toHaveText(expectedCue);
  await expect(video(page)).toHaveCount(1);
  expect(assetPaths()).toEqual([mediaPath("factory", mobile, "mp4"), mediaPath("transport", mobile, "mp4")]);

  // Simulate the document signal (the browser still executes real HTMLMediaElement pause/play).
  await page.evaluate(() => {
    Object.defineProperty(document, "visibilityState", { value: "hidden", configurable: true });
    document.dispatchEvent(new Event("visibilitychange"));
  });
  const paused = await result();
  expect(paused).toMatchObject({ paused: true, same: true });
  await page.waitForTimeout(240);
  expect((await result()).at).toBeCloseTo(paused.at, 2);
  await page.evaluate(() => {
    Reflect.deleteProperty(document, "visibilityState");
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await phase(page, "playing");
  await expect.poll(async () => (await result()).paused).toBeFalsy();
  expect((await result()).same).toBe(true);
  await expect(cue).toHaveText(expectedCue);

  await movement(page, mobile);
  await expect.poll(() => page.evaluate(() => scrollY)).toBeGreaterThan(25);
  await page.evaluate(() => window.scrollBy({top:innerHeight,behavior:"instant"}));
  await expect(video(page)).toHaveCount(0);
});

test("static factory and transport stay posters without playback", async ({ page }, info) => {
  const mobile = info.project.name.includes("mobile");
  const assetPaths = requests(page);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await ready(page);
  await expect.poll(() => story(page).locator(".lm-story__poster--current img").last()
    .evaluate((img: HTMLImageElement) => img.currentSrc)).toContain(mediaPath("factory", mobile, "jpg"));
  await clickChoice(page, mobile, 0);
  await phase(page, "static");
  await expect(video(page)).toHaveCount(0);
  await clickChoice(page, mobile, 5);
  await chapter(page, 5);
  await phase(page, "static");
  await expect.poll(() => story(page).locator(".lm-story__poster--current img").last()
    .evaluate((img: HTMLImageElement) => img.currentSrc)).toContain(mediaPath("transport", mobile, "jpg"));
  await expect(video(page)).toHaveCount(0);
  expect(assetPaths()).toEqual([]);
});

test("an untouched factory naturally wraps twice; the very first gesture leaves it", async ({ page }, info) => {
  const mobile = info.project.name.includes("mobile");
  const assetPaths = requests(page);
  await ready(page);
  await expect.poll(() => story(page).locator(".lm-story__poster--current img").evaluate((img: HTMLImageElement) => img.currentSrc))
    .toContain(mediaPath("factory", mobile, "jpg"));

  await mediaReady(page, 0, mobile);
  await phase(page, "playing");
  const hint = story(page).locator(".lm-story__hint");
  const cue = mobile ? "Смахните для следующей главы" : "Прокрутите для следующей главы";
  await expect(hint).toHaveText(cue);
  await video(page).evaluate((node: HTMLVideoElement) => {
    const probe = { node, previous: node.currentTime, wraps: 0, ended: 0 };
    Object.assign(window, { lemarkFactoryProbe: probe });
    node.addEventListener("timeupdate", () => {
      if (probe.previous - node.currentTime > 2) probe.wraps++;
      probe.previous = node.currentTime;
    });
    node.addEventListener("ended", () => { probe.ended++; });
  });
  const result = () => page.evaluate(() => {
    const p = (window as unknown as { lemarkFactoryProbe: { node: HTMLVideoElement; wraps: number; ended: number } }).lemarkFactoryProbe;
    return {
      wraps: p.wraps, ended: p.ended, same: document.querySelector(".lm-story__video") === p.node,
      paused: p.node.paused, enabled: p.node.loop, duration: p.node.duration,
    };
  });
  await expect.poll(async () => (await result()).wraps, { timeout: 22_000 }).toBeGreaterThanOrEqual(2);
  expect(await result()).toMatchObject({ ended: 0, same: true, paused: false, enabled: true });
  expect((await result()).duration).toBeCloseTo(6.72, 2);
  await chapter(page, 0);
  await expect(hint).toHaveText(cue);
  await atTop(page);
  expect(assetPaths()).toEqual([mediaPath("factory", mobile, "mp4")]);

  await page.evaluate(() => {
    Object.defineProperty(document, "visibilityState", { value: "hidden", configurable: true });
    document.dispatchEvent(new Event("visibilitychange"));
  });
  expect(await result()).toMatchObject({ paused: true, same: true });
  await page.evaluate(() => {
    Reflect.deleteProperty(document, "visibilityState");
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await expect.poll(async () => (await result()).paused).toBeFalsy();

  await movement(page, mobile);
  await mediaReady(page, 1, mobile);
  expect((await result()).same).toBe(false);
  expect(assetPaths()).toEqual([mediaPath("factory", mobile, "mp4"), mediaPath("furniture", mobile, "mp4")]);
  await story(page).locator(".lm-story__skip").click();
  await expect(page.locator("main > .section-m").first()).toBeFocused();
  await expect(video(page)).toHaveCount(0);
});
