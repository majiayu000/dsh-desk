import { closeSync, fstatSync, openSync, readSync } from "node:fs";

const machOMagicValues = new Set([
  0xfeedface,
  0xfeedfacf,
  0xcefaedfe,
  0xcffaedfe,
  0xcafebabf,
  0xbebafeca,
  0xbfbafeca,
]);

// A Java class file has the same first four bytes as FAT_MAGIC. Check the
// fat_arch table and slice bounds before treating this magic as native code.
function hasFatSlices(fd) {
  const size = fstatSync(fd).size;
  const field = Buffer.allocUnsafe(4);
  if (readSync(fd, field, 0, 4, 4) !== 4) return false;
  const count = field.readUInt32BE(0);
  const end = 8 + count * 20;
  if (count === 0 || end > size) return false;
  const arch = Buffer.allocUnsafe(20);
  for (let i = 0; i < count; i++) {
    if (readSync(fd, arch, 0, 20, 8 + i * 20) !== 20) return false;
    const offset = arch.readUInt32BE(8);
    const length = arch.readUInt32BE(12);
    if (offset < end || length === 0 || offset + length > size) return false;
  }
  return true;
}

export function isMachO(filePath) {
  const descriptor = openSync(filePath, "r");
  try {
    const magic = Buffer.allocUnsafe(4);
    if (readSync(descriptor, magic, 0, magic.length, 0) !== magic.length) return false;
    const value = magic.readUInt32BE(0);
    return value === 0xcafebabe ? hasFatSlices(descriptor) : machOMagicValues.has(value);
  } finally {
    closeSync(descriptor);
  }
}
