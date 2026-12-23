export const mediaBase = "/media/lemark/v13";
export const mobileMedia = "(max-width: 767px) and (orientation: portrait)";
const site = "https://lemarkllc.ru";
const catalog = site + "/katalog-dekorov-hpl/";
const productCatalog = site + "/catalog-tovarov/";
const applications = site + "/primenenie-hpl/";

export const chapters = [
  {
    key: "factory", short: "Завод", long: "Завод Lemark",
    label: "LEMARK / HPL-ПЛАСТИК", title: ["Большие идеи.", "Тонкие решения."],
    body: "Производство HPL-пластика. От материала к пространству.",
    cta: "Выбрать HPL-панель", href: productCatalog, tone: "#353b3a",
  },
  {
    key: "furniture", short: "Мебель", long: "Решения для мебельного производства",
    label: "02 / МЕБЕЛЬ", title: ["Характер", "в каждой детали."],
    body: "Столешницы и мебельные поверхности из HPL Lemark.",
    cta: "Выбрать декор", href: catalog, tone: "#37372b",
  },
  {
    key: "construction", short: "Строи\u00ADтельство", long: "Решения для строительной отрасли",
    label: "03 / СТРОИТЕЛЬСТВО", title: ["Архитектура", "в цвете."],
    body: "HPL-панели в облицовке фасада.",
    cta: "Для строительства", href: applications + "hpl-dlya-stroitelstva/", tone: "#4b4137",
  },
  {
    key: "maf", short: "Малые формы", long: "Малые архитектурные формы",
    label: "04 / МАФ И БЛАГОУСТРОЙСТВО", title: ["Пространство", "для игры."],
    body: "HPL-панели для игровых площадок и других малых архитектурных форм.",
    cta: "Для благоустройства", href: applications + "hpl-dlya-malyix-arxitekturnyix-form/", tone: "#434b38",
  },
  {
    key: "cleanrooms", short: "Чистые помещения", long: "Решения для чистых помещений",
    label: "05 / ЧИСТЫЕ ПОМЕЩЕНИЯ", title: ["Чистые", "помещения."],
    body: "Облицовка стен и отделка рабочих пространств.",
    cta: "Для чистых помещений", href: applications + "hpl-plastik-dlya-chistyh-pomeschenij/", tone: "#4a5a60",
  },
  {
    key: "transport", short: "Транспорт", long: "Решения для транспорта",
    label: "06 / ТРАНСПОРТ", title: ["Интерьеры", "в движении."],
    body: "HPL в отделке пассажирского салона и его мебели.",
    cta: "Для транспорта", href: applications + "hpl-plastik-dlya-transporta/", tone: "#4a423b",
  },
] as const;

export function mediaPath(key: string, mobile: boolean, type: "mp4" | "jpg") {
  const versionedBase = key === "factory" ? "/media/lemark/v12"
    : key === "transport" ? "/media/lemark/v11" : mediaBase;
  return versionedBase + "/" + key + "-" + (mobile ? "mobile" : "desktop") + "." + type;
}
