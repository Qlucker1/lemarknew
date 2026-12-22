import { expect, test, type Page } from "@playwright/test";
import { load } from "cheerio";
import original from "../src/content/original-home.json";
import { chapters, mediaPath } from "../src/hero/chapters";
import { heroHtml } from "../src/hero/markup";

const story = (page: Page) => page.locator(".lm-story-v9");
const video = (page: Page) => story(page).locator("video");
const choices = (page: Page) => story(page).locator(".lm-story__index > a");
const cta = (page: Page) => story(page).locator(".lm-story__cta");

test.beforeEach(async ({ page, baseURL }, info) => {
  // Check preserved UI but never send analytics, test leads, or external requests.
  await page.route("**/*", (route) => {
    const url = new URL(route.request().url());
    return url.origin === baseURL && route.request().method() === "GET" ? route.continue() : route.abort();
  });
  await page.addInitScript((firstVisit) => {
    if (!firstVisit) sessionStorage.setItem("visited", "true");
    sessionStorage.setItem("giftPopupClosed", "1");
    localStorage.setItem("cookies_accepted", "true");
  }, info.title.startsWith("native wheel"));
});

async function ready(page: Page) {
  await page.goto("/", { waitUntil: "domcontentloaded" });
  await expect(story(page)).toHaveAttribute("data-ready", "true");
  await expect(choices(page)).toHaveCount(chapters.length);
  await expect(page.locator(".preload")).toBeHidden({ timeout: 10_000 });
}

async function scrollToChapterFraction(page: Page, index: number, fraction: number) {
  const progress = (index + fraction) / chapters.length;
  await story(page).evaluate((el, p) => {
    const stage = el.querySelector(".lm-story__stage") as HTMLElement;
    const start = el.getBoundingClientRect().top + scrollY - parseFloat(getComputedStyle(stage).top);
    window.scrollTo({ top: Math.ceil(start + ((el as HTMLElement).offsetHeight - stage.offsetHeight) * p), behavior: "instant" });
  }, progress);
  await expect(story(page)).toHaveAttribute("data-active-chapter", chapters[index].key);
}

async function waitClip(page: Page, chapter: number, portrait: boolean) {
  await expect(video(page)).toHaveCount(1);
  await expect(video(page)).toHaveAttribute("src", mediaPath(chapters[chapter].key, portrait, "mp4"));
  await expect(story(page)).toHaveAttribute("data-video-ready", "true");
  const props = await video(page).evaluate((v: HTMLVideoElement) => ({
    muted: v.muted, inline: v.playsInline, paused: v.paused, ready: v.readyState,
    width: v.videoWidth, height: v.videoHeight, duration: v.duration,
  }));
  expect(props).toMatchObject({ muted: true, inline: true, paused: true });
  expect(props.ready).toBeGreaterThanOrEqual(2);
  expect(props.duration).toBeGreaterThan(2);
  expect(portrait ? props.height > props.width : props.width > props.height).toBeTruthy();
  return props.duration;
}

test("all six chapters show the right video, text and destination, loading only the active source", async ({ page }, info) => {
  const mobile = info.project.name.includes("mobile");
  const net: string[] = [];
  const errors: string[] = [];
  page.on("request", (r) => { if (/\/media\/lemark\/v9\/[^/]+\.mp4$/.test(r.url())) net.push(new URL(r.url()).pathname); });
  page.on("pageerror", (e) => errors.push(e.message));
  await ready(page);
  await waitClip(page, 0, mobile);
  expect([...new Set(net)]).toEqual([mediaPath("factory", mobile, "mp4")]);
  for (let i = 0; i < chapters.length; i++) {
    if (i > 0) {
      if (mobile) await choices(page).nth(i).tap();
      else await choices(page).nth(i).click();
      await waitClip(page, i, mobile);
    }
    await expect(choices(page).nth(i)).toHaveAttribute("aria-current", "step");
    await expect(story(page).locator("h1 > span")).toHaveText([...chapters[i].title]);
    await expect(cta(page)).toHaveAttribute("href", chapters[i].href);
    if (i === 0 || i === 3 || i === 5) await page.screenshot({ path: info.outputPath("chapter-" + chapters[i].key + ".png") });
  }
  expect([...new Set(net)].sort()).toEqual(chapters.map((chapter) => mediaPath(chapter.key, mobile, "mp4")).sort());
  if (errors.length) console.log("Browser page errors:", errors);
  expect(errors).toEqual([]);
});

test("sticky viewport, forwards and reverse seeking, keeps the actual last frame during a slow cut", async ({ page }, info) => {
  const mobile = info.project.name.includes("mobile");
  await page.route("**/media/lemark/v9/furniture-*", async (route) => {
    await new Promise((resolve) => setTimeout(resolve, route.request().url().endsWith(".jpg") ? 400 : 620));
    return route.continue();
  });
  await ready(page);
  const duration = await waitClip(page, 0, mobile);
  await scrollToChapterFraction(page, 0, 0.81);
  const time = () => video(page).evaluate((v: HTMLVideoElement) => v.currentTime);
  await expect.poll(time).toBeGreaterThan(duration * 0.71);
  await scrollToChapterFraction(page, 0, 0.24);
  await expect.poll(time).toBeLessThan(duration * 0.36);

  const dimensions = await page.locator(".lm-story__stage").evaluate((el) => ({
    sticky: getComputedStyle(el).position, top: el.getBoundingClientRect().top,
    header: document.querySelector("header")!.getBoundingClientRect().bottom,
  }));
  expect(dimensions.sticky).toBe("sticky");
  expect(dimensions.top).toBeCloseTo(dimensions.header, 0);

  await scrollToChapterFraction(page, 0, 0.9);
  await expect.poll(time).toBeGreaterThan(duration * 0.8);
  await scrollToChapterFraction(page, 1, 0.12);
  const outgoing = story(page).locator("canvas.lm-story__held--visible");
  await expect(outgoing).toBeVisible({ timeout: 300 });
  expect(await outgoing.evaluate((el: HTMLCanvasElement) => {
    const ctx = el.getContext("2d")!;
    const rgba = ctx.getImageData(el.width >> 1, el.height >> 1, 1, 1).data;
    return rgba[0] + rgba[1] + rgba[2];
  })).toBeGreaterThan(15);
  await waitClip(page, 1, mobile);
  await expect(outgoing).toHaveCount(0);
  await scrollToChapterFraction(page, 0, 0.69);
  await waitClip(page, 0, mobile);
  await expect.poll(time).toBeGreaterThan(duration * 0.57);

  const nav = choices(page);
  await nav.first().focus();
  await page.keyboard.press("End");
  await expect(nav.last()).toHaveAttribute("aria-current", "step");
  await page.keyboard.press("Home");
  await expect(nav.first()).toHaveAttribute("aria-current", "step");
  await page.keyboard.press("ArrowLeft");
  await expect(nav.last()).toHaveAttribute("aria-current", "step");
  await story(page).locator(".lm-story__skip").click();
  await expect(page.locator("main > .section-m").first()).toBeFocused();
  await expect(page.locator("main > .section-m").first()).toBeInViewport();
  await expect(video(page)).toHaveCount(0);
});

test("native wheel or finger freely enters and leaves the story, and can reverse", async ({ page }, info) => {
  await ready(page);
  if (!info.project.name.includes("mobile")) {
    await page.mouse.move(900, 600);
    await page.mouse.wheel(0, 550);
    await expect.poll(() => page.evaluate(() => scrollY)).toBeGreaterThan(250);
    await page.mouse.wheel(0, -800);
    await expect.poll(() => page.evaluate(() => scrollY)).toBeLessThan(3);
  } else {
    const session = await page.context().newCDPSession(page);
    await session.send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 1 });
    const swipe = async (start: number, direction: number, moves: number) => {
      await session.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: 175, y: start, id: 0 }] });
      for (let i = 1; i < moves; i++) {
        await session.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: 175, y: start + direction * i * 25, id: 0 }] });
        await page.waitForTimeout(16);
      }
      await session.send("Input.dispatchTouchEvent", {type:"touchEnd",touchPoints:[]});
    };
    await swipe(600, -1, 15);
    await expect.poll(() => page.evaluate(() => scrollY)).toBeGreaterThan(100);
    await swipe(180, 1, 21);
    await expect.poll(() => page.evaluate(() => scrollY)).toBeLessThan(5);
  }
  await expect(story(page)).toHaveAttribute("data-active-chapter", "factory");
});

test("real media errors preserve all poster states; deliberate low-data/reduced motion never requests MP4", async ({ page }, info) => {
  const mobile = info.project.name.includes("mobile");
  const requested: string[] = [];
  await page.route("**/media/lemark/v9/*.mp4", (route) => {
    requested.push(route.request().url());
    return route.abort();
  });
  await ready(page);
  await expect.poll(() => requested.length).toBeGreaterThan(0);
  await expect(video(page)).toHaveCount(0);
  await expect(story(page).locator(".lm-story__poster--current img")).toBeVisible();
  await choices(page).nth(3).click();
  await expect.poll(() => story(page).locator(".lm-story__poster--current img").last().evaluate((img: HTMLImageElement) => img.currentSrc)).toContain(mediaPath("maf", mobile, "jpg"));
  await expect(cta(page)).toHaveAttribute("href", chapters[3].href);

  const before = requested.length;
  if (mobile) await page.addInitScript(() => Object.defineProperty(navigator, "connection", { value: { saveData: true } }));
  else await page.emulateMedia({ reducedMotion: "reduce" });
  await ready(page);
  await expect(story(page)).toHaveClass(/lm-story--static/);
  await choices(page).nth(5).click();
  await expect(story(page)).toHaveAttribute("data-active-chapter", "transport");
  await expect(cta(page)).toHaveAttribute("href", chapters[5].href);
  await expect(video(page)).toHaveCount(0);
  expect(requested.length).toBe(before);
});

test("untouched original page, existing menu and consent/form controls", async ({ page, request }) => {
  const response = await request.get("/");
  const html = await response.text();
  expect(response.ok()).toBeTruthy();
  expect(html.replace(heroHtml, "<!--LEMARK_HERO-->")
    .replace('href="/hero-v9.css"', 'href="/hero-v3.css"')
    .replace('src="/hero-v9.js"', 'src="/hero-v3.js"')).toBe(original.html);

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

test("responsive hero keeps titles, chapter navigation and CTA usable in compact and large viewports", async ({ page }, info) => {
  test.skip(info.project.name.includes("mobile"), "One responsive matrix");
  await page.emulateMedia({ reducedMotion: "reduce" });
  await ready(page);
  for (const [width, height] of [[320,568],[390,844],[568,320],[667,375],[768,1024],[1024,768],[1440,900],[1920,1080]]) {
    await page.setViewportSize({ width, height });
    for (const i of [0, 3, 4, 5]) {
      await choices(page).nth(i).click();
      const bounds = await story(page).evaluate((el) => {
        const get = (s: string) => el.querySelector(s)!.getBoundingClientRect();
        const c = get(".lm-story__copy");
        const actions = get(".lm-story__controls");
        return { copyEnd: c.bottom, controlTop: actions.top, heroWidth: el.clientWidth, viewportWidth: innerWidth };
      });
      expect(bounds.copyEnd, "height " + width + "x" + height + ", chapter " + i).toBeLessThan(bounds.controlTop + 1);
      expect(bounds.heroWidth).toBeLessThanOrEqual(bounds.viewportWidth);
      await expect(cta(page)).toBeInViewport();
    }
  }
});
