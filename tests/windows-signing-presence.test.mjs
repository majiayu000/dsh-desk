import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { resolve } from "node:path";
import test from "node:test";

const script = resolve(import.meta.dirname, "../scripts/check-release-env.mjs");
const cases = [
  ["not configured", undefined, undefined, "unsigned"],
  ["empty pair", "", "", "unsigned"],
  ["whitespace pair", " ", "\t", "unsigned"],
  ["Unicode whitespace pair", "\u0085", "\u2003", "unsigned"],
  ["blank password", "fixture", "\t", "blocked"],
  ["blank certificate", " ", "fixture", "blocked"],
  ["missing password", "fixture", undefined, "blocked"],
  ["missing certificate", undefined, "fixture", "blocked"],
  ["values with surrounding spaces", " fixture ", " fixture ", "signed"],
  ["non-whitespace format character", "\uFEFF", "fixture", "signed"],
];

for (const [name, certificate, password, expected] of cases) {
  test(name, () => {
    const env = {
      TAURI_SIGNING_PRIVATE_KEY: "fixture",
      TAURI_SIGNING_PRIVATE_KEY_PASSWORD: "fixture",
    };
    if (certificate !== undefined) env.WINDOWS_CERTIFICATE = certificate;
    if (password !== undefined) env.WINDOWS_CERTIFICATE_PASSWORD = password;
    const result = spawnSync(process.execPath, [script, "windows"], { env, encoding: "utf8" });
    assert.ifError(result.error);
    if (expected === "blocked") {
      assert.notEqual(result.status, 0);
      assert.match(result.stderr, /must be provided together/);
    } else {
      assert.equal(result.status, 0, result.stderr);
      assert.match(result.stdout, expected === "signed" ? /Authenticode enabled/ : /unsigned Authenticode mode/);
    }
  });
}
