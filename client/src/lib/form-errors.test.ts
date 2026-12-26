import assert from "node:assert/strict";
import { test } from "node:test";
import { reached, whatWentWrong } from "./form-errors";

const OTHERWISE = "We couldn't save that. Please try again in a moment.";
const says = (status: number, data: unknown) => whatWentWrong(status, data, OTHERWISE);

test("shows what the server wrote for people as it is", () => {
  for (const message of [
    "Not a member of this organization",
    "We can't create a new account with that email. If you already have one, sign in instead, or use a different email.",
  ]) assert.equal(says(400, { message }), message);
  const sorry = "Something went wrong on our side. Please try again in a moment.";
  assert.equal(says(500, { message: sorry }), sorry);
});

test("an answer we don't know gets a plain sentence", () => {
  for (const data of [
    null, undefined, "", 7, [], {}, "<h1>Bad gateway</h1>",
    { message: null }, { message: 500 }, { message: "500" }, { message: "FUNCTION_INVOCATION_FAILED" },
    { message: {} }, { message: ["Invalid"] }, { message: { fieldErrors: null } },
    { message: { formErrors: ["Expected object, received null"], fieldErrors: {} } },
    { message: { formErrors: [], fieldErrors: { sessionId: ["Required"], constructor: ["Required"], title: "Required" } } },
    { message: '{"code":"too_small"}' }, { message: "<!DOCTYPE html> <p>Error" },
    { error: { code: "500", message: "A server error has occurred" } },
  ]) assert.equal(says(500, data), OTHERWISE, JSON.stringify(data));
  assert.equal(says(503, { message: "Database is not configured" }), OTHERWISE);
  assert.equal(says(503, { message: "Database not configured. Set DATABASE_URL, run npm run db:migrate." }), OTHERWISE);
});

test("a problem we have no words for still names its field", () => {
  const data = { message: { formErrors: [], fieldErrors: { title: ["Expected string, received null"], status: ["Invalid enum value"] } } };
  assert.equal(says(400, data), "Check the title.");
});

test("too much to send at once says so", () => {
  assert.equal(says(413, null), "That's more text than we can take at once. Shorten it, then try again.");
  assert.equal(says(413, { message: "request entity too large" }), says(413, null));
});

test("being stopped before our server doesn't blame what was typed", () => {
  const wait = "That's a lot of tries in a short time. Wait a few minutes, then try again.";
  const later = "Sourceful didn't let that through. Changing what you typed won't help, so keep a copy of it and try again later.";
  for (const data of [null, {}, { error: { code: "429", message: "Too many requests" } }]) {
    assert.equal(says(429, data), wait);
    assert.equal(says(403, data), later);
    assert.equal(says(404, data), later);
  }
  assert.equal(says(404, { message: "Task not found" }), "Task not found");
  assert.equal(says(429, { message: "Please wait a moment before trying again." }), "Please wait a moment before trying again.");
});

test("no connection says so", async () => {
  await assert.rejects(reached(Promise.reject(new TypeError("Failed to fetch"))), {
    message: "We couldn't reach Sourceful. Check your connection, then try again.",
  });
});
