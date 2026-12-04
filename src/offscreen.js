(() => {
  "use strict";

  const { normalize, parseDocument, parseProjectMeta, getProjectLink, parseProposalCount, parseAgeHours } = MostaqlProjects;

  function readProjects(doc) {
    const rows = [...doc.querySelectorAll("tr.project-row")];
    if (!rows.length && !doc.querySelector('[data-filter="collection"]')) {
      throw new Error("Mostaql projects listing was not found");
    }

    const projects = rows.flatMap((row) => {
      const anchor = row.querySelector('h2 a[href*="/project/"]') || row.querySelector('a[href*="/project/"]');
      const link = getProjectLink(anchor?.getAttribute("href"));
      if (!link) return [];

      const datetime = row.querySelector("time[datetime]")?.getAttribute("datetime") || "";
      const timestamp = /(?:Z|[+-]\d{2}:?\d{2})$/i.test(datetime) ? Date.parse(datetime) : NaN;
      return [{
        ...link,
        title: normalize(anchor.textContent),
        proposals: parseProposalCount(row),
        ageHours: parseAgeHours(row),
        publishedAt: Number.isFinite(timestamp) ? timestamp : null
      }];
    });
    if (rows.length && !projects.length) throw new Error("Mostaql project links were not found");
    return projects;
  }

  chrome.runtime.onMessage.addListener((message, _sender, respond) => {
    if (message?.target !== "mostaql-parser") return;
    try {
      const doc = parseDocument(message.html);
      const data = message.kind === "listing" ? readProjects(doc) : parseProjectMeta(doc);
      respond({ data });
    } catch (error) {
      respond({ error: error.message });
    }
  });
})();
