import { chapters, mediaPath, mobileMedia } from "./chapters";

const root = document.querySelector<HTMLElement>(".lm-story-v9");
if (root) setup(root);

function setup(story: HTMLElement) {
  const stage = story.querySelector<HTMLElement>(".lm-story__stage")!;
  const media = stage.querySelector<HTMLElement>(".lm-story__media")!;
  const copy = stage.querySelector<HTMLElement>(".lm-story__copy")!;
  const heading = stage.querySelector(".lm-story__title")!;
  const eyebrow = stage.querySelector(".lm-story__eyebrow")!;
  const description = stage.querySelector(".lm-story__description")!;
  const note = stage.querySelector(".lm-story__note")!;
  const cta = stage.querySelector<HTMLAnchorElement>(".lm-story__cta")!;
  const ctaLabel = cta.querySelector("span")!;
  const index = stage.querySelector<HTMLElement>(".lm-story__index")!;
  const links = Array.from(index.querySelectorAll<HTMLAnchorElement>("a[data-index]"));
  const skip = stage.querySelector<HTMLButtonElement>(".lm-story__skip")!;
  const progressBar = stage.querySelector<HTMLElement>(".lm-story__progress i")!;
  const section = story.nextElementSibling as HTMLElement | null;
  const header = document.querySelector<HTMLElement>("header.header");
  const motion = matchMedia("(prefers-reduced-motion: reduce)");
  const portrait = matchMedia(mobileMedia);
  const connection = (navigator as Navigator & { connection?: EventTarget & { saveData?: boolean } }).connection;
  const failed = new Set<string>();
  const stations = chapters.length;
  const cap = (n: number) => Math.min(1, Math.max(0, n));
  let active = 0;
  let local = 0;
  let frame = 0;
  let visible = false;
  let pendingVideo = 0;
  let requested = "";
  let video: HTMLVideoElement | null = null;
  let wantedTime = -1;
  let poster = media.querySelector<HTMLPictureElement>(".lm-story__poster")!;
  let incomingPoster: HTMLPictureElement | null = null;
  let held: HTMLCanvasElement | null = null;
  let copyFade: Animation | null = null;

  function freezeOutgoing() {
    const node = video;
    if (!node?.classList.contains("lm-story__video--ready") || node.readyState < 2 || !node.videoWidth || !node.videoHeight) return;
    const still = document.createElement("canvas");
    const scale = Math.min(1, 1280 / Math.max(node.videoWidth, node.videoHeight));
    still.width = Math.round(node.videoWidth * scale);
    still.height = Math.round(node.videoHeight * scale);
    const context = still.getContext("2d", { alpha: false });
    if (!context) return;
    try {
      context.drawImage(node, 0, 0, still.width, still.height);
    } catch { return; }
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
      window.setTimeout(() => previous.remove(), 220);
    }
  }

  const staticMode = () => motion.matches || connection?.saveData === true;
  const headerHeight = () => header?.offsetHeight ?? 0;
  const source = () => mediaPath(chapters[active].key, portrait.matches, "mp4");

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
      // If the outgoing decoded frame overlays it, the incoming poster can
      // become opaque underneath immediately. Otherwise fade over the old poster.
      if (held) picture.classList.add("lm-story__poster--under-hold");
      picture.classList.add("lm-story__poster--current");
      window.setTimeout(() => previous.remove(), 220);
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
    window.clearTimeout(pendingVideo);
    pendingVideo = 0;
    requested = "";
    wantedTime = -1;
    delete story.dataset.videoReady;
    if (!video) return;
    const previous = video;
    video = null;
    previous.pause();
    previous.removeAttribute("src");
    previous.load();
    previous.remove();
  }

  function seek() {
    const node = video;
    if (!node || node.readyState < 1 || !Number.isFinite(node.duration) || node.duration <= 0) return;
    const t = local * Math.max(0, node.duration - 0.075);
    if (!node.seeking && Math.abs(node.currentTime - t) > 0.055 && Math.abs(wantedTime - t) > 0.025) {
      wantedTime = t;
      try { node.currentTime = t; } catch { wantedTime = -1; }
    }
    if (!node.seeking && node.readyState >= 2 && Math.abs(node.currentTime - t) <= 0.12) {
      if (held) node.classList.add("lm-story__video--under-hold");
      node.classList.add("lm-story__video--ready");
      releaseHeld();
      story.dataset.videoReady = "true";
    }
  }

  function requestVideo() {
    if (!visible || staticMode() || document.visibilityState === "hidden") {
      if (requested) discardVideo();
      releaseHeld(true);
      return;
    }
    const path = source();
    if (failed.has(path) || requested === path) return;
    freezeOutgoing();
    discardVideo();
    requested = path;
    // A fast trackpad pass does not fetch files for chapters it skips.
    pendingVideo = window.setTimeout(() => {
      if (requested !== path || !visible || staticMode()) return;
      const node = document.createElement("video");
      node.className = "lm-story__video";
      node.muted = node.defaultMuted = node.playsInline = true;
      node.preload = "auto";
      node.tabIndex = -1;
      node.setAttribute("aria-hidden", "true");
      node.setAttribute("disablepictureinpicture", "");
      node.setAttribute("disableremoteplayback", "");
      node.dataset.chapter = chapters[active].key;
      for (const event of ["loadedmetadata", "loadeddata", "seeked"]) {
        node.addEventListener(event, () => { if (node === video) seek(); });
      }
      node.addEventListener("error", () => {
        if (node !== video) return;
        failed.add(path);
        discardVideo();
      }, { once: true });
      video = node;
      media.append(node);
      node.src = path;
    }, active === 0 ? 50 : 90);
  }

  function select(i: number) {
    if (active === i) return;
    freezeOutgoing();
    discardVideo();
    active = i;
    const current = chapters[i];
    story.dataset.activeChapter = current.key;
    stage.style.setProperty("--frame-base", current.tone);
    eyebrow.textContent = current.label;
    heading.replaceChildren(...current.title.map((line) => {
      const row = document.createElement("span");
      row.textContent = line;
      return row;
    }));
    description.textContent = current.body;
    copyFade?.cancel();
    if (!staticMode() && typeof copy.animate === "function") {
      copyFade = copy.animate([{ opacity: 0.38 }, { opacity: 1 }], { duration: 165, easing: "ease-out" });
    }
    ctaLabel.textContent = current.cta;
    cta.href = current.href;
    note.textContent = i === 0 ? "Съёмка завода" : "Визуализация применения HPL";
    links.forEach((link, j) => {
      if (j === i) link.setAttribute("aria-current", "step");
      else link.removeAttribute("aria-current");
    });
    setPoster(i);
  }

  function metric() {
    const r = story.getBoundingClientRect();
    const top = headerHeight();
    return {
      begin: Math.max(0, window.scrollY + r.top - top),
      span: Math.max(1, story.offsetHeight - stage.offsetHeight),
      shown: r.bottom > top + 1 && r.top < window.innerHeight - 1,
    };
  }

  function redraw() {
    frame = 0;
    const { begin, span, shown } = metric();
    visible = shown;
    if (!shown) {
      if (requested) discardVideo();
      releaseHeld(true);
      return;
    }
    const progress = staticMode() ? active / (stations - 1) : cap((window.scrollY - begin) / span);
    if (!staticMode()) {
      const chapterProgress = progress * stations;
      const i = Math.min(stations - 1, Math.floor(chapterProgress));
      local = cap(chapterProgress - i);
      select(i);
    }
    progressBar.style.transform = "scaleX(" + progress + ")";
    story.dataset.progress = progress.toFixed(5);
    requestVideo();
    seek();
  }

  function queue() {
    if (!frame) frame = requestAnimationFrame(redraw);
  }

  function activate(i: number) {
    if (staticMode()) {
      select(i);
      queue();
      return;
    }
    const { begin, span } = metric();
    // Land just inside the chosen chapter instead of rounding back across its boundary.
    const top = i === 0 ? begin : Math.ceil(begin + span * ((i + 0.025) / stations));
    window.scrollTo({ top, behavior: "instant" });
    redraw();
  }

  links.forEach((link, i) => link.addEventListener("click", (event) => {
    if (event.defaultPrevented || event.button > 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    activate(i);
  }));
  index.addEventListener("keydown", (event) => {
    const i = links.indexOf(event.target as HTMLAnchorElement);
    if (i < 0) return;
    const next = event.key === "Home" ? 0
      : event.key === "End" ? stations - 1
      : event.key === "ArrowRight" ? (i + 1) % stations
      : event.key === "ArrowLeft" ? (i + stations - 1) % stations : -1;
    if (next < 0) return;
    event.preventDefault();
    activate(next);
    links[next].focus({ preventScroll: true });
  });
  skip.addEventListener("click", () => {
    if (!section) return;
    const hadTabIndex = section.hasAttribute("tabindex");
    if (!hadTabIndex) {
      section.tabIndex = -1;
      section.addEventListener("blur", () => section.removeAttribute("tabindex"), { once: true });
    }
    section.focus({ preventScroll: true });
    visible = false;
    discardVideo();
    releaseHeld(true);
    window.scrollTo({
      top: Math.ceil(window.scrollY + section.getBoundingClientRect().top - headerHeight()),
      behavior: "instant",
    });
    queue();
  });

  function applyPreferences() {
    story.classList.toggle("lm-story--static", staticMode());
    if (staticMode()) copyFade?.cancel();
    queue();
  }
  window.addEventListener("scroll", queue, { passive: true });
  window.addEventListener("resize", queue, { passive: true });
  window.addEventListener("pageshow", queue);
  document.addEventListener("visibilitychange", queue);
  portrait.addEventListener("change", queue);
  motion.addEventListener("change", applyPreferences);
  connection?.addEventListener?.("change", applyPreferences);
  story.dataset.activeChapter = chapters[0].key;
  story.dataset.ready = "true";
  applyPreferences();
}
