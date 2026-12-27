import { existsSync, readFileSync } from "node:fs";
import { dirname, posix, resolve } from "node:path";
import { execFileSync } from "node:child_process";

const projectRoot = resolve(import.meta.dirname, "..");
function listMarkdown(...flags) {
  return execFileSync("git", ["ls-files", "-z", ...flags, "--", "*.md"], {
    cwd: projectRoot,
    encoding: "utf8",
  }).split("\0").filter(Boolean);
}

// The index still lists old paths after an unstaged deletion or rename.
// Exclude only paths Git reports deleted; a read failure on a remaining file is an error.
const deleted = new Set(listMarkdown("--deleted"));
const markdownFiles = listMarkdown("--cached", "--others", "--exclude-standard")
  .filter((path) => !deleted.has(path));

const failures = [];
// Angle-bracket destinations may contain spaces and literal parentheses.
const linkPattern = /(?<!!)\[[^\]]*\]\((?:<([^<>\r\n]*)>|([^)\s]+))(?:\s+["'][^"']*["'])?\)/g;

for (const relativeFile of markdownFiles) {
  const absoluteFile = resolve(projectRoot, relativeFile);
  const source = readFileSync(absoluteFile, "utf8");

  for (const match of source.matchAll(linkPattern)) {
    const destination = match[1] ?? match[2];
    if (
      destination.startsWith("#") ||
      destination.startsWith("//") ||
      destination.startsWith("http://") ||
      destination.startsWith("https://") ||
      destination.startsWith("mailto:")
    ) {
      continue;
    }

    const pathOnly = decodeURIComponent(destination.split(/[?#]/, 1)[0]);
    if (!pathOnly) continue;

    // GitHub resolves a leading slash against the repository, not the host filesystem.
    const resolved = pathOnly.startsWith("/")
      ? resolve(projectRoot, `.${posix.normalize(pathOnly)}`)
      : resolve(dirname(absoluteFile), pathOnly);
    if (!existsSync(resolved)) {
      failures.push(`${relativeFile}: missing local link target ${destination}`);
    }
  }
}

if (failures.length > 0) {
  console.error(failures.join("\n"));
  process.exit(1);
}

const result = {
  signals: [
    {
      signal_type: "documentation_links",
      signal: {
        markdown_files: markdownFiles.length,
        status: "passed",
      },
      reason: "Every relative Markdown link resolves to a tracked workspace target.",
    },
  ],
};

console.log(JSON.stringify(result, null, 2));
