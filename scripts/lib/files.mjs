import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";

export function walkFiles(directory) {
  if (!existsSync(directory)) return [];
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const file = join(directory, entry.name);
    if (entry.isDirectory()) return walkFiles(file);
    return entry.isFile() ? [file] : [];
  });
}
