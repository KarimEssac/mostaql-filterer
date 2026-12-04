"use strict";

const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const { test } = require("node:test");
const { runInNewContext } = require("node:vm");

const src = join(__dirname, "..", "src");
const listener = { addListener() {} };
const worker = {
  importScripts(file) {
    runInNewContext(readFileSync(join(src, file), "utf8"), worker);
  },
  chrome: {
    alarms: { onAlarm: listener, async clear() {} },
    notifications: { onClicked: listener },
    runtime: { onStartup: listener, onInstalled: listener },
    storage: {
      onChanged: listener,
      local: { async get() { return {}; }, async remove() {} }
    }
  }
};
runInNewContext(readFileSync(join(src, "background.js"), "utf8"), worker);

const lastCheck = Date.UTC(2026, 11, 4, 11, 30, 29);
const currentCheck = lastCheck + 60_000;
const previousIds = [1296968, 1296960, 1296950];
const cursor = { checkedAt: lastCheck, maxId: 1296968, projectIds: previousIds };

function project(id, { publishedAt = null, ageHours = "" } = {}) {
  return { id, publishedAt, ageHours };
}

function detect(projects, snapshot, seen = previousIds) {
  return Array.from(worker.findNewProjectIds(projects, snapshot, new Set(seen), currentCheck));
}

test("the first check records existing listings silently", () => {
  assert.deepEqual(detect([project(1296990)], undefined, []), []);
});

test("an unseen project in the newest results can predate the previous check", () => {
  const projects = [
    project(1296990, { publishedAt: lastCheck - 30_000 }),
    project(1296968),
    project(1296967, { ageHours: 0.1 }),
    project(1296960),
    project(1296940, { ageHours: 5 })
  ];
  assert.deepEqual(detect(projects, cursor), [1296990, 1296967]);
});

test("an older result filling the bottom of page one stays silent", () => {
  const projects = [project(1296968), project(1296960), project(1296990, { ageHours: 5 })];
  assert.deepEqual(detect(projects, cursor), []);
});

test("a project already seen in another category stays silent", () => {
  const projects = [project(1296990), project(1296968), project(1296960)];
  assert.deepEqual(detect(projects, cursor, [...previousIds, 1296990]), []);
});

test("existing alert sessions can compare with the previously saved IDs", () => {
  const legacy = { checkedAt: lastCheck, maxId: 1296968 };
  const projects = [project(1296990, { publishedAt: lastCheck - 30_000 }), project(1296968)];
  assert.deepEqual(detect(projects, legacy), [1296990]);
});

test("when the entire page changes, the fallback still rejects historical results", () => {
  const projects = [
    project(1297000, { publishedAt: currentCheck - 25 }),
    project(1296995, { publishedAt: currentCheck + 25 }),
    project(1296990, { ageHours: 1 / 60 }),
    project(1296980, { ageHours: 5 }),
    project(1296930, { publishedAt: lastCheck - 2 * 60_000 })
  ];
  assert.deepEqual(detect(projects, cursor), [1297000, 1296990]);
});

test("the first listing after an empty baseline can be new", () => {
  const empty = { checkedAt: lastCheck, maxId: 0, projectIds: [] };
  assert.deepEqual(detect([project(1296990)], empty, []), [1296990]);
});
