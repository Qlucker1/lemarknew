import { chapters, mediaPath, mobileMedia } from "./chapters";

const intro = chapters[0];
const number = (index: number) => String(index + 1).padStart(2, "0");

export const heroHtml = /* html */ ''
  + '<section class="lm-story lm-story-v10 lm-story-v11" data-version="11" aria-label="LEMARK: материал и сферы применения">'
  + '<div class="lm-story__stage"><div class="lm-story__media" aria-hidden="true">'
  + '<picture class="lm-story__poster lm-story__poster--current">'
  + '<source media="' + mobileMedia + '" srcset="' + mediaPath(intro.key, true, "jpg") + '">'
  + '<img alt="" fetchpriority="high" src="' + mediaPath(intro.key, false, "jpg") + '">'
  + '</picture></div><div class="lm-story__shade" aria-hidden="true"></div>'
  + '<div class="lm-story__copy"><p class="lm-story__eyebrow">' + intro.label + '</p>'
  + '<h1 class="lm-story__title">' + intro.title.map((line) => "<span>" + line + "</span>").join("") + '</h1>'
  + '<p class="lm-story__description">' + intro.body + '</p></div>'
  + '<p class="lm-story__note">Съёмка завода</p>'
  + '<div class="lm-story__controls"><div class="lm-story__actions"><a class="lm-story__cta" href="' + intro.href + '">'
  + '<span>' + intro.cta + '</span><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true"><path d="M5 19 18.5 5.5M7 5h12v12"/></svg></a>'
  + '<span class="lm-story__hint" hidden>Прокрутите, чтобы запустить</span>'
  + '<button class="lm-story__skip" type="button"><span>Далее о Lemark</span><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true"><path d="M12 3v17M6 14l6 6 6-6"/></svg></button></div>'
  + '<nav class="lm-story__index" aria-label="Выберите главу или отрасль">'
  + chapters.map((chapter, i) => '<a href="' + chapter.href + '" data-index="' + i + '" aria-label="' + number(i) + '. ' + chapter.long + '"' + (i === 0 ? ' aria-current="step"' : '') + '><b aria-hidden="true">' + number(i) + '</b><span>'
      + (chapter.key === "maf" ? 'Малые<span class="lm-story__index-wide"> архитектурные</span> формы' : chapter.short)
      + '</span></a>').join("")
  + '</nav></div><div class="lm-story__progress" aria-hidden="true"><i></i></div></div></section>';
