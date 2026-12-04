(() => {
  "use strict";

  const {
    ORIGIN, ALERT_KEY, WATCH_KEY, DEFAULT_ALERTS, DEFAULT_FILTERS,
    CATEGORIES, clampNumber, readFilters, writeFilters
  } = MostaqlProjects;
  const REPO_URL = "https://github.com/KarimEssac/mostaql-filterer";
  const REMOTE_MANIFEST_URL = "https://raw.githubusercontent.com/KarimEssac/mostaql-filterer/main/manifest.json";
  const UPDATE_DISMISSED_KEY = "mostaqlFiltererUpdateDismissed";

  const form = document.getElementById("filterForm");
  const tabStatus = document.getElementById("tabStatus");
  const categoryList = document.getElementById("categoryList");
  const resetButton = document.getElementById("resetButton");
  const openProjects = document.getElementById("openProjects");
  const githubButton = document.getElementById("githubButton");
  const updateOverlay = document.getElementById("updateOverlay");
  const updateMessage = document.getElementById("updateMessage");
  const visitUpdate = document.getElementById("visitUpdate");
  const dismissUpdate = document.getElementById("dismissUpdate");
  const summary = document.getElementById("summary");
  const status = document.getElementById("status");
  const alertsEnabled = document.getElementById("alertsEnabled");
  const alertsMode = document.getElementById("alertsMode");
  const alertsStatus = document.getElementById("alertsStatus");
  const applyButton = form.querySelector('[type="submit"]');

  let targetTabId = null;
  let state = { ...DEFAULT_FILTERS };
  let alerts = { ...DEFAULT_ALERTS };
  let watch;

  function readStateFromForm() {
    state = {
      ...state,
      budgetMin: form.querySelector('[data-mf-field="budgetMin"]')?.value || "",
      budgetMax: form.querySelector('[data-mf-field="budgetMax"]')?.value || "",
      proposalsMin: form.querySelector('[data-mf-field="proposalsMin"]')?.value || "",
      proposalsMax: form.querySelector('[data-mf-field="proposalsMax"]')?.value || "",
      pagesToFetch: clampNumber(form.querySelector('[data-mf-field="pagesToFetch"]')?.value || "1", 1, 100),
      hiringRateMin: clampNumber(form.querySelector('[data-mf-field="hiringRateMin"]')?.value || "", 0, 100, true),
      includeUnratedHiring: Boolean(form.querySelector('[data-mf-field="includeUnratedHiring"]')?.checked),
      maxAgeDays: clampNumber(form.querySelector('[data-mf-field="maxAgeDays"]')?.value || "", 1, 3650, true),
      categories: [...form.querySelectorAll("[data-mf-category]:checked")].map((input) => input.value)
    };
    return state;
  }

  function writeStateToForm() {
    for (const [key, value] of Object.entries(state)) {
      const input = form.querySelector(`[data-mf-field="${key}"]`);
      if (!input) continue;
      if (input.type === "checkbox") {
        input.checked = Boolean(value);
      } else {
        input.value = value || "";
      }
    }

    const selected = new Set(state.categories);
    for (const input of form.querySelectorAll("[data-mf-category]")) {
      input.checked = selected.has(input.value);
    }
  }

  function renderCategories(categories) {
    categoryList.textContent = "";
    const options = new Map(categories.map((category) => [category.value, category]));
    for (const value of state.categories) {
      if (!options.has(value)) options.set(value, { value, label: value });
    }
    for (const category of options.values()) {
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
  }

  function sendToContent(message) {
    return chrome.tabs.sendMessage(targetTabId, message);
  }

  async function findProjectsTab() {
    const [active] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (isProjectsUrl(active?.url)) return active;

    const tabs = await chrome.tabs.query({ url: ["https://mostaql.com/projects*", "https://mostaql.com/projects/*"] });
    return tabs[0] || null;
  }

  function isProjectsUrl(url) {
    try {
      const parsed = new URL(url);
      return parsed.origin === ORIGIN && /^\/projects(?:\/|$)/.test(parsed.pathname);
    } catch {
      return false;
    }
  }

  function compareVersions(current, latest) {
    const currentParts = String(current || "0").split(".").map(toVersionPart);
    const latestParts = String(latest || "0").split(".").map(toVersionPart);
    const length = Math.max(currentParts.length, latestParts.length);

    for (let index = 0; index < length; index += 1) {
      const currentPart = currentParts[index] || 0;
      const latestPart = latestParts[index] || 0;
      if (latestPart > currentPart) return 1;
      if (latestPart < currentPart) return -1;
    }

    return 0;
  }

  function toVersionPart(value) {
    const numeric = Number(String(value).replace(/[^\d].*$/, ""));
    return Number.isFinite(numeric) ? numeric : 0;
  }

  async function checkForUpdate() {
    if (!globalThis.chrome?.storage?.local) return;

    const dismissed = await chrome.storage.local.get(UPDATE_DISMISSED_KEY);
    if (dismissed[UPDATE_DISMISSED_KEY]) return;

    try {
      const currentVersion = chrome.runtime.getManifest().version;
      const response = await fetch(REMOTE_MANIFEST_URL, { cache: "no-store" });
      if (!response.ok) return;

      const remoteManifest = await response.json();
      const latestVersion = remoteManifest.version;
      if (compareVersions(currentVersion, latestVersion) <= 0) return;

      updateMessage.textContent = `الإصدار الحالي ${currentVersion}، والإصدار الأحدث على GitHub هو ${latestVersion}. يمكنك تنزيله الآن أو الاستمرار على الإصدار الحالي.`;
      updateOverlay.hidden = false;
    } catch {
      updateOverlay.hidden = true;
    }
  }

  function renderAlertStatus() {
    if (!alerts.enabled) {
      alertsStatus.textContent = "";
    } else if (!state.categories.length) {
      alertsStatus.textContent = "اختر تصنيفًا واحدًا على الأقل لبدء التنبيهات.";
    } else if (watch?.session === alerts.session && watch.failed) {
      alertsStatus.textContent = "تعذر إكمال فحص مستقل. ستتم إعادة المحاولة تلقائيًا.";
    } else if (watch?.session !== alerts.session ||
        state.categories.some((category) => !Object.hasOwn(watch.cursors, category))) {
      alertsStatus.textContent = "جاري تسجيل المشاريع الحالية لبدء التنبيه عن المشاريع الجديدة.";
    } else {
      alertsStatus.textContent = "يتم فحص التصنيفات المحددة كل دقيقة أثناء تشغيل Chrome.";
    }
  }

  function writeAlertsToForm() {
    alertsEnabled.checked = alerts.enabled;
    alertsMode.value = alerts.mode;
    renderAlertStatus();
  }

  async function saveAlerts() {
    const enabled = alertsEnabled.checked;
    const previous = alerts;
    alerts = {
      enabled,
      mode: alertsMode.value,
      session: enabled && !previous.enabled ? crypto.randomUUID() : previous.session
    };
    try {
      renderAlertStatus();
      await chrome.storage.local.set({ [ALERT_KEY]: alerts });
    } catch {
      alerts = previous;
      writeAlertsToForm();
      alertsStatus.textContent = "تعذر حفظ إعدادات التنبيهات.";
    }
  }

  async function init() {
    const [filters, data] = await Promise.all([readFilters(), chrome.storage.local.get([ALERT_KEY, WATCH_KEY])]);
    state = filters;
    alerts = { ...DEFAULT_ALERTS, ...data[ALERT_KEY] };
    watch = data[WATCH_KEY];
    renderCategories(CATEGORIES);
    writeStateToForm();
    writeAlertsToForm();
    alertsEnabled.disabled = false;
    alertsMode.disabled = false;
    form.hidden = false;

    const tab = await findProjectsTab();
    if (!tab?.id) {
      tabStatus.textContent = "افتح صفحة مشاريع مستقل لتطبيق الفلاتر على الصفحة.";
      openProjects.hidden = false;
      return;
    }

    targetTabId = tab.id;
    try {
      const context = await sendToContent({ type: "MF_GET_CONTEXT" });
      if (context.error) throw new Error(context.error);
      renderCategories(context.categories?.length ? context.categories : CATEGORIES);
      writeStateToForm();
      summary.textContent = context.summary || "";
      status.textContent = context.status || "";
      tabStatus.textContent = tab.active ? "متصل بصفحة المشاريع الحالية." : "متصل بصفحة مشاريع مفتوحة في المتصفح.";
      applyButton.disabled = false;
    } catch {
      targetTabId = null;
      tabStatus.textContent = "صفحة المشاريع مفتوحة، لكن تحتاج إلى تحديثها مرة واحدة لتفعيل الإضافة.";
      openProjects.hidden = false;
    }
  }

  alertsEnabled.addEventListener("change", saveAlerts);
  alertsMode.addEventListener("change", saveAlerts);

  form.addEventListener("input", async () => {
    try {
      await writeFilters(readStateFromForm());
      renderAlertStatus();
    } catch {
      status.textContent = "تعذر حفظ الفلاتر.";
    }
  });

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (!targetTabId) return;

    readStateFromForm();
    writeStateToForm();
    applyButton.disabled = true;
    status.textContent = "جاري تطبيق الفلاتر...";
    try {
      const result = await sendToContent({ type: "MF_APPLY", state });
      if (result.error) throw new Error(result.error);
      summary.textContent = result.summary || "";
      status.textContent = result.status || "";
    } catch {
      status.textContent = "تعذر تطبيق الفلاتر على صفحة المشاريع.";
    } finally {
      applyButton.disabled = false;
    }
  });

  resetButton.addEventListener("click", async () => {
    try {
      if (targetTabId) {
        const result = await sendToContent({ type: "MF_RESET" });
        if (result.error) throw new Error(result.error);
        summary.textContent = result.summary || "";
      } else {
        await writeFilters(DEFAULT_FILTERS);
      }
      state = { ...DEFAULT_FILTERS };
      writeStateToForm();
      renderAlertStatus();
      status.textContent = "";
    } catch {
      status.textContent = "تعذرت إعادة ضبط الفلاتر.";
    }
  });

  openProjects.addEventListener("click", () => {
    chrome.tabs.create({ url: `${ORIGIN}/projects` });
  });

  githubButton.addEventListener("click", () => {
    chrome.tabs.create({ url: REPO_URL });
  });

  visitUpdate.addEventListener("click", () => {
    chrome.tabs.create({ url: REPO_URL });
  });

  dismissUpdate.addEventListener("click", async () => {
    updateOverlay.hidden = true;
    await chrome.storage.local.set({ [UPDATE_DISMISSED_KEY]: true });
  });

  chrome.runtime.onMessage.addListener((message) => {
    if (message?.type !== "MF_STATUS") return;
    status.textContent = message.status || "";
    summary.textContent = message.summary || summary.textContent;
  });

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== "local" || !changes[WATCH_KEY]) return;
    watch = changes[WATCH_KEY].newValue;
    renderAlertStatus();
  });

  init().catch(() => {
    tabStatus.textContent = "تعذر تحميل إعدادات الإضافة.";
  });
  checkForUpdate();
})();
