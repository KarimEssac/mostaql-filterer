(() => {
  "use strict";

  const STORAGE_KEY = "mostaqlFiltererState";
  const DEFAULT_STATE = {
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

  const categoryFallbacks = [
    ["business", "أعمال وخدمات استشارية"],
    ["development", "برمجة، تطوير المواقع والتطبيقات"],
    ["ai-machine-learning", "ذكاء اصطناعي وتعلم الآلة"],
    ["engineering-architecture", "هندسة، عمارة وتصميم داخلي"],
    ["design", "تصميم، فيديو وصوتيات"],
    ["marketing", "تسويق إلكتروني ومبيعات"],
    ["writing-translation", "كتابة، تحرير، ترجمة ولغات"],
    ["support", "دعم، مساعدة وإدخال بيانات"],
    ["training", "تدريب وتعليم عن بعد"]
  ];

  let state = { ...DEFAULT_STATE };
  let observer = null;
  let bootstrapObserver = null;
  let isFetching = false;
  let initialized = false;
  let hasAppliedFilters = false;
  let latestStatus = "";
  const PAGE_FETCH_DELAY_MS = 900;
  const DETAIL_FETCH_DELAY_MS = 650;

  const storage = {
    async get() {
      if (!globalThis.chrome?.storage?.local) return { ...DEFAULT_STATE };
      const result = await chrome.storage.local.get(STORAGE_KEY);
      return { ...DEFAULT_STATE, ...(result[STORAGE_KEY] || {}) };
    },
    async set(nextState) {
      if (!globalThis.chrome?.storage?.local) return;
      await chrome.storage.local.set({ [STORAGE_KEY]: nextState });
    }
  };

  function normalize(value) {
    return String(value || "").replace(/\s+/g, " ").trim();
  }

  function byTextSelector(selector, text) {
    return [...document.querySelectorAll(selector)].find((node) =>
      normalize(node.textContent || node.value || node.getAttribute("aria-label")).includes(text)
    );
  }

  function numberOrBlank(value) {
    if (value === "" || value == null) return "";
    const numeric = Number(String(value).replace(/[^\d.]/g, ""));
    return Number.isFinite(numeric) ? numeric : "";
  }

  function clampNumber(value, min, max, allowBlank = false) {
    if (allowBlank && value === "") return "";
    const numeric = Number(value);
    if (!Number.isFinite(numeric)) return String(min);
    return String(Math.min(max, Math.max(min, Math.trunc(numeric))));
  }

  function getNativeCategories() {
    const inputs = [
      ...document.querySelectorAll('input[data-filter="category"], input[name="categories[]"]')
    ];

    if (!inputs.length) {
      return categoryFallbacks.map(([value, label]) => ({ value, label }));
    }

    return inputs.map((input) => ({
      value: input.value,
      label:
        normalize(input.closest("label")?.textContent) ||
        normalize(document.querySelector(`label[for="${CSS.escape(input.id)}"]`)?.textContent) ||
        input.value
    }));
  }

  function getInsertionTarget() {
    const sortInput = document.querySelector('input[data-filter="sort"]');
    const sortWrap = sortInput?.parentElement?.querySelector(".dropdown.btn-group") || sortInput?.parentElement;
    if (sortWrap?.parentElement) return { target: sortWrap, mode: "after" };

    const sortButton = byTextSelector("button", "الأحدث");
    const buttonWrap = sortButton?.closest(".dropdown, .btn-group");
    if (buttonWrap?.parentElement) return { target: buttonWrap, mode: "after" };

    const header = document.querySelector(".header_action-wide-container, .heada__actions, .page-title");
    if (header) return { target: header, mode: "append" };

    const collection = document.querySelector('[data-filter="collection"], tr.project-row');
    const parent = collection?.closest(".row, .container-fluid, .carda, table")?.parentElement;
    if (parent) return { target: parent, mode: "prepend" };

    return null;
  }

  function makeInput(name, label, value) {
    const wrap = document.createElement("label");
    wrap.className = "mf-field";

    const span = document.createElement("span");
    span.className = "mf-label";
    span.textContent = label;

    const input = document.createElement("input");
    input.className = "mf-input";
    input.type = "number";
    input.min = "0";
    input.inputMode = "numeric";
    input.dataset.mfField = name;
    input.value = value || "";

    wrap.append(span, input);
    return wrap;
  }

  function renderPanel(root) {
    const categories = getNativeCategories();
    root.innerHTML = "";

    const button = document.createElement("button");
    button.type = "button";
    button.className = "mf-button";
    button.textContent = "فلتر مستقل";
    button.setAttribute("aria-expanded", "false");

    const panel = document.createElement("div");
    panel.className = "mf-panel";
    panel.hidden = true;

    const title = document.createElement("h3");
    title.className = "mf-title";
    title.textContent = "فلترة المشاريع";

    const budgetGrid = document.createElement("div");
    budgetGrid.className = "mf-grid";
    budgetGrid.append(
      makeInput("budgetMin", "أقل ميزانية ($)", state.budgetMin),
      makeInput("budgetMax", "أعلى ميزانية ($)", state.budgetMax)
    );

    const proposalGrid = document.createElement("div");
    proposalGrid.className = "mf-grid";
    proposalGrid.append(
      makeInput("proposalsMin", "أقل عروض", state.proposalsMin),
      makeInput("proposalsMax", "أعلى عروض", state.proposalsMax)
    );

    const fetchGrid = document.createElement("div");
    fetchGrid.className = "mf-grid";
    fetchGrid.append(
      makeInput("pagesToFetch", "عدد الصفحات", state.pagesToFetch || "1"),
      makeInput("hiringRateMin", "أقل معدل توظيف %", state.hiringRateMin)
    );

    const includeUnratedWrap = document.createElement("label");
    includeUnratedWrap.className = "mf-inline-check";

    const includeUnratedInput = document.createElement("input");
    includeUnratedInput.type = "checkbox";
    includeUnratedInput.checked = Boolean(state.includeUnratedHiring);
    includeUnratedInput.dataset.mfField = "includeUnratedHiring";

    const includeUnratedText = document.createElement("span");
    includeUnratedText.textContent = "تضمين العملاء الذين لم يحسب معدلهم بعد";

    includeUnratedWrap.append(includeUnratedInput, includeUnratedText);

    const ageGrid = document.createElement("div");
    ageGrid.className = "mf-grid";
    ageGrid.append(
      makeInput("maxAgeDays", "أحدث من عدد أيام", state.maxAgeDays),
      document.createElement("span")
    );

    const categoryField = document.createElement("div");
    categoryField.className = "mf-field";

    const categoryLabel = document.createElement("span");
    categoryLabel.className = "mf-label";
    categoryLabel.textContent = "التصنيف";

    const categoryList = document.createElement("div");
    categoryList.className = "mf-category-list";

    for (const category of categories) {
      const label = document.createElement("label");
      label.className = "mf-category";

      const checkbox = document.createElement("input");
      checkbox.type = "checkbox";
      checkbox.value = category.value;
      checkbox.checked = state.categories.includes(category.value);
      checkbox.dataset.mfCategory = "true";

      const text = document.createElement("span");
      text.textContent = category.label;

      label.append(checkbox, text);
      categoryList.append(label);
    }

    categoryField.append(categoryLabel, categoryList);

    const actions = document.createElement("div");
    actions.className = "mf-actions";

    const apply = document.createElement("button");
    apply.type = "button";
    apply.className = "mf-action mf-action-primary";
    apply.textContent = "تطبيق";

    const reset = document.createElement("button");
    reset.type = "button";
    reset.className = "mf-action";
    reset.textContent = "إعادة ضبط";

    actions.append(apply, reset);

    const summary = document.createElement("div");
    summary.className = "mf-summary";
    summary.dataset.mfSummary = "true";

    const status = document.createElement("div");
    status.className = "mf-status";
    status.dataset.mfStatus = "true";

    panel.append(title, budgetGrid, proposalGrid, fetchGrid, includeUnratedWrap, ageGrid, categoryField, actions, summary, status);
    root.append(button, panel);

    button.addEventListener("click", () => {
      panel.hidden = !panel.hidden;
      button.setAttribute("aria-expanded", String(!panel.hidden));
    });

    panel.addEventListener("input", updateStateFromPanel);
    panel.addEventListener("change", updateStateFromPanel);
    apply.addEventListener("click", () => applyFilters({ syncNative: true }));
    reset.addEventListener("click", resetFilters);

    const pagesInput = panel.querySelector('[data-mf-field="pagesToFetch"]');
    const hiringInput = panel.querySelector('[data-mf-field="hiringRateMin"]');
    const ageInput = panel.querySelector('[data-mf-field="maxAgeDays"]');
    if (pagesInput) {
      pagesInput.min = "1";
      pagesInput.max = "100";
    }
    if (hiringInput) {
      hiringInput.min = "0";
      hiringInput.max = "100";
    }
    if (ageInput) {
      ageInput.min = "1";
    }

    updateSummary();
  }

  function updateStateFromPanel(event) {
    const panel = event.currentTarget;
    state = {
      ...state,
      budgetMin: panel.querySelector('[data-mf-field="budgetMin"]')?.value || "",
      budgetMax: panel.querySelector('[data-mf-field="budgetMax"]')?.value || "",
      proposalsMin: panel.querySelector('[data-mf-field="proposalsMin"]')?.value || "",
      proposalsMax: panel.querySelector('[data-mf-field="proposalsMax"]')?.value || "",
      pagesToFetch: clampNumber(panel.querySelector('[data-mf-field="pagesToFetch"]')?.value || "1", 1, 100),
      hiringRateMin: clampNumber(panel.querySelector('[data-mf-field="hiringRateMin"]')?.value || "", 0, 100, true),
      includeUnratedHiring: Boolean(panel.querySelector('[data-mf-field="includeUnratedHiring"]')?.checked),
      maxAgeDays: clampNumber(panel.querySelector('[data-mf-field="maxAgeDays"]')?.value || "", 1, 3650, true),
      categories: [...panel.querySelectorAll("[data-mf-category]:checked")].map((input) => input.value)
    };
    storage.set(state);
    updateSummary();
  }

  function updateSummary() {
    const summary = getSummaryText();
    if (summary) sendRuntimeMessage({ type: "MF_STATUS", status: latestStatus, summary });
  }

  function getSummaryText() {
    const visible = document.querySelectorAll("tr.project-row:not(.mf-hidden-row)").length;
    const total = document.querySelectorAll("tr.project-row").length;
    return total ? `المعروض الآن: ${visible} من ${total} مشروع` : "";
  }

  function parseProposalCount(row) {
    const text = normalize(row.textContent);
    if (text.includes("أضف أول عرض")) return 0;

    const match = text.match(/(\d+)\s*(?:عرض|عروض|عروضاً)/);
    return match ? Number(match[1]) : 0;
  }

  function parseAgeHours(row) {
    const timeText = normalize(row.querySelector("time")?.textContent || row.textContent);
    const match = timeText.match(/منذ\s+(\d+)?\s*(دقيقة|دقائق|ساعة|ساعات|يوم|أيام|أسبوع|أسابيع|شهر|أشهر)/);
    if (!match) {
      if (timeText.includes("الآن") || timeText.includes("لحظات")) return 0;
      return "";
    }

    const value = Number(match[1] || 1);
    if (!Number.isFinite(value)) return "";

    const unit = match[2];
    if (unit === "دقيقة" || unit === "دقائق") return value / 60;
    if (unit === "ساعة" || unit === "ساعات") return value;
    if (unit === "يوم" || unit === "أيام") return value * 24;
    if (unit === "أسبوع" || unit === "أسابيع") return value * 24 * 7;
    if (unit === "شهر" || unit === "أشهر") return value * 24 * 30;

    return "";
  }

  function applyClientFilters() {
    const budgetMin = numberOrBlank(state.budgetMin);
    const budgetMax = numberOrBlank(state.budgetMax);
    const min = numberOrBlank(state.proposalsMin);
    const max = numberOrBlank(state.proposalsMax);
    const hiringMin = numberOrBlank(state.hiringRateMin);
    const maxAgeDays = numberOrBlank(state.maxAgeDays);
    const maxAgeHours = maxAgeDays === "" ? "" : maxAgeDays * 24;

    for (const row of document.querySelectorAll("tr.project-row")) {
      const count = parseProposalCount(row);
      const belowMin = min !== "" && count < min;
      const aboveMax = max !== "" && count > max;
      const ageHours = parseAgeHours(row);
      const tooOld = maxAgeHours !== "" && (ageHours === "" || ageHours > maxAgeHours);

      const rowBudgetMin = row.dataset.mfBudgetMin === "" ? "" : Number(row.dataset.mfBudgetMin);
      const rowBudgetMax = row.dataset.mfBudgetMax === "" ? "" : Number(row.dataset.mfBudgetMax);
      const budgetFilterActive = budgetMin !== "" || budgetMax !== "";
      const hasBudget = Number.isFinite(rowBudgetMin) && Number.isFinite(rowBudgetMax);
      const budgetMatches =
        !budgetFilterActive ||
        !hasBudget ||
        rangesOverlap(rowBudgetMin, rowBudgetMax, budgetMin, budgetMax);

      const hiringRate = row.dataset.mfHiringRate === "" ? "" : Number(row.dataset.mfHiringRate);
      const unratedHiring = hiringRate === "" || !Number.isFinite(hiringRate);
      const belowHiring = hiringMin !== "" && (
        (unratedHiring && !state.includeUnratedHiring) ||
        (!unratedHiring && hiringRate < hiringMin)
      );

      row.classList.toggle(
        "mf-hidden-row",
        belowMin || aboveMax || tooOld || !budgetMatches || belowHiring
      );
    }
  }

  function rangesOverlap(projectMin, projectMax, filterMin, filterMax) {
    const requestedMin = filterMin === "" ? Number.NEGATIVE_INFINITY : filterMin;
    const requestedMax = filterMax === "" ? Number.POSITIVE_INFINITY : filterMax;
    return projectMax >= requestedMin && projectMin <= requestedMax;
  }

  function setNativeValue(selector, value) {
    const input = document.querySelector(selector);
    if (!input || value === "") return;
    input.value = String(value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
    input.dispatchEvent(new Event("change", { bubbles: true }));
  }

  function syncNativeFilters() {
    setNativeValue('#project__budget_min, [data-filter="budgetMin"]', state.budgetMin);
    setNativeValue('#project__budget_max, [data-filter="budgetMax"]', state.budgetMax);

    if (state.categories.length > 1) return;

    const selected = new Set(state.categories);
    for (const input of document.querySelectorAll('input[data-filter="category"], input[name="categories[]"]')) {
      const shouldCheck = selected.has(input.value);
      if (input.checked !== shouldCheck) {
        input.checked = shouldCheck;
        input.dispatchEvent(new Event("change", { bubbles: true }));
      }
    }
  }

  function applyUrlFallback() {
    const url = new URL(location.href);
    const params = url.searchParams;

    params.delete("page");
    setOrDelete(params, "budget_min", state.budgetMin);
    setOrDelete(params, "budget_max", state.budgetMax);
    params.delete("category");
    params.delete("categories[]");
    if (state.categories.length === 1) {
      params.append("category", state.categories[0]);
    }

    history.replaceState(null, "", url);
  }

  function setOrDelete(params, key, value) {
    if (value === "" || value == null) {
      params.delete(key);
    } else {
      params.set(key, value);
    }
  }

  async function applyFilters({ syncNative }) {
    hasAppliedFilters = true;
    if (syncNative) {
      syncNativeFilters();
      applyUrlFallback();
    }

    if (Number(state.pagesToFetch || 1) > 1 || state.categories.length > 1) {
      await fetchProjectPages();
    } else if (syncNative && shouldReadProjectDetails()) {
      await hydrateProjectDetails(prepareExistingRows());
    }

    applyClientFilters();
    updateSummary();
  }

  function shouldReadProjectDetails() {
    return state.hiringRateMin !== "" || state.budgetMin !== "" || state.budgetMax !== "";
  }

  function prepareExistingRows() {
    return [...document.querySelectorAll("tr.project-row")].map((row) => {
      row.dataset.mfProjectUrl = canonicalProjectUrl(getProjectUrl(row));
      return row;
    });
  }

  function resetFilters() {
    state = { ...DEFAULT_STATE };
    storage.set(state);
    for (const input of document.querySelectorAll(".mf-input")) input.value = "";
    const pagesInput = document.querySelector('[data-mf-field="pagesToFetch"]');
    if (pagesInput) pagesInput.value = "1";
    const includeUnratedInput = document.querySelector('[data-mf-field="includeUnratedHiring"]');
    if (includeUnratedInput) includeUnratedInput.checked = false;
    for (const input of document.querySelectorAll("[data-mf-category]")) input.checked = false;
    for (const row of document.querySelectorAll("tr.project-row")) row.classList.remove("mf-hidden-row");
    setStatus("");
    hasAppliedFilters = false;
    updateSummary();
  }

  async function fetchProjectPages() {
    if (isFetching) return;
    isFetching = true;

    try {
      const pages = Number(clampNumber(state.pagesToFetch || "1", 1, 100));
      const collection = document.querySelector('[data-filter="collection"]');
      if (!collection) return;

      const allRows = [];
      const seenProjects = new Set();
      const pageCounts = [];
      const categoryFetches = state.categories.length ? state.categories : [""];
      let requestCount = 0;

      for (const category of categoryFetches) {
        for (let page = 1; page <= pages; page += 1) {
          if (requestCount > 0) await delay(PAGE_FETCH_DELAY_MS);
          const categoryLabel = category ? ` للتصنيف ${category}` : "";
          setStatus(`جاري جلب الصفحة ${page} من ${pages}${categoryLabel}...`);
          const doc = await fetchPageDocument(page, category);
          const rows = cloneRowsFromDocument(doc, page, category);
          let added = 0;

          for (const row of rows) {
            const projectUrl = row.dataset.mfProjectUrl;
            if (!projectUrl || seenProjects.has(projectUrl)) continue;
            seenProjects.add(projectUrl);
            allRows.push(row);
            added += 1;
          }

          pageCounts.push(`${category || "all"} ${page}: ${added}`);
          requestCount += 1;
        }
      }

      collection.replaceChildren(...allRows);
      updateSummary();
      const sourceLabel = state.categories.length > 1 ? `${pages} صفحة لكل من ${categoryFetches.length} تصنيف` : `${pages} صفحة`;
      setStatus(`تم جلب ${allRows.length} مشروع من ${sourceLabel}. جاري تطبيق الفلاتر...`);

      if (shouldReadProjectDetails()) {
        await hydrateProjectDetails(allRows);
      }

      applyClientFilters();
      updateSummary();
      const visible = document.querySelectorAll("tr.project-row:not(.mf-hidden-row)").length;
      setStatus(`تم جلب ${allRows.length} مشروع من ${sourceLabel}. المطابق للفلاتر: ${visible}. الصفحات: ${pageCounts.join("، ")}.`);
    } finally {
      isFetching = false;
    }
  }

  async function fetchPageDocument(page, category = "") {
    const url = buildProjectsPageUrl(page, category);
    const response = await fetch(url.toString(), {
      credentials: "include",
      headers: {
        "Accept": "text/html,application/xhtml+xml",
        "Cache-Control": "no-cache"
      }
    });
    const text = await response.text();
    const html = extractHtmlFromResponse(text);
    return new DOMParser().parseFromString(html, "text/html");
  }

  function buildProjectsPageUrl(page, category = "") {
    const url = new URL(location.href);
    url.pathname = category ? getCategoryPath(category) : "/projects";
    url.searchParams.set("page", String(page));
    setOrDelete(url.searchParams, "budget_min", state.budgetMin);
    setOrDelete(url.searchParams, "budget_max", state.budgetMax);
    url.searchParams.delete("project__budget_min");
    url.searchParams.delete("project__budget_max");

    url.searchParams.delete("category");
    url.searchParams.delete("categories[]");
    if (category && !isSlugValue(category)) {
      url.searchParams.append("category", category);
    }

    return url;
  }

  function getCategoryPath(category) {
    if (!isSlugValue(category)) return "/projects";
    return `/projects/${encodeURIComponent(category)}`;
  }

  function isSlugValue(value) {
    return /^[a-z0-9][a-z0-9_-]*$/i.test(String(value || ""));
  }

  function extractHtmlFromResponse(text) {
    try {
      const payload = JSON.parse(text);
      return payload.html || payload.content || payload.view || payload.data || text;
    } catch {
      return text;
    }
  }

  function cloneRowsFromDocument(doc, page, category = "") {
    return [...doc.querySelectorAll("tr.project-row")].map((row) => {
      const clone = document.importNode(row, true);
      clone.classList.remove("mf-hidden-row");
      clone.dataset.mfFetchedPage = String(page);
      clone.dataset.mfFetchedCategory = category;
      clone.dataset.mfProjectUrl = canonicalProjectUrl(getProjectUrl(clone));
      return clone;
    });
  }

  function getProjectUrl(row) {
    return row.querySelector('a[href*="/project/"]')?.href || "";
  }

  function canonicalProjectUrl(url) {
    if (!url) return "";
    const parsed = new URL(url, location.origin);
    parsed.hash = "";
    parsed.search = "";
    return parsed.toString();
  }

  async function hydrateProjectDetails(rows) {
    const targets = rows.filter((row) => row.dataset.mfProjectUrl && (
      row.dataset.mfHiringRate == null ||
      row.dataset.mfBudgetMin == null ||
      row.dataset.mfBudgetMax == null
    ));
    const total = targets.length;
      let done = 0;
      for (const current of targets) {
        if (done > 0) await delay(DETAIL_FETCH_DELAY_MS);
        current.dataset.mfHiringRate = "";
        current.dataset.mfHiringRateLabel = "لم يحسب بعد";
        current.dataset.mfBudgetMin = "";
        current.dataset.mfBudgetMax = "";

        try {
          const meta = await fetchProjectMeta(current.dataset.mfProjectUrl);
          current.dataset.mfHiringRate = meta.hiringRate.value === "" ? "" : String(meta.hiringRate.value);
          current.dataset.mfHiringRateLabel = meta.hiringRate.label;
          current.dataset.mfBudgetMin = meta.budget.min === "" ? "" : String(meta.budget.min);
          current.dataset.mfBudgetMax = meta.budget.max === "" ? "" : String(meta.budget.max);
        } catch {
          current.dataset.mfHiringRate = "";
          current.dataset.mfHiringRateLabel = "غير متاح";
          current.dataset.mfBudgetMin = "";
          current.dataset.mfBudgetMax = "";
        }

        done += 1;
        setStatus(`جاري قراءة تفاصيل المشاريع ${done} من ${total}...`);
        applyClientFilters();
        updateSummary();
      }
  }

  async function fetchProjectMeta(url) {
    const response = await fetch(url, { credentials: "include" });
    const html = await response.text();
    const doc = new DOMParser().parseFromString(html, "text/html");
    const text = normalize(doc.body?.textContent || "");
    return {
      budget: parseBudget(text),
      hiringRate: parseHiringRate(text)
    };
  }

  function parseHiringRate(text) {
    const index = text.indexOf("معدل التوظيف");
    if (index < 0) return { value: "", label: "غير متاح" };

    const snippet = text.slice(index, index + 90);
    if (snippet.includes("لم يحسب بعد")) return { value: "", label: "لم يحسب بعد" };

    const percent = snippet.match(/(\d+(?:[.,]\d+)?)\s*%/);
    if (percent) {
      const value = Number(percent[1].replace(",", "."));
      return { value: Number.isFinite(value) ? value : "", label: `${percent[1]}%` };
    }

    const numeric = snippet.match(/(\d+(?:[.,]\d+)?)/);
    if (numeric) {
      const value = Number(numeric[1].replace(",", "."));
      return { value: Number.isFinite(value) ? value : "", label: numeric[1] };
    }

    return { value: "", label: "غير متاح" };
  }

  function parseBudget(text) {
    const index = text.indexOf("الميزانية");
    if (index < 0) return { min: "", max: "" };

    const snippet = text.slice(index, index + 120);
    const amounts = [...snippet.matchAll(/\$?\s*(\d+(?:[.,]\d+)?)/g)]
      .map((match) => Number(match[1].replace(",", ".")))
      .filter(Number.isFinite);

    if (!amounts.length) return { min: "", max: "" };
    if (amounts.length === 1) return { min: amounts[0], max: amounts[0] };

    return {
      min: Math.min(amounts[0], amounts[1]),
      max: Math.max(amounts[0], amounts[1])
    };
  }

  function setStatus(message) {
    latestStatus = message;
    sendRuntimeMessage({ type: "MF_STATUS", status: latestStatus, summary: getSummaryText() });
  }

  async function init() {
    if (!location.hostname.endsWith("mostaql.com") || !location.pathname.startsWith("/projects")) return;
    if (initialized) {
      watchProjectCollection();
      return;
    }

    state = await storage.get();
    initialized = true;
    watchProjectCollection();

    if (bootstrapObserver) {
      bootstrapObserver.disconnect();
      bootstrapObserver = null;
    }
  }

  function watchProjectCollection() {
    const collection = document.querySelector('[data-filter="collection"]');
    if (!collection || observer) return;
    observer = new MutationObserver(() => {
      if (isFetching) return;
      if (hasAppliedFilters) applyClientFilters();
      updateSummary();
    });
    observer.observe(collection, { childList: true, subtree: true });
  }

  function boot() {
    init();
    if (!initialized && !bootstrapObserver) {
      bootstrapObserver = new MutationObserver(() => init());
      bootstrapObserver.observe(document.documentElement, { childList: true, subtree: true });
      setTimeout(() => {
        if (bootstrapObserver) {
          bootstrapObserver.disconnect();
          bootstrapObserver = null;
        }
      }, 15000);
    }
  }

  function delay(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  function getContext() {
    return {
      state,
      categories: getNativeCategories(),
      summary: getSummaryText(),
      status: latestStatus
    };
  }

  function sendRuntimeMessage(message) {
    if (!globalThis.chrome?.runtime?.sendMessage) return;
    chrome.runtime.sendMessage(message).catch(() => {});
  }

  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (!message?.type?.startsWith("MF_")) return false;

    (async () => {
      await init();

      if (message.type === "MF_GET_CONTEXT") {
        sendResponse(getContext());
        return;
      }

      if (message.type === "MF_UPDATE_STATE") {
        state = { ...DEFAULT_STATE, ...(message.state || {}) };
        await storage.set(state);
        sendResponse(getContext());
        return;
      }

      if (message.type === "MF_APPLY") {
        state = { ...DEFAULT_STATE, ...(message.state || {}) };
        await storage.set(state);
        await applyFilters({ syncNative: true });
        sendResponse(getContext());
        return;
      }

      if (message.type === "MF_RESET") {
        resetFilters();
        sendResponse(getContext());
        return;
      }

      sendResponse(getContext());
    })().catch((error) => {
      sendResponse({ error: error?.message || String(error), ...getContext() });
    });

    return true;
  });

  boot();
})();
