import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { Router } from "wouter";
import { PAGE_TITLES, usePageTitle } from "../client/src/lib/page-titles";

const read = (file: string) => readFileSync(new URL(`../client/${file}`, import.meta.url), "utf8");

function titleAt(path: string) {
  const Title = () => usePageTitle();
  return renderToStaticMarkup(createElement(Router, { ssrPath: path }, createElement(Title)));
}

test("every route has a title, and every title a route", () => {
  const app = read("src/App.tsx");
  const routes = [...app.matchAll(/<Route path="([^"]+)"/g)].map(([, path]) => path);
  assert.deepEqual(Object.keys(PAGE_TITLES).sort(), routes.sort());
  // Catches a route written another way, which the line above doesn't see. The one without a path is "Page not found".
  assert.equal(app.match(/<Route\b/g)?.length, routes.length + 1, 'write routes as <Route path="...">');
});

test("the page that arrives before any code runs is called Sourceful", () => {
  assert.deepEqual(read("index.html").match(/<title>.*?<\/title>/g), ["<title>Sourceful</title>"]);
});

test("each address gets the title of the page it opens", () => {
  assert.equal(titleAt("/"), "Welcome");
  assert.equal(titleAt("/login"), "Sign in");
  assert.equal(titleAt("/Login/"), "Sign in");
  assert.equal(titleAt("/publicai/policy-fellowship"), "Public AI Policy Fellowship");
  assert.equal(titleAt("/publicai/policy-fellowship/review"), "Fellowship review");
});

test("a link's own part never gets into the title", () => {
  assert.equal(titleAt("/node/4f12c7c8"), "Profile");
  assert.equal(titleAt("/match/offer/made-up-key"), "Task offer");
  assert.equal(titleAt("/match/offer/made%20up%2Fkey/"), "Task offer");
});

test("an address without a page says so", () => {
  for (const path of ["/nowhere", "/node", "/match/offer", "/match/offer/a/b", "/login/more", "/%E0%A4%A"]) {
    assert.equal(titleAt(path), "Page not found", path);
  }
});
