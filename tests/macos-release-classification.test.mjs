import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { isMachO } from "../scripts/lib/macho.mjs";

test("distinguishes Java class files from Mach-O without relying on extensions", (t) => {
  const root = mkdtempSync(join(tmpdir(), "dsh-macho-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const path = join(root, "fixture");
  function check(bytes, expected) {
    writeFileSync(path, bytes);
    assert.equal(isMachO(path), expected);
  }

  // Java 17 class Fixture extends java.lang.Object; no fields or methods.
  const java = Buffer.from(
    "cafebabe0000003d0005010007466978747572650700010100106a6176612f6c616e672f4f626a6563740700030021000200040000000000000000",
    "hex",
  );
  check(java, false);
  // Valid Java class with an opaque 2048-byte custom attribute: checking
  // only whether the apparent architecture table would fit is insufficient.
  const longJava = Buffer.concat([java.subarray(0, -2),
    Buffer.from("0001000100000800", "hex"), Buffer.alloc(2048)]);
  check(longJava, false);

  const thin = Buffer.from("cffaedfe07000001030000000100000000000000000000000000000000000000", "hex");
  check(thin, true);
  // One x86_64 slice, offset 32, length 32, alignment 2^2.
  const fat = Buffer.concat([Buffer.from(
    "cafebabe00000001010000070000000300000020000000200000000200000000", "hex"), thin]);
  check(fat, true);
  check(fat.subarray(0, -1), false);
  check(Buffer.from("cafebabe00000000", "hex"), false);
  check(Buffer.from("01020304", "hex"), false);
  check(Buffer.from([0xca, 0xfe]), false);
});
