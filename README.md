# Mostaql Filterer

Mostaql Filterer is a Chrome Manifest V3 extension that adds a popup filtering panel for the Mostaql projects page.

It is designed for freelancers who want to scan `https://mostaql.com/projects` more efficiently by combining Mostaql's native filters with client-side filters that Mostaql does not expose directly.

## Features

- Opens the filter panel from the Chrome extension icon.
- Filters projects by budget range.
- Filters by proposal count.
- Fetches multiple result pages from page 1 up to the number you enter.
- Filters by client hiring rate, `معدل التوظيف`.
- Can include new clients whose hiring rate is `لم يحسب بعد`.
- Filters by project age in days. For example, `1` means projects from the last 24 hours, and `2` means projects from the last 48 hours.
- Reads classifications from Mostaql's native `التصنيف` checkboxes.
- Applies filters only when you click `تطبيق`.
- Stores draft filter values locally with `chrome.storage.local`.
- Checks selected categories about once a minute and shows clickable Chrome notifications for new projects when alerts are enabled.

## Installation

1. Download or clone this repository. Chrome 120 or later is required.
2. Open Chrome and go to `chrome://extensions`.
3. Enable `Developer mode`.
4. Click `Load unpacked`.
5. Select the repository folder.
6. Open or refresh `https://mostaql.com/projects`.
7. Click the Mostaql Filterer icon in Chrome's extensions area.

The extension is not published to the Chrome Web Store. It is meant to be loaded as an unpacked extension.

## How It Works

The extension popup controls a content script that runs on Mostaql project-list pages:

- `https://mostaql.com/projects`
- `https://mostaql.com/projects?...`
- `https://mostaql.com/projects/<category>`

Open the projects page to apply filters to the visible list. You can edit and save filters or manage alerts from the popup on any tab. The extension reads project-list pages and project detail pages using your browser session.

## New Project Alerts

In the popup, select one or more categories under `التصنيف` and turn on `تنبيهات المشاريع الجديدة`. Choose either `التصنيفات المحددة` for category matches or `التصنيفات المحددة وجميع الفلاتر` to also require every configured project filter. Alerts use the saved values as you edit them, so there is no need to press `تطبيق`.

Chrome checks the first page of each selected category, sorted by newest, about once a minute while the browser is running. The first successful check after enabling alerts records existing projects silently. A newly selected category also starts with a silent check. Clicking an alert opens the project in a new tab.

Successive pages are compared by project ID. Newly visible listings within the overlapping results can qualify even when Mostaql reports a posting time from before the previous check. Older results that move onto the bottom of the first page are recorded silently.

## Filter Details

### Budget

Mostaql projects have budget ranges, such as:

```text
$100 - $250
```

The extension treats both your input and each project budget as ranges. A project is included when the two ranges overlap.

Example:

- Your filter: `$200 - $1000`
- Project budget: `$100 - $250`
- Result: included, because `$200` falls inside the project range.

This is intentionally different from a strict minimum-only comparison.

### Proposal Count

Proposal count is read from the visible row text, such as:

```text
6 عروض
أضف أول عرض
```

`أضف أول عرض` is treated as `0` proposals.

### Number of Pages

The `عدد الصفحات` field controls how many Mostaql result pages are fetched.

If you enter `3`, the extension fetches:

```text
page 1
page 2
page 3
```

It fetches each page from the network and deduplicates projects by their project URL.

The status line reports both total fetched projects and the count that matched your filters. It also reports per-page counts, for example:

```text
تم جلب 75 مشروع من 3 صفحة. المطابق للفلاتر: 18. الصفحات: 1: 25، 2: 25، 3: 25.
```

### Hiring Rate

`معدل التوظيف` is not available in the project-list row. It exists inside each project detail page.

When this filter is used, the extension opens those detail pages with `fetch`, reads the project sidebar, extracts the hiring rate, and filters locally.

If the checkbox `تضمين العملاء الذين لم يحسب معدلهم بعد` is enabled, clients with `لم يحسب بعد` pass the hiring-rate filter. This is useful for new clients who do not have enough history yet.

### Project Age

The project-age filter uses the visible relative timestamp in each row, such as:

```text
منذ 5 دقائق
منذ 3 ساعات
منذ يوم
```

Entering `1` means "within 24 hours". Entering `2` means "within 48 hours".

## Rate Limit and Network Protection

Fetching many pages and then fetching every project detail page can create many requests. To avoid overwhelming Mostaql or fragile user networks, the extension intentionally slows itself down:

- Page-list fetches wait about `900ms` between pages.
- Project-detail fetches wait about `650ms` between projects.
- Project-detail fetches run sequentially, not in parallel.
- Filters are not applied automatically on typing, page reload, or re-entering the projects page.
- Background alerts fetch the latest page per selected category and read project details only when a newly found listing still needs a budget or hiring-rate check.

These choices are deliberate. The extension favors stable browsing and lower request pressure over maximum speed.

## Privacy

- No external analytics.
- No remote backend.
- No tracking.
- Filter drafts, alert settings, and recently checked project IDs are stored locally in Chrome storage.
- Project and detail pages are fetched from `mostaql.com` using the current browser session.

## Development

There is no build step. The extension is plain JavaScript, HTML, and CSS:

```text
manifest.json
src/background.js
src/content.js
src/content.css
src/offscreen.html
src/offscreen.js
src/projects.js
src/popup.html
src/popup.css
src/popup.js
icons/
```

To validate the JavaScript:

```bash
node --check src/content.js
node --check src/popup.js
node --check src/background.js
node --check src/offscreen.js
node --check src/projects.js
node --test tests/project-alerts.test.js
```

To validate the manifest:

```bash
node -e "JSON.parse(require('fs').readFileSync('manifest.json', 'utf8')); console.log('manifest ok')"
```

After editing, reload the extension from `chrome://extensions` and refresh Mostaql.

## Version

Current extension version: `1.1.1`.

The version is intentionally fixed until manually changed.

## Disclaimer

This is an independent open-source tool and is not affiliated with Mostaql or Hsoub.
