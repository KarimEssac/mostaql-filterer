"use strict";

importScripts("projects.js");

const {
  ORIGIN, FILTER_KEY, ALERT_KEY, WATCH_KEY, DEFAULT_ALERTS, DEFAULT_FILTERS,
  buildProjectsPageUrl, getCriteria, getProjectLink, matchesDetails, matchesListing
} = MostaqlProjects;
const ALARM = "mostaql-project-alerts";
const PARSER_PATH = "src/offscreen.html";
const NOTIFICATION_PREFIX = "mostaql-project:";
const HOUR = 3_600_000;
const LISTING_DELAY = 900;
const DETAIL_DELAY = 650;

let activeCheck;
let checkAgain = false;
let scheduling = Promise.resolve();

function selectedCategories(filters = {}) {
  return [...new Set(filters.categories || [])].filter(Boolean).sort();
}

async function readSettings() {
  const data = await chrome.storage.local.get([ALERT_KEY, FILTER_KEY, WATCH_KEY]);
  return {
    alerts: { ...DEFAULT_ALERTS, ...data[ALERT_KEY] },
    filters: { ...DEFAULT_FILTERS, ...data[FILTER_KEY] },
    watch: data[WATCH_KEY]
  };
}

function syncAlarm(checkNow = false) {
  scheduling = scheduling.then(async () => {
    const { alerts } = await readSettings();
    if (!alerts.enabled) {
      await chrome.alarms.clear(ALARM);
      await chrome.storage.local.remove(WATCH_KEY);
      return;
    }
    const alarm = await chrome.alarms.get(ALARM);
    if (alarm?.periodInMinutes !== 1) {
      await chrome.alarms.create(ALARM, { periodInMinutes: 1 });
    }
    if (checkNow || !alarm) requestCheck();
  }).catch(reportError);
}

function requestCheck(restart = false) {
  if (activeCheck) {
    if (restart) activeCheck.abort();
    if (activeCheck.signal.aborted) checkAgain = true;
    return;
  }

  const controller = new AbortController();
  activeCheck = controller;
  checkProjects(controller.signal).catch(reportError).finally(() => {
    activeCheck = null;
    if (checkAgain) {
      checkAgain = false;
      requestCheck();
    }
  });
}

function reportError(error) {
  if (error?.name !== "AbortError") console.warn("Mostaql project alerts:", error);
}

async function ensureParser() {
  const contexts = await chrome.runtime.getContexts({
    contextTypes: ["OFFSCREEN_DOCUMENT"],
    documentUrls: [chrome.runtime.getURL(PARSER_PATH)]
  });
  if (!contexts.length) {
    await chrome.offscreen.createDocument({
      url: PARSER_PATH,
      reasons: ["DOM_PARSER"],
      justification: "Read project listings and filter details for new-project notifications."
    });
  }
}

function getListingCategory(url) {
  const path = url.pathname.match(/^\/projects(?:\/([^/]+))?\/?$/);
  return path ? url.searchParams.get("category") || path[1] || "" : null;
}

async function fetchData(url, kind, signal) {
  const response = await fetch(url, {
    cache: "no-store",
    credentials: "include",
    headers: { Accept: "text/html,application/xhtml+xml" },
    signal: AbortSignal.any([signal, AbortSignal.timeout(15_000)])
  });
  if (!response.ok) throw new Error(`Mostaql returned HTTP ${response.status}`);
  const requested = new URL(url);
  const received = new URL(response.url);
  if (received.origin !== ORIGIN ||
      (kind === "listing" && getListingCategory(received) !== getListingCategory(requested)) ||
      (kind === "details" && getProjectLink(response.url)?.id !== getProjectLink(url)?.id)) {
    throw new Error("Mostaql redirected away from the requested page");
  }
  const html = await response.text();
  signal.throwIfAborted();
  await ensureParser();
  signal.throwIfAborted();
  const reply = await chrome.runtime.sendMessage({ target: "mostaql-parser", kind, html });
  if (!reply || reply.error) throw new Error(reply?.error || "Mostaql parser did not respond");
  return reply.data;
}

function isNewWithoutOverlap(project, cursor, checkedAt) {
  if (project.publishedAt !== null) {
    return project.publishedAt > cursor.checkedAt && project.publishedAt <= checkedAt;
  }
  if (cursor.projectIds?.length === 0 && cursor.maxId === 0) return true;
  const recent = project.ageHours === ""
    ? cursor.maxId > 0
    : project.ageHours * HOUR <= checkedAt - cursor.checkedAt + 60_000;
  return recent && project.id > cursor.maxId;
}

function findNewProjectIds(projects, cursor, seen, checkedAt) {
  if (!cursor) return new Set();

  // Older versions saved the IDs across categories. Use them until this category
  // has its own snapshot. An older project moving onto the page appears after the overlap.
  const previous = cursor.projectIds ? new Set(cursor.projectIds) : seen;
  const lastOverlap = projects.findLastIndex(({ id }) => previous.has(id));
  const candidates = lastOverlap < 0
    ? projects.filter((project) => isNewWithoutOverlap(project, cursor, checkedAt))
    : projects.slice(0, lastOverlap);
  return new Set(candidates.filter(({ id }) => !seen.has(id) && !previous.has(id)).map(({ id }) => id));
}

async function checkProjects(signal) {
  const { alerts, filters, watch: saved } = await readSettings();
  if (!alerts.enabled) return;

  const watch = saved?.session === alerts.session
    ? saved
    : { session: alerts.session, cursors: {}, seen: [], pending: [], failed: false };
  const categories = selectedCategories(filters);
  const cursors = new Map(categories.filter((category) => Object.hasOwn(watch.cursors, category))
    .map((category) => [category, watch.cursors[category]]));
  const now = Date.now();
  const pending = new Map(watch.pending
    .filter((project) => project.foundAt >= now - 24 * HOUR)
    .map((project) => [project.id, project]));
  const seen = new Set(watch.seen);
  const observed = new Set();
  watch.failed = false;

  for (const [index, category] of categories.entries()) {
    if (index > 0) await delay(LISTING_DELAY);
    signal.throwIfAborted();

    try {
      const url = buildProjectsPageUrl(ORIGIN, 1, category);
      url.searchParams.set("sort", "latest");
      const checkedAt = Date.now();
      const projects = await fetchData(url, "listing", signal);
      const cursor = cursors.get(category);
      const newProjectIds = findNewProjectIds(projects, cursor, seen, Date.now());
      for (const project of projects) {
        observed.add(project.id);
        const queued = pending.get(project.id);
        if (queued) {
          Object.assign(queued, project, { observedAt: checkedAt });
          if (!queued.categories.includes(category)) queued.categories.push(category);
        } else if (newProjectIds.has(project.id)) {
          pending.set(project.id, { ...project, categories: [category], foundAt: checkedAt, observedAt: checkedAt });
        }
      }
      cursors.set(category, {
        checkedAt,
        maxId: Math.max(cursor?.maxId || 0, ...projects.map(({ id }) => id)),
        projectIds: projects.map(({ id }) => id)
      });
    } catch (error) {
      signal.throwIfAborted();
      watch.failed = true;
      reportError(error);
      if (/HTTP 429\b/.test(error.message)) break;
    }
  }

  watch.cursors = Object.fromEntries(cursors);
  watch.seen = [...new Set([...seen, ...observed])].slice(-2000);
  watch.pending = [...pending.values()];
  signal.throwIfAborted();
  await chrome.storage.local.set({ [WATCH_KEY]: watch });
  await deliverPending(watch, signal);
}

async function deliverPending(watch, signal) {
  if (!watch.pending.length) return;
  const activeNotifications = await chrome.notifications.getAll();
  let lastDetailFetch = 0;

  for (const project of [...watch.pending]) {
    try {
      let details;
      while (true) {
        signal.throwIfAborted();
        const { alerts, filters } = await readSettings();
        if (!alerts.enabled || alerts.session !== watch.session) return;
        if (!project.categories.some((category) => filters.categories.includes(category))) break;

        const criteria = getCriteria(filters);
        if (alerts.mode === "all") {
          const ageHours = project.publishedAt === null
            ? project.ageHours === "" ? "" : project.ageHours + (Date.now() - project.observedAt) / HOUR
            : Math.max(0, (Date.now() - project.publishedAt) / HOUR);
          if (!matchesListing({ ...project, ageHours }, criteria)) break;
          if (criteria.needsDetails) {
            if (!details) {
              await delay(Math.max(0, lastDetailFetch + DETAIL_DELAY - Date.now()));
              signal.throwIfAborted();
              try {
                details = await fetchData(project.url, "details", signal);
              } finally {
                lastDetailFetch = Date.now();
              }
              continue;
            }
            if (!matchesDetails(details, criteria)) break;
          }
        }

        signal.throwIfAborted();
        const notificationId = NOTIFICATION_PREFIX + decodeURI(new URL(project.url).pathname);
        if (!activeNotifications[notificationId]) {
          await chrome.notifications.create(notificationId, {
            type: "basic",
            iconUrl: chrome.runtime.getURL("icons/icon-128.png"),
            title: "مشروع جديد على مستقل",
            message: project.title || "اضغط لفتح صفحة المشروع"
          });
        }
        break;
      }
      watch.pending = watch.pending.filter(({ id }) => id !== project.id);
      signal.throwIfAborted();
      await chrome.storage.local.set({ [WATCH_KEY]: watch });
    } catch (error) {
      signal.throwIfAborted();
      reportError(error);
      watch.failed = true;
      await chrome.storage.local.set({ [WATCH_KEY]: watch });
      if (/HTTP (?:403|429)\b/.test(error.message)) break;
    }
  }
}

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function openNotifiedProject(notificationId) {
  if (!notificationId.startsWith(NOTIFICATION_PREFIX)) return;
  const link = getProjectLink(notificationId.slice(NOTIFICATION_PREFIX.length));
  if (!link) return;
  await chrome.tabs.create({ url: link.url });
  await chrome.notifications.clear(notificationId);
}

chrome.alarms.onAlarm.addListener(({ name }) => {
  if (name === ALARM) requestCheck();
});

chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== "local") return;
  const alerts = changes[ALERT_KEY];
  if (alerts && (alerts.oldValue?.enabled !== alerts.newValue?.enabled ||
      alerts.oldValue?.session !== alerts.newValue?.session)) {
    activeCheck?.abort();
    syncAlarm(true);
  }
  const filters = changes[FILTER_KEY];
  if (filters && selectedCategories(filters.oldValue).join("\n") !== selectedCategories(filters.newValue).join("\n")) {
    requestCheck(true);
  }
});

chrome.notifications.onClicked.addListener((notificationId) => {
  openNotifiedProject(notificationId).catch(reportError);
});

chrome.runtime.onStartup.addListener(() => syncAlarm());
chrome.runtime.onInstalled.addListener(() => syncAlarm());
syncAlarm();
