// Run deterministic time-window tests without sending a burst of HTTP requests to the site.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import ts from "typescript";
const source = readFileSync(new URL("../src/lib/public-api/policy.ts", import.meta.url), "utf8");
const { outputText } = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
});
const { decide, dayMs } = await import("data:text/javascript;base64," + Buffer.from(outputText).toString("base64"));
let state = null;
let now = Date.UTC(2026, 0, 1);
function call(tier = 60, step = 0) {
  now += step;
  const result = decide(state, tier, now);
  state = result.next ?? state;
  return result;
}
for (let n = 0; n < 5; n++) assert.equal(call().retry, 0);
assert.equal(call().retry, 1);
assert.equal(call(60, 1000).retry, 0);
state = null;
for (let n = 0; n < 20; n++) assert.equal(call(60, 300).retry, 0);
assert.equal(call().retry, 30);
state = null;
for (let i = 0; i < 60; i++) assert.equal(call(i % 2 ? 30 : 60, 900).retry, 0);
assert.equal(call().retry, 60);
state = null;
for (const seconds of [60, 300, 900, 3600, 21600, 86400]) {
  for (let n = 0; n < 10; n++) assert.equal(call(10, 1100).retry, 0);
  assert.equal(call(10).retry, seconds);
  const before = state;
  assert.equal(call(60, 1000).retry, seconds - 1);
  assert.equal(before, state);
  now += (seconds - 1) * 1000;
}
now += dayMs;
assert.equal(call(10).retry, 0);
assert.deepEqual(JSON.parse(state).violations, []);
const usage = JSON.parse(state);
const at = Date.UTC(2026, 0, 1, 15, 59, 58);
const exhausted = {
  ...usage,
  until: 0,
  recent: [],
  hour: Math.floor(at / 3600000),
  day: Math.floor((at + 28800000) / dayMs),
};
for (const key of ["hourly", "daily"]) {
  const saved = JSON.stringify({ ...exhausted, [key]: key === "hourly" ? 1000 : 5000 });
  assert.equal(decide(saved, 60, at).retry, 2);
  assert.equal(decide(saved, 60, at + 2000).retry, 0);
}
console.log("Per-second, burst, global, shared tiers, hourly, daily, escalating cooldowns and expiry: OK");
