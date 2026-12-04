globalThis.MostaqlProjects = (() => {
  "use strict";

  const ORIGIN = "https://mostaql.com";
  const FILTER_KEY = "mostaqlFiltererState";
  const ALERT_KEY = "mostaqlFiltererAlerts";
  const WATCH_KEY = "mostaqlFiltererWatch";
  const DEFAULT_ALERTS = { enabled: false, mode: "categories", session: null };
  const DEFAULT_FILTERS = {
    budgetMin: "",
    budgetMax: "",
    proposalsMin: "",
    proposalsMax: "",
    pagesToFetch: "1",
    hiringRateMin: "",
    includeUnratedHiring: false,
    maxAgeDays: "",
    categories: []
  };
  const CATEGORIES = [
    { value: "business", label: "أعمال وخدمات استشارية" },
    { value: "development", label: "برمجة، تطوير المواقع والتطبيقات" },
    { value: "ai-machine-learning", label: "ذكاء اصطناعي وتعلم الآلة" },
    { value: "engineering-architecture", label: "هندسة، عمارة وتصميم داخلي" },
    { value: "design", label: "تصميم، فيديو وصوتيات" },
    { value: "marketing", label: "تسويق إلكتروني ومبيعات" },
    { value: "writing-translation", label: "كتابة، تحرير، ترجمة ولغات" },
    { value: "support", label: "دعم، مساعدة وإدخال بيانات" },
    { value: "training", label: "تدريب وتعليم عن بعد" }
  ];

  function normalize(value) {
    return String(value || "").replace(/\s+/g, " ").trim();
  }

  function clampNumber(value, min, max, allowBlank = false) {
    if (allowBlank && value === "") return "";
    const numeric = Number(value);
    if (!Number.isFinite(numeric)) return String(min);
    return String(Math.min(max, Math.max(min, Math.trunc(numeric))));
  }

  async function readFilters() {
    const data = await chrome.storage.local.get(FILTER_KEY);
    return { ...DEFAULT_FILTERS, ...data[FILTER_KEY] };
  }

  function writeFilters(state) {
    return chrome.storage.local.set({ [FILTER_KEY]: state });
  }

  function numberOrBlank(value) {
    if (value === "" || value == null) return "";
    const numeric = Number(value);
    return Number.isFinite(numeric) ? numeric : "";
  }

  function getCriteria(state) {
    const budgetMin = numberOrBlank(state.budgetMin);
    const budgetMax = numberOrBlank(state.budgetMax);
    const hiringMin = numberOrBlank(state.hiringRateMin);
    const maxAgeDays = numberOrBlank(state.maxAgeDays);
    const hasBudget = budgetMin !== "" || budgetMax !== "";
    return {
      budgetMin,
      budgetMax,
      proposalsMin: numberOrBlank(state.proposalsMin),
      proposalsMax: numberOrBlank(state.proposalsMax),
      hiringMin,
      maxAgeHours: maxAgeDays === "" ? "" : maxAgeDays * 24,
      includeUnratedHiring: state.includeUnratedHiring,
      hasBudget,
      needsDetails: hasBudget || hiringMin !== ""
    };
  }

  function parseProposalCount(row) {
    const text = normalize(row.textContent);
    if (text.includes("أضف أول عرض") || text.includes("لا توجد عروض")) return 0;
    const match = text.match(/(\d+)\s*(?:عرض|عروض)/);
    if (match) return Number(match[1]);
    if (/عرض(?:ان|ين)/.test(text)) return 2;
    if (text.includes("عرض واحد")) return 1;
    return "";
  }

  function parseAgeHours(row) {
    const text = normalize(row.querySelector("time")?.textContent || row.textContent);
    const match = text.match(/منذ\s+(?:(\d+)\s*)?(ثوان|ثانية|ثانيتين|دقيقتين|دقيقة|دقائق|ساعتين|ساعة|ساعات|يومين|يوم|أيام|أسبوعين|أسبوع|أسابيع|شهرين|شهر|أشهر|سنتين|سنة|سنوات)/);
    if (!match) return /الآن|لحظات/.test(text) ? 0 : "";
    const units = {
      ثوان: 1 / 3600, ثانية: 1 / 3600, ثانيتين: 2 / 3600,
      دقيقة: 1 / 60, دقائق: 1 / 60, دقيقتين: 2 / 60,
      ساعة: 1, ساعات: 1, ساعتين: 2,
      يوم: 24, أيام: 24, يومين: 48,
      أسبوع: 168, أسابيع: 168, أسبوعين: 336,
      شهر: 720, أشهر: 720, شهرين: 1440,
      سنة: 8760, سنوات: 8760, سنتين: 17520
    };
    return Number(match[1] || 1) * units[match[2]];
  }

  function matchesListing({ proposals, ageHours }, criteria) {
    const { proposalsMin, proposalsMax, maxAgeHours } = criteria;
    if (proposalsMin !== "" && (proposals === "" || proposals < proposalsMin)) return false;
    if (proposalsMax !== "" && (proposals === "" || proposals > proposalsMax)) return false;
    return maxAgeHours === "" || (ageHours !== "" && ageHours <= maxAgeHours);
  }

  function matchesDetails({ budget, hiringRate }, criteria, { allowUnknown = false } = {}) {
    if (criteria.hasBudget) {
      const hasBudget = Number.isFinite(budget.min) && Number.isFinite(budget.max);
      if (!hasBudget && !allowUnknown) return false;
      if (hasBudget && (budget.max < (criteria.budgetMin === "" ? -Infinity : criteria.budgetMin) ||
          budget.min > (criteria.budgetMax === "" ? Infinity : criteria.budgetMax))) return false;
    }
    if (criteria.hiringMin === "") return true;
    if (Number.isFinite(hiringRate.value)) return hiringRate.value >= criteria.hiringMin;
    return criteria.includeUnratedHiring && (allowUnknown || hiringRate.label === "لم يحسب بعد");
  }

  function setOrDelete(params, key, value) {
    if (value === "" || value == null) {
      params.delete(key);
    } else {
      params.set(key, value);
    }
  }

  function buildProjectsPageUrl(base, page, category, filters = {}) {
    const url = new URL(base);
    const slug = /^[a-z0-9][a-z0-9_-]*$/i.test(category);
    url.pathname = slug ? `/projects/${encodeURIComponent(category)}` : "/projects";
    url.searchParams.set("page", String(page));
    setOrDelete(url.searchParams, "budget_min", filters.budgetMin);
    setOrDelete(url.searchParams, "budget_max", filters.budgetMax);
    for (const key of ["project__budget_min", "project__budget_max", "category", "categories[]"]) {
      url.searchParams.delete(key);
    }
    if (category && !slug) url.searchParams.set("category", category);
    return url;
  }

  function parseDocument(text) {
    let html = text;
    try {
      const payload = JSON.parse(text);
      html = [payload?.html, payload?.content, payload?.view, payload?.data].find((value) =>
        typeof value === "string" && value
      ) || text;
    } catch {
      // Mostaql usually returns HTML directly.
    }
    return new DOMParser().parseFromString(html, "text/html");
  }

  function parseHiringRate(text) {
    const index = text.indexOf("معدل التوظيف");
    if (index < 0) return { value: "", label: "غير متاح" };
    const snippet = text.slice(index, index + 90);
    if (snippet.includes("لم يحسب بعد")) return { value: "", label: "لم يحسب بعد" };
    const match = snippet.match(/(\d+(?:[.,]\d+)?)\s*[%٪]/) || snippet.match(/(\d+(?:[.,]\d+)?)/);
    return match
      ? { value: Number(match[1].replace(",", ".")), label: match[0].trim() }
      : { value: "", label: "غير متاح" };
  }

  function parseBudget(text) {
    const match = text.match(/الميزانية\s*[:：]?\s*\$?\s*(\d+(?:[.,]\d+)*)\s*\$?(?:\s*[-–—]\s*\$?\s*(\d+(?:[.,]\d+)*))?/);
    if (!match) return { min: "", max: "" };
    const toAmount = (value) => Number(value.replace(/,(?=\d{3}(?:\D|$))/g, "").replace(",", "."));
    const first = toAmount(match[1]);
    const last = toAmount(match[2] || match[1]);
    return { min: Math.min(first, last), max: Math.max(first, last) };
  }

  function parseProjectMeta(doc) {
    const text = normalize(doc.body?.textContent);
    return { budget: parseBudget(text), hiringRate: parseHiringRate(text) };
  }

  function getProjectLink(href) {
    if (!href) return null;
    try {
      const url = new URL(href, ORIGIN);
      const match = url.pathname.match(/^\/project\/(\d+)(?:-[^/]+)?\/?$/);
      if (url.origin !== ORIGIN || url.username || url.password || !match) return null;
      const id = Number(match[1]);
      if (!Number.isSafeInteger(id) || id <= 0) return null;
      url.search = "";
      url.hash = "";
      return { id, url: url.href };
    } catch {
      return null;
    }
  }

  return {
    ORIGIN, FILTER_KEY, ALERT_KEY, WATCH_KEY, DEFAULT_ALERTS, DEFAULT_FILTERS, CATEGORIES,
    normalize, clampNumber, readFilters, writeFilters, numberOrBlank, getCriteria, parseProposalCount,
    parseAgeHours, matchesListing, matchesDetails, setOrDelete, buildProjectsPageUrl,
    parseDocument, parseProjectMeta, getProjectLink
  };
})();
