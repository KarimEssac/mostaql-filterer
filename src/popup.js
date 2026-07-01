(() => {
  "use strict";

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

  let targetTabId = null;
  let state = { ...DEFAULT_STATE };

  function clampNumber(value, min, max, allowBlank = false) {
    if (allowBlank && value === "") return "";
    const numeric = Number(value);
    if (!Number.isFinite(numeric)) return String(min);
    return String(Math.min(max, Math.max(min, Math.trunc(numeric))));
  }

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
    writeStateToForm();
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
      return parsed.hostname.endsWith("mostaql.com") && parsed.pathname.startsWith("/projects");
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

  async function init() {
    const tab = await findProjectsTab();
    if (!tab?.id) {
      tabStatus.textContent = "افتح صفحة مشاريع مستقل أولا ثم اضغط على الإضافة.";
      openProjects.hidden = false;
      return;
    }

    targetTabId = tab.id;
    try {
      const context = await sendToContent({ type: "MF_GET_CONTEXT" });
      state = { ...DEFAULT_STATE, ...(context.state || {}) };
      renderCategories(context.categories || []);
      writeStateToForm();
      summary.textContent = context.summary || "";
      status.textContent = context.status || "";
      tabStatus.textContent = tab.active ? "متصل بصفحة المشاريع الحالية." : "متصل بصفحة مشاريع مفتوحة في المتصفح.";
      form.hidden = false;
    } catch {
      tabStatus.textContent = "صفحة المشاريع مفتوحة، لكن تحتاج إلى تحديثها مرة واحدة لتفعيل الإضافة.";
      openProjects.hidden = false;
    }
  }

  form.addEventListener("input", async () => {
    if (!targetTabId) return;
    readStateFromForm();
    await sendToContent({ type: "MF_UPDATE_STATE", state });
  });

  form.addEventListener("change", async () => {
    if (!targetTabId) return;
    readStateFromForm();
    await sendToContent({ type: "MF_UPDATE_STATE", state });
  });

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (!targetTabId) return;

    readStateFromForm();
    const submit = form.querySelector('[type="submit"]');
    submit.disabled = true;
    status.textContent = "جاري تطبيق الفلاتر...";
    try {
      const result = await sendToContent({ type: "MF_APPLY", state });
      summary.textContent = result.summary || "";
      status.textContent = result.status || "";
    } finally {
      submit.disabled = false;
    }
  });

  resetButton.addEventListener("click", async () => {
    if (!targetTabId) return;
    const result = await sendToContent({ type: "MF_RESET" });
    state = { ...DEFAULT_STATE, ...(result.state || {}) };
    writeStateToForm();
    summary.textContent = result.summary || "";
    status.textContent = result.status || "";
  });

  openProjects.addEventListener("click", () => {
    chrome.tabs.create({ url: "https://mostaql.com/projects" });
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

  init();
  checkForUpdate();
})();
