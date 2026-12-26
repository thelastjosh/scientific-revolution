import assert from "node:assert/strict";
import { test } from "node:test";
import { returnHere, returnPath } from "./return-to";

const SITE = "https://sourceful.example";
const after = (returnTo: unknown) => returnPath({ returnTo }, SITE);

test("goes back to the page that asked, with all of its address", () => {
  for (const page of [
    "/node/4f12c7c8",
    "/publicai/policy-fellowship/review",
    "/admin",
    "/dashboard",
    "/",
    "/node/caf%C3%A9?tab=skills&next=https://elsewhere.example/#about",
    "/login-help",
  ]) {
    assert.equal(returnPath(returnHere(new URL(page, SITE) as unknown as Location), SITE), page);
  }
});

test("opens the dashboard when no page asked", () => {
  for (const state of [null, undefined, {}, "/admin", 42]) assert.equal(returnPath(state, SITE), "/dashboard");
  for (const page of [null, undefined, "", 42, ["/admin"], { href: "/admin" }]) {
    assert.equal(after(page), "/dashboard");
  }
});

test("never leaves this site", () => {
  for (const page of [
    "https://elsewhere.example/",
    "http://sourceful.example/admin",
    `${SITE}@elsewhere.example/`,
    "//elsewhere.example",
    "///elsewhere.example",
    "/\\elsewhere.example",
    "\\\\elsewhere.example",
    "/\t/elsewhere.example",
    "/\n\\elsewhere.example",
    " //elsewhere.example",
    "/.//elsewhere.example",
    "/node/..//elsewhere.example",
    "/%2e//elsewhere.example",
    "//",
    "javascript:alert(1)",
    "JavaScript:alert(1)",
    "java\nscript:alert(1)",
    "data:text/html,hello",
    "elsewhere.example",
  ]) {
    assert.equal(after(page), "/dashboard", JSON.stringify(page));
  }
});

test("an encoded slash or scheme stays a page on this site", () => {
  for (const page of ["/%2F%2Felsewhere.example", "/%5Celsewhere.example", "/javascript:alert(1)"]) {
    const result = after(page);
    assert.equal(new URL(result, SITE).origin, SITE, page);
    assert.ok(!result.startsWith("//"), page);
  }
});

test("never goes back to signing in or signing up", () => {
  for (const page of [
    "/login",
    "/register",
    "/login/",
    "/LOGIN",
    "/login?again=1",
    "/register#form",
    "/%6Cogin",
    "/node/../login",
    "/%E0%A4%A", // Can't be decoded.
  ]) {
    assert.equal(after(page), "/dashboard", page);
  }
});
