import assert from "node:assert/strict";
import test from "node:test";
import { readBrandDraft } from "../src/operational/brand-draft-read.ts";

const saved = { revision: 8, draft: {}, guide: { status: "building", answers: [{ question: "What is it?", answer: "A calendar." }] } };
const noWait = async () => {};

test("reopening saved work recovers from a browser load failure and a gateway error", async () => {
  const requests = [
    () => { throw new TypeError("Load failed"); },
    () => new Response("Gateway timed out", { status: 504 }),
    () => Response.json(saved),
  ];
  const restored = await readBrandDraft(async () => requests.shift()(), undefined, noWait);
  assert.deepEqual(restored, saved);
  assert.equal(requests.length, 0);
});

test("an expired session stops loading with a clear message", async () => {
  let requests = 0;
  await assert.rejects(readBrandDraft(async () => {
    requests += 1;
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  }, undefined, noWait), /Sign in again to reopen your saved brand/);
  assert.equal(requests, 1);
});

test("leaving the studio during a retry stops further requests", async () => {
  const controller = new AbortController();
  let requests = 0;
  await assert.rejects(readBrandDraft(async () => {
    requests += 1;
    throw new TypeError("Load failed");
  }, controller.signal, async () => controller.abort()), { name: "AbortError" });
  assert.equal(requests, 1);
});
