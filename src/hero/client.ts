import { chapters, mediaPath, mobileMedia } from "./chapters";

const root = document.querySelector<HTMLElement>(".lm-story-v10");
if (root) setup(root);

type WheelBurst = {
  direction: number;
  first: number;
  last: number;
  startIndex: number;
  wasStarted: boolean;
  peek: number;
  sum: number;
  peak: number;
  lastMagnitude: number;
  fadingEvents: number;
  committed: number;
  promoted: boolean;
  done: boolean;
  pass: boolean;
  timer: number;
};
type Swipe = { id: number; x: number; y: number; lastY: number; direction: number; pass: boolean };

function setup(story: HTMLElement) {
  const stage = story.querySelector<HTMLElement>(".lm-story__stage")!;
  const media = stage.querySelector<HTMLElement>(".lm-story__media")!;
  const copy = stage.querySelector<HTMLElement>(".lm-story__copy")!;
  const heading = stage.querySelector(".lm-story__title")!;
  const eyebrow = stage.querySelector(".lm-story__eyebrow")!;
  const description = stage.querySelector(".lm-story__description")!;
  const note = stage.querySelector(".lm-story__note")!;
  const hint = stage.querySelector<HTMLElement>(".lm-story__hint")!;
  const cta = stage.querySelector<HTMLAnchorElement>(".lm-story__cta")!;
  const ctaLabel = cta.querySelector("span")!;
  const index = stage.querySelector<HTMLElement>(".lm-story__index")!;
  const links = Array.from(index.querySelectorAll<HTMLAnchorElement>("a[data-index]"));
  const skip = stage.querySelector<HTMLButtonElement>(".lm-story__skip")!;
  const progressBar = stage.querySelector<HTMLElement>(".lm-story__progress i")!;
  const section = story.nextElementSibling as HTMLElement | null;
  const header = document.querySelector<HTMLElement>("header.header");
  const preloader = document.querySelector<HTMLElement>(".preload");
  const motion = matchMedia("(prefers-reduced-motion: reduce)");
  const portrait = matchMedia(mobileMedia);
  const connection = (navigator as Navigator & { connection?: EventTarget & { saveData?: boolean } }).connection;
  const failed = new Set<string>();
  const last = chapters.length - 1;
  const fadeMs = 260;
  let active = 0;
  let started = false;
  let video: HTMLVideoElement | null = null;
  let poster = media.querySelector<HTMLPictureElement>(".lm-story__poster")!;
  let incomingPoster: HTMLPictureElement | null = null;
  let held: HTMLCanvasElement | null = null;
  let copyFade: Animation | null = null;
  let wheel: WheelBurst | null = null;
  let swipe: Swipe | null = null;
  let reenterAt = 0;
  let wasAligned = true;
  let layoutFrame = 0;

  const staticMode = () => motion.matches || connection?.saveData === true;
  const top = () => header?.offsetHeight ?? 0;
  const onScreen = () => {
    const rect = story.getBoundingClientRect();
    return rect.bottom > top() + 1 && rect.top < window.innerHeight - 1;
  };
  const aligned = () => {
    const delta = story.getBoundingClientRect().top - top();
    return delta > -5 && delta < 12;
  };
  const available = () => !staticMode() && aligned() && performance.now() >= reenterAt
    && !document.querySelector(".menu_opened")
    && (!preloader?.isConnected || preloader.hidden || preloader.style.display === "none" || getComputedStyle(preloader).display === "none");
  const canStep = (direction: number) => !staticMode() && (direction > 0 ? (!started || active < last) : active > 0);

  function setState(next: "poster" | "loading" | "playing" | "ended" | "fallback" | "static") {
    story.dataset.state = next;
    if (staticMode()) hint.hidden = true;
    else {
      hint.hidden = false;
      const touch = portrait.matches;
      hint.textContent = !started
        ? (touch ? "Смахните вверх, чтобы запустить" : "Прокрутите, чтобы запустить")
        : (active === last
          ? (touch ? "Смахните вверх, чтобы продолжить" : "Прокрутите, чтобы продолжить")
          : (touch ? "Смахните для следующей главы" : "Прокрутите для следующей главы"));
    }
  }

  function freezeOutgoing() {
    const node = video;
    if (!node?.classList.contains("lm-story__video--ready") || node.readyState < 2 || !node.videoWidth || !node.videoHeight) return;
    const still = document.createElement("canvas");
    const scale = Math.min(1, 1280 / Math.max(node.videoWidth, node.videoHeight));
    still.width = Math.round(node.videoWidth * scale);
    still.height = Math.round(node.videoHeight * scale);
    const context = still.getContext("2d", { alpha: false });
    if (!context) return;
    try { context.drawImage(node, 0, 0, still.width, still.height); } catch { return; }
    still.className = "lm-story__held lm-story__held--visible";
    media.append(still);
    held?.remove();
    held = still;
  }

  function releaseHeld(immediate = false) {
    const previous = held;
    if (!previous) return;
    held = null;
    if (immediate) previous.remove();
    else {
      previous.classList.remove("lm-story__held--visible");
      window.setTimeout(() => previous.remove(), fadeMs + 24);
    }
  }

  function setPoster(i: number) {
    incomingPoster?.remove();
    const picture = document.createElement("picture");
    const small = document.createElement("source");
    const img = document.createElement("img");
    picture.className = "lm-story__poster";
    small.media = mobileMedia;
    small.srcset = mediaPath(chapters[i].key, true, "jpg");
    img.alt = "";
    img.decoding = "async";
    picture.append(small, img);
    media.insertBefore(picture, video);
    incomingPoster = picture;
    img.addEventListener("load", () => {
      if (incomingPoster !== picture) return;
      incomingPoster = null;
      const previous = poster;
      poster = picture;
      if (held) picture.classList.add("lm-story__poster--under-hold");
      picture.classList.add("lm-story__poster--current");
      window.setTimeout(() => previous.remove(), fadeMs + 24);
      releaseHeld();
    }, { once: true });
    img.addEventListener("error", () => {
      if (incomingPoster !== picture) return;
      incomingPoster = null;
      picture.remove();
      releaseHeld();
    }, { once: true });
    img.src = mediaPath(chapters[i].key, false, "jpg");
  }

  function discardVideo() {
    delete story.dataset.videoReady;
    if (!video) return;
    const previous = video;
    video = null;
    previous.pause();
    previous.removeAttribute("src");
    previous.load();
    previous.remove();
  }

  function renderChapter(i: number) {
    if (active === i) return;
    active = i;
    const current = chapters[i];
    story.dataset.activeChapter = current.key;
    stage.style.setProperty("--frame-base", current.tone);
    progressBar.style.transform = "scaleX(" + i / last + ")";
    eyebrow.textContent = current.label;
    heading.replaceChildren(...current.title.map((line) => {
      const row = document.createElement("span");
      row.textContent = line;
      return row;
    }));
    description.textContent = current.body;
    ctaLabel.textContent = current.cta;
    cta.href = current.href;
    note.textContent = i === 0 ? "Съёмка завода" : "Визуализация применения HPL";
    links.forEach((link, j) => {
      if (j === i) link.setAttribute("aria-current", "step");
      else link.removeAttribute("aria-current");
    });
    copyFade?.cancel();
    if (!staticMode() && typeof copy.animate === "function") {
      copyFade = copy.animate([{ opacity: 0.4 }, { opacity: 1 }], { duration: 165, easing: "ease-out" });
    }
    setPoster(i);
  }

  function playChapter(i: number) {
    const same = active === i;
    freezeOutgoing();
    discardVideo();
    renderChapter(i);
    if (staticMode()) {
      releaseHeld(true);
      setState("static");
      return;
    }
    started = true;
    const chapter = chapters[i];
    const path = mediaPath(chapter.key, portrait.matches, "mp4");
    if (failed.has(path) || !onScreen()) {
      releaseHeld();
      setState("fallback");
      return;
    }
    const node = document.createElement("video");
    node.className = "lm-story__video";
    node.dataset.chapter = chapter.key;
    node.muted = node.defaultMuted = node.playsInline = true;
    node.preload = "auto";
    node.tabIndex = -1;
    node.setAttribute("aria-hidden", "true");
    node.setAttribute("disablepictureinpicture", "");
    node.setAttribute("disableremoteplayback", "");
    const reveal = () => {
      if (node !== video) return;
      if (held) node.classList.add("lm-story__video--under-hold");
      node.classList.add("lm-story__video--ready");
      story.dataset.videoReady = "true";
      releaseHeld();
    };
    const fault = (permanent: boolean) => {
      if (node !== video) return;
      if (permanent) failed.add(path);
      discardVideo();
      releaseHeld();
      setState("fallback");
    };
    node.addEventListener("loadeddata", reveal, { once: true });
    node.addEventListener("playing", () => {
      if (node === video) {
        reveal();
        setState("playing");
      }
    });
    node.addEventListener("ended", () => {
      if (node === video) setState("ended");
    }, { once: true });
    node.addEventListener("error", () => fault(true), { once: true });
    video = node;
    media.append(node);
    setState("loading");
    node.src = path;
    // No seeks. A freshly mounted element starts at frame zero and plays once.
    void node.play().catch(() => fault(false));
    // Replaying the same chapter still has its own existing fallback poster.
    if (same && !held) poster.classList.add("lm-story__poster--current");
  }

  function cancelWheel() {
    if (wheel) window.clearTimeout(wheel.timer);
    wheel = null;
  }

  function step(direction: number, amount: number, wheelEvent?: WheelEvent, distance = 0, origin = active, hadStarted = started) {
    if (staticMode()) return false;
    const next = !hadStarted && origin === 0 && direction > 0 && amount === 1 ? 0 : origin + direction * amount;
    if (next < 0 || next > last) {
      // A vigorous gesture beyond an edge belongs to the page, not another clip.
      discardVideo();
      releaseHeld(true);
      renderChapter(next < 0 ? 0 : last);
      started = next > last;
      setState(started ? "fallback" : "poster");
      if (!wheelEvent && direction > 0) {
        window.scrollBy({ top: Math.max(44, Math.min(160, distance / 3)), behavior: "instant" });
      }
      return false;
    }
    playChapter(next);
    return true;
  }

  function wheelSteps(burst: WheelBurst) {
    if (burst.peak >= 390 || burst.sum >= 410) return 3;
    if (burst.peak >= 205 || burst.sum >= 220) return 2;
    return 1;
  }

  function finishWheel(burst: WheelBurst, event?: WheelEvent) {
    if (burst !== wheel || burst.done) return;
    burst.done = true;
    window.clearTimeout(burst.timer);
    if (!available() || burst.sum < 8) return;
    burst.committed = wheelSteps(burst);
    burst.pass = !step(burst.direction, burst.committed, event, burst.sum, burst.startIndex, burst.wasStarted);
  }

  stage.addEventListener("wheel", (event) => {
    if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey
      || Math.abs(event.deltaY) <= Math.abs(event.deltaX) || !available()) return;
    const t = performance.now();
    const attuned = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? Math.min(600, innerHeight) : 1;
    const px = Math.min(800, Math.abs(event.deltaY) * attuned);
    const direction = Math.sign(event.deltaY);
    const sinceLast = wheel ? t - wheel.last : Infinity;
    const weakTail = wheel && wheel.direction === direction && wheel.fadingEvents >= 2
      && sinceLast < 315 && t - wheel.first < 1050 && px <= Math.min(24, wheel.lastMagnitude + 2);
    // Keep falling momentum in the originating burst; never catch an already released burst.
    if (wheel && (sinceLast <= 195 || weakTail)) {
      wheel.last = t;
      if (!wheel.pass && wheel.direction === direction) {
        if (px < wheel.lastMagnitude) wheel.fadingEvents++;
        else if (px > wheel.lastMagnitude + 2) wheel.fadingEvents = 0;
        wheel.lastMagnitude = px;
        if (!wheel.done && t - wheel.first >= wheel.peek) finishWheel(wheel, event);
        if (!wheel.done) {
          wheel.sum += px;
          wheel.peak = Math.max(wheel.peak, px);
          if (wheelSteps(wheel) === 3) finishWheel(wheel, event);
        } else if (!wheel.pass && wheel.committed === 0) {
          wheel.sum += px;
          wheel.done = false;
          if (wheel.sum >= 8) finishWheel(wheel, event);
          else wheel.done = true;
        } else if (!wheel.pass && !wheel.promoted && wheel.committed < 3 && t - wheel.first <= 195
          && px >= Math.max(90, 0.77 * wheel.peak)) {
          // A second comparable, full mouse notch can disambiguate a strong impulse
          // after the normal response, without treating a falling trackpad tail as intent.
          wheel.sum += px;
          wheel.peak = Math.max(wheel.peak, px);
          const targetSteps = wheelSteps(wheel);
          if (targetSteps > wheel.committed) {
            wheel.committed = targetSteps;
            wheel.promoted = true;
            wheel.pass = !step(wheel.direction, targetSteps, event, wheel.sum, wheel.startIndex, wheel.wasStarted);
          }
        }
      }
      if (!wheel.pass && event.cancelable) event.preventDefault();
      return;
    }
    cancelWheel();
    if (!event.cancelable || !canStep(direction)) return;
    const group: WheelBurst = {
      direction, first: t, last: t, startIndex: active, wasStarted: started, peek: px >= 85 && px < 205 ? 96 : 78,
      sum: px, peak: px, lastMagnitude: px, fadingEvents: 0, committed: 0, promoted: false, done: false, pass: false, timer: 0,
    };
    wheel = group;
    // A short capture window separates ordinary trackpad deltas from a solid wheel spin.
    if (wheelSteps(group) === 3) finishWheel(group, event);
    else group.timer = window.setTimeout(() => finishWheel(group), group.peek);
    if (!group.pass) event.preventDefault();
  }, { passive: false });

  stage.addEventListener("touchstart", (event) => {
    if (event.touches.length !== 1 || !available()) { swipe = null; return; }
    const finger = event.changedTouches[0];
    swipe = { id: finger.identifier, x: finger.clientX, y: finger.clientY, lastY: finger.clientY, direction: 0, pass: false };
  }, { passive: true });

  stage.addEventListener("touchmove", (event) => {
    if (!swipe || swipe.pass) return;
    if (event.touches.length !== 1) { swipe = null; return; }
    const finger = [...event.touches].find((item) => item.identifier === swipe?.id);
    if (!finger) return;
    swipe.lastY = finger.clientY;
    if (swipe.direction === 0) {
      const dx = Math.abs(finger.clientX - swipe.x);
      const dy = swipe.y - finger.clientY;
      if (Math.max(dx, Math.abs(dy)) < 4) return;
      if (dx >= Math.abs(dy) || !canStep(Math.sign(dy))) { swipe.pass = true; return; }
      swipe.direction = Math.sign(dy);
    }
    if (event.cancelable) event.preventDefault();
    else swipe.pass = true;
  }, { passive: false });

  stage.addEventListener("touchend", () => {
    const gesture = swipe;
    swipe = null;
    if (!gesture || gesture.pass || !gesture.direction || !available()) return;
    if ((gesture.y - gesture.lastY) * gesture.direction >= 22) {
      cancelWheel();
      step(gesture.direction, 1);
    }
  }, { passive: true });

  stage.addEventListener("touchcancel", () => { swipe = null; }, { passive: true });

  links.forEach((link, i) => link.addEventListener("click", (event) => {
    if (event.defaultPrevented || event.button > 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    cancelWheel();
    playChapter(i);
  }));
  index.addEventListener("keydown", (event) => {
    const i = links.indexOf(event.target as HTMLAnchorElement);
    if (i < 0) return;
    const next = event.key === "Home" ? 0
      : event.key === "End" ? last
      : event.key === "ArrowRight" ? (i + 1) % chapters.length
      : event.key === "ArrowLeft" ? (i + last) % chapters.length : -1;
    if (next < 0) return;
    event.preventDefault();
    cancelWheel();
    playChapter(next);
    links[next].focus({ preventScroll: true });
  });
  skip.addEventListener("click", () => {
    if (!section) return;
    cancelWheel();
    swipe = null;
    discardVideo();
    releaseHeld(true);
    setState(staticMode() ? "static" : "fallback");
    if (!section.hasAttribute("tabindex")) {
      section.tabIndex = -1;
      section.addEventListener("blur", () => section.removeAttribute("tabindex"), { once: true });
    }
    section.focus({ preventScroll: true });
    window.scrollTo({ top: Math.ceil(window.scrollY + section.getBoundingClientRect().top - top()), behavior: "instant" });
  });

  function refreshVisibility() {
    layoutFrame = 0;
    const atTop = aligned();
    if (atTop && !wasAligned) reenterAt = performance.now() + 140;
    wasAligned = atTop;
    if (!onScreen() || document.visibilityState === "hidden") {
      cancelWheel();
      swipe = null;
      discardVideo();
      releaseHeld(true);
      setState(staticMode() ? "static" : started ? "fallback" : "poster");
    }
  }

  function queueVisibility() {
    if (!layoutFrame) layoutFrame = requestAnimationFrame(refreshVisibility);
  }

  function applyPreferences() {
    story.classList.toggle("lm-story--static", staticMode());
    if (staticMode()) {
      cancelWheel();
      copyFade?.cancel();
      discardVideo();
      releaseHeld(true);
      setState("static");
    } else if (!video) setState(started ? "fallback" : "poster");
  }
  window.addEventListener("scroll", queueVisibility, { passive: true });
  window.addEventListener("resize", queueVisibility, { passive: true });
  window.addEventListener("pageshow", queueVisibility);
  document.addEventListener("visibilitychange", queueVisibility);
  motion.addEventListener("change", applyPreferences);
  portrait.addEventListener("change", () => {
    if (!video) return;
    // Resizing does not restart a clip the visitor was already watching.
    queueVisibility();
  });
  connection?.addEventListener?.("change", applyPreferences);
  story.dataset.activeChapter = chapters[0].key;
  story.dataset.ready = "true";
  applyPreferences();
}
