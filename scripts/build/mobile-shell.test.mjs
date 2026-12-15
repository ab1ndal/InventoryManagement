// node --test scripts/build/mobile-shell.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { mobileShell } from "./mobile-shell.mjs";

const shell = '<head><link rel="icon" href="/favicon.ico"/><link rel="manifest" href="/manifest.json"/><title>x</title></head>';

test("points the shell at the phone manifest and names the iPhone home-screen app", () => {
  const out = mobileShell(shell);
  assert.ok(out.includes('<link rel="manifest" href="/manifest-mobile.json"/>'));
  assert.ok(!out.includes('href="/manifest.json"'));
  assert.ok(out.includes('<meta name="apple-mobile-web-app-title" content="BC Add Item"/>'));
  assert.ok(out.includes('<link rel="icon" href="/favicon.ico"/>'));
});

test("fails the build when the manifest link is not found exactly once", () => {
  assert.throws(() => mobileShell("<head></head>"), /found 0/);
});
