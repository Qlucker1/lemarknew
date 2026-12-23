import { chapters, mediaPath, mobileMedia } from "./chapters";

const root = document.querySelector<HTMLElement>(".lm-story-v13");
if (root) setup(root);

type WheelBurst = {
  direction: number;
  first: number;
  last: number;
  startIndex: number;
  peek: number;
  lastSampleAt: number;
  samples: number;
  pixel: boolean;
  precise: boolean;
  priorPrecision: boolean;
  coarsePairs: number;
  shapeChanges: number;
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
  const playback = stage.querySelector<HTMLButtonElement>(".lm-story__playback")!;
  const playbackGlyph = playback.querySelector("path")!;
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
  let introPending = true;
  let pausedByUser = false;
  let playRevision = 0;
  let preloadObserver: MutationObserver | undefined;
  let video: HTMLVideoElement | null = null;
  let resumeLoop = false;
  let poster = media.querySelector<HTMLPictureElement>(".lm-story__poster")!;
  let incomingPoster: HTMLPictureElement | null = null;
  let held: HTMLCanvasElement | null = null;
  let copyFade: Animation | null = null;
  let wheel: WheelBurst | null = null;
  let reversal: WheelBurst | null = null;
  let precisionUntil = 0;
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
    return delta > -22 && delta < 14;
  };
  const preloadClear = () => !preloader?.isConnected || preloader.hidden || preloader.style.display === "none" || getComputedStyle(preloader).display === "none";
  const available = (direction = 0) => !staticMode() && aligned() && (direction > 0 || performance.now() >= reenterAt)
    && !document.querySelector(".menu_opened") && preloadClear();
  const canStep = (direction: number) => !staticMode() && (direction > 0 ? active < last : active > 0);
  const restState = () => staticMode() ? "static" : pausedByUser ? "paused" : introPending ? "poster" : "fallback";

  function setState(next: "poster" | "loading" | "playing" | "paused" | "fallback" | "static") {
    story.dataset.state = next;
    const still = staticMode();
    hint.hidden = playback.hidden = still;
    if (still) return;
    const touch = portrait.matches;
    hint.textContent = active === last
      ? (touch ? "Смахните вверх, чтобы продолжить" : "Прокрутите, чтобы продолжить")
      : (touch ? "Смахните для следующей главы" : "Прокрутите для следующей главы");
    const canPlay = next === "paused" || next === "fallback" || next === "poster";
    const label = canPlay ? "Воспроизвести видео" : "Приостановить видео";
    playback.setAttribute("aria-label", label);
    playback.title = label;
    playbackGlyph.setAttribute("d", canPlay ? "M9 5.5 18 12l-9 6.5z" : "M9 5v14m6-14v14");
  }

  function stopInitialAutoplay() {
    introPending = false;
    preloadObserver?.disconnect();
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
    resumeLoop = false;
    playRevision++;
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

  function requestPlayback(node: HTMLVideoElement) {
    const attempt = ++playRevision;
    void node.play().catch(() => {
      if (attempt !== playRevision || node !== video || pausedByUser) return;
      if (document.visibilityState === "hidden") { resumeLoop = true; return; }
      discardVideo();
      releaseHeld();
      setState("fallback");
    });
  }

  function playChapter(i: number, retry = false) {
    stopInitialAutoplay();
    const same = active === i;
    if (pausedByUser && same && video) return;
    freezeOutgoing();
    discardVideo();
    renderChapter(i);
    if (staticMode()) {
      releaseHeld(true);
      setState("static");
      return;
    }
    if (pausedByUser) {
      setState("paused");
      return;
    }
    const chapter = chapters[i];
    const path = mediaPath(chapter.key, portrait.matches, "mp4");
    if (retry) failed.delete(path);
    if (failed.has(path) || !onScreen() || document.visibilityState !== "visible") {
      releaseHeld();
      setState("fallback");
      return;
    }
    const node = document.createElement("video");
    node.className = "lm-story__video";
    node.dataset.chapter = chapter.key;
    node.muted = node.defaultMuted = node.playsInline = true;
    node.loop = true;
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
    node.addEventListener("loadeddata", reveal, { once: true });
    node.addEventListener("playing", () => {
      if (node === video && !pausedByUser) {
        reveal();
        setState("playing");
      }
    });
    node.addEventListener("error", () => {
      if (node !== video) return;
      failed.add(path);
      discardVideo();
      releaseHeld();
      setState(restState());
    }, { once: true });
    video = node;
    media.append(node);
    setState("loading");
    node.src = path;
    // No seeks or artificial replays. The active clip starts from frame zero and loops natively.
    requestPlayback(node);
    // Replaying the same chapter still has its own existing fallback poster.
    if (same && !held) poster.classList.add("lm-story__poster--current");
  }

  function cancelWheel() {
    if (wheel) window.clearTimeout(wheel.timer);
    wheel = null;
    reversal = null;
  }

  function step(direction: number, amount: number, wheelEvent?: WheelEvent, distance = 0, origin = active) {
    if (staticMode()) return false;
    const next = origin + direction * amount;
    if (next < 0 || next > last) {
      // A vigorous gesture beyond an edge belongs to the page, not another clip.
      stopInitialAutoplay();
      discardVideo();
      releaseHeld(true);
      renderChapter(next < 0 ? 0 : last);
      setState(restState());
      if (!wheelEvent && direction > 0) {
        window.scrollBy({ top: Math.max(44, Math.min(160, distance / 3)), behavior: "instant" });
      }
      return false;
    }
    playChapter(next);
    return true;
  }

  function timestamp(event: WheelEvent) {
    const now = performance.now();
    const relative = event.timeStamp > 1e10 ? event.timeStamp - performance.timeOrigin : event.timeStamp;
    return Number.isFinite(relative) && relative >= 0 && relative <= now + 5 && now - relative < 1000 ? relative : now;
  }

  function wheelSteps(burst: WheelBurst) {
    if (burst.precise || (burst.priorPrecision && burst.coarsePairs === 0)) return 1;
    if (burst.peak >= 390 || burst.sum >= 410) return 3;
    if (burst.peak >= 205 || burst.sum >= 220) return 2;
    return 1;
  }

  function hasIntent(burst: WheelBurst) {
    return burst.sum >= 8 || (burst.samples >= 2 && burst.sum >= 4);
  }

  function collect(burst: WheelBurst, px: number, precisionSample: boolean, t: number) {
    const previous = burst.lastMagnitude;
    const gap = t - burst.lastSampleAt;
    const ratio = previous > 0 ? px / previous : 1;
    if (!precisionSample && px >= 75 && previous >= 75 && ratio >= 0.78 && ratio <= 1.28) burst.coarsePairs++;
    if (precisionSample) burst.precise = true;
    if (burst.pixel && !burst.precise && burst.coarsePairs < 2 && gap < 50) {
      // Precision streams often accelerate and decay rapidly instead of issuing
      // repeatable, isolated notches. Detect the shape before committing a jump.
      if (ratio > 1.5 || ratio < 0.68) burst.shapeChanges++;
      if ((burst.peak >= 160 && ratio < 0.5 && gap < 42) || (Math.max(burst.peak, px) >= 70 && burst.shapeChanges >= 2)) {
        burst.precise = true;
      }
    }
    if (px < previous) burst.fadingEvents++;
    else if (px > previous + 2) burst.fadingEvents = 0;
    burst.lastMagnitude = px;
    burst.lastSampleAt = t;
    burst.samples++;
    burst.sum += px;
    burst.peak = Math.max(burst.peak, px);
  }

  function makeWheel(direction: number, t: number, px: number, pixel: boolean, precise: boolean): WheelBurst {
    return {
      direction, first: t, last: t, lastSampleAt: t, startIndex: active, peek: px >= 85 ? 96 : 72,
      sum: px, peak: px, samples: 1, pixel, precise, priorPrecision: pixel && t < precisionUntil,
      coarsePairs: 0, shapeChanges: 0, lastMagnitude: px, fadingEvents: 0,
      committed: 0, promoted: false, done: false, pass: false, timer: 0,
    };
  }

  function finishWheel(burst: WheelBurst, event?: WheelEvent) {
    if (burst !== wheel || burst.done) return;
    burst.done = true;
    window.clearTimeout(burst.timer);
    if (!available(burst.direction) || !hasIntent(burst)) return;
    if (burst.precise) precisionUntil = burst.last + 620;
    burst.committed = wheelSteps(burst);
    burst.pass = !step(burst.direction, burst.committed, event, burst.sum, burst.startIndex);
  }

  stage.addEventListener("wheel", (event) => {
    if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
    const y = Math.abs(event.deltaY);
    const x = Math.abs(event.deltaX);
    if (!y) return;
    const direction = Math.sign(event.deltaY);
    const t = timestamp(event);
    const sinceLast = wheel ? t - wheel.last : Infinity;
    const inPrecisionBurst = wheel?.precise && !wheel.pass && wheel.direction === direction && sinceLast <= 195;
    // Near-diagonal trackpad onsets often lead into a vertical flick. Keep
    // genuinely horizontal gestures native; a burst already owned leaks no y offset.
    if (x > Math.max(2.5, (inPrecisionBurst ? 2.45 : 1.65) * y) || !available(direction)) return;
    const pixel = event.deltaMode === 0;
    const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? Math.min(600, innerHeight) : 1;
    const px = Math.min(800, y * unit);
    const precise = pixel && (Math.abs(y - Math.round(y)) > 0.08 || (x >= 1.8 && x >= y * 0.1));
    const weakTail = wheel && wheel.direction === direction && wheel.fadingEvents >= 2
      && sinceLast < 315 && t - wheel.first < 1050 && px <= Math.min(wheel.precise ? 40 : 24, wheel.lastMagnitude + 2);

    if (wheel && (sinceLast <= 195 || weakTail)) {
      if (!wheel.pass && !wheel.done && wheel.direction !== direction && wheel.sum < 10 && px >= 9) {
        // A feather-light lead-in has not chosen a direction over a real reverse flick.
        cancelWheel();
        if (!event.cancelable || !canStep(direction)) return;
        const next = makeWheel(direction, t, px, pixel, pixel);
        wheel = next;
        next.timer = window.setTimeout(() => finishWheel(next), next.peek);
        event.preventDefault();
        return;
      }
      if (!wheel.pass && wheel.done && wheel.committed > 0 && wheel.direction !== direction && px <= 65
          && t - wheel.first >= 105 && (sinceLast >= 72 || (reversal?.direction === direction && t - reversal.last <= 72))) {
        if (!canStep(direction)) return;
        // A coherent new weak reversal is different from one sign-flipped tail sample.
        if (reversal && reversal.direction === direction && t - reversal.last <= 72) {
          collect(reversal, px, true, t);
          reversal.last = t;
          if (hasIntent(reversal) && reversal.samples >= 2) {
            window.clearTimeout(wheel.timer);
            const next = reversal;
            reversal = null;
            wheel = next;
            finishWheel(next, event);
            if (!next.pass && event.cancelable) event.preventDefault();
            return;
          }
        } else reversal = makeWheel(direction, t, px, pixel, true);
        if (event.cancelable) event.preventDefault();
        return;
      }

      wheel.last = t;
      if (wheel.direction === direction) {
        reversal = null;
        if (!wheel.pass) {
          const previousPeak = wheel.peak;
          if (!wheel.done && t - wheel.first >= wheel.peek) finishWheel(wheel, event);
          if (!wheel.pass) {
            collect(wheel, px, precise, t);
            if (wheel.precise) precisionUntil = t + 620;
            if (!wheel.done) {
              if ((wheel.precise && hasIntent(wheel) && wheel.samples >= 2 && (wheel.peak >= 9 || wheel.sum >= 12))
                || (wheel.coarsePairs >= 2 && wheelSteps(wheel) === 3)) finishWheel(wheel, event);
            } else if (wheel.committed === 0 && hasIntent(wheel)) {
              wheel.done = false;
              finishWheel(wheel, event);
            } else if (!wheel.promoted && wheel.committed > 0 && wheel.committed < 3 && t - wheel.first <= 195
              && !wheel.precise && px >= Math.max(90, 0.77 * previousPeak)) {
              const targetSteps = wheelSteps(wheel);
              if (targetSteps > wheel.committed) {
                wheel.committed = targetSteps;
                wheel.promoted = true;
                wheel.pass = !step(wheel.direction, targetSteps, event, wheel.sum, wheel.startIndex);
              }
            }
          }
        }
      }
      if (!wheel.pass && event.cancelable) event.preventDefault();
      return;
    }

    cancelWheel();
    if (!event.cancelable || !canStep(direction)) return;
    const group = makeWheel(direction, t, px, pixel, precise);
    wheel = group;
    // Wait for a trackpad's second/third sample before treating a large peak as a mouse spin.
    group.timer = window.setTimeout(() => finishWheel(group), group.peek);
    event.preventDefault();
  }, { passive: false });


  stage.addEventListener("touchstart", (event) => {
    if (event.touches.length !== 1 || !available(1)) { swipe = null; return; }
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
      if (dx >= Math.abs(dy) || !available(Math.sign(dy)) || !canStep(Math.sign(dy))) { swipe.pass = true; return; }
      swipe.direction = Math.sign(dy);
    }
    if (event.cancelable) event.preventDefault();
    else swipe.pass = true;
  }, { passive: false });

  stage.addEventListener("touchend", () => {
    const gesture = swipe;
    swipe = null;
    if (!gesture || gesture.pass || !gesture.direction || !available(gesture.direction)) return;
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
  playback.addEventListener("click", () => {
    if (staticMode()) return;
    cancelWheel();
    if (video && !pausedByUser) {
      pausedByUser = true;
      resumeLoop = false;
      playRevision++;
      video.pause();
      setState("paused");
    } else {
      pausedByUser = false;
      if (video) {
        setState("loading");
        requestPlayback(video);
      } else playChapter(active, true);
    }
  });
  skip.addEventListener("click", () => {
    if (!section) return;
    cancelWheel();
    swipe = null;
    stopInitialAutoplay();
    discardVideo();
    releaseHeld(true);
    setState(restState());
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
    if (!onScreen()) {
      cancelWheel();
      swipe = null;
      discardVideo();
      releaseHeld(true);
      setState(restState());
    } else if (introPending && atTop && preloadClear() && !staticMode() && document.visibilityState === "visible") {
      playChapter(0);
    }
  }

  function visibilityChanged() {
    const node = video;
    if (document.visibilityState === "hidden") {
      cancelWheel();
      swipe = null;
      if (node) {
        resumeLoop = !pausedByUser;
        playRevision++;
        node.pause();
      }
      return;
    }
    if (node && resumeLoop && !pausedByUser && onScreen() && !staticMode()) {
      resumeLoop = false;
      requestPlayback(node);
    }
    queueVisibility();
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
    } else if (!video) {
      setState(restState());
      if (introPending) queueVisibility();
    }
  }
  window.addEventListener("scroll", queueVisibility, { passive: true });
  window.addEventListener("resize", queueVisibility, { passive: true });
  window.addEventListener("pageshow", queueVisibility);
  document.addEventListener("visibilitychange", visibilityChanged);
  motion.addEventListener("change", applyPreferences);
  portrait.addEventListener("change", () => {
    if (!video) return;
    // Resizing does not restart a clip the visitor was already watching.
    queueVisibility();
  });
  connection?.addEventListener?.("change", applyPreferences);
  if (preloader?.isConnected && !preloadClear()) {
    preloadObserver = new MutationObserver(queueVisibility);
    preloadObserver.observe(preloader, { attributes: true, attributeFilter: ["class", "hidden", "style"] });
  }
  story.dataset.activeChapter = chapters[0].key;
  story.dataset.ready = "true";
  applyPreferences();
}
