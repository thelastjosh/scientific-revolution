import assert from "node:assert/strict";
import { test } from "node:test";
import { shouldReloadForNewVersion } from "./new-version";

const OLD = "/assets/index-old.js";
const NEW = "/assets/index-new.js";
const waiting = new AbortController().signal;

function memory() {
  const kept = new Map<string, string>();
  return {
    getItem: (key: string) => kept.get(key) ?? null,
    setItem: (key: string, value: string) => void kept.set(key, value),
  };
}

const home = (script: string) => async () =>
  new Response(`<div id="root"></div><script type="module" src="${script}"></script>`);

test("reloads when a new version is live, once per version", async () => {
  const storage = memory();
  assert.equal(await shouldReloadForNewVersion(OLD, storage, waiting, home(NEW)), true);
  assert.equal(await shouldReloadForNewVersion(OLD, storage, waiting, home(NEW)), false);
  assert.equal(await shouldReloadForNewVersion(NEW, storage, waiting, home("/assets/index-newer.js")), true);
});

test("stays put when this is still the live version", async () => {
  assert.equal(await shouldReloadForNewVersion(OLD, memory(), waiting, home(OLD)), false);
});

test("stays put with no connection, a server error, or someone else's page", async () => {
  const offline = async () => {
    throw new TypeError("Failed to fetch");
  };
  const broken = async () => new Response('<div id="root"></div>', { status: 500 });
  const wifiSignIn = async () => new Response("<h1>Join our Wi-Fi</h1>");
  for (const answer of [offline, broken, wifiSignIn]) {
    assert.equal(await shouldReloadForNewVersion(OLD, memory(), waiting, answer), false);
  }
});

test("stays put when the browser blocks storage, so it can't loop", async () => {
  const blocked = {
    getItem: () => null,
    setItem: () => {
      throw new Error("blocked");
    },
  };
  assert.equal(await shouldReloadForNewVersion(OLD, blocked, waiting, home(NEW)), false);
});

test("never goes round in circles while two versions take turns", async () => {
  const storage = memory();
  assert.equal(await shouldReloadForNewVersion(OLD, storage, waiting, home(NEW)), true);
  assert.equal(await shouldReloadForNewVersion(NEW, storage, waiting, home(OLD)), true);
  assert.equal(await shouldReloadForNewVersion(OLD, storage, waiting, home(NEW)), false);
  assert.equal(await shouldReloadForNewVersion(NEW, storage, waiting, home(OLD)), false);
});

test("stays put when the person moved on, and still reloads if they come back", async () => {
  const storage = memory();
  const moving = new AbortController();
  const slowHome = async () => {
    moving.abort();
    return home(NEW)();
  };
  assert.equal(await shouldReloadForNewVersion(OLD, storage, moving.signal, slowHome), false);
  assert.equal(await shouldReloadForNewVersion(OLD, storage, waiting, home(NEW)), true);
});
