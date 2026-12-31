import { cpSync, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

const projectRoot = resolve(import.meta.dirname, "..");
const [targetValue, packageName, ...extra] = process.argv.slice(2);
if (!targetValue || !packageName || extra.length !== 0) {
  throw new Error("Usage: pnpm create:plugin <target-directory> <package-name>");
}
// npm's length limit includes the scope; its reserved names are unscoped.
if (
  packageName.length > 214 ||
  ["node_modules", "favicon.ico"].includes(packageName) ||
  !/^(?:@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*$/.test(packageName)
) {
  throw new Error(`Invalid npm package name: ${packageName}`);
}

const target = resolve(process.cwd(), targetValue);
if (existsSync(target)) throw new Error(`Target already exists: ${target}`);
const template = resolve(projectRoot, "templates/dsh-plugin");
// Read the required inputs before reserving a target that a retry must not overwrite.
const manifest = JSON.parse(readFileSync(resolve(template, "package.json"), "utf8"));
const readme = readFileSync(resolve(template, "README.md"), "utf8")
  .replaceAll("@your-scope/dsh-plugin-example", packageName);
if (!statSync(resolve(template, "cordis.patch.yml")).isFile()) {
  throw new Error("Plugin template is missing its cordis.patch.yml file");
}
manifest.name = packageName;

mkdirSync(target, { recursive: false });
cpSync(template, target, { recursive: true });
writeFileSync(resolve(target, "package.json"), `${JSON.stringify(manifest, null, 2)}\n`);
writeFileSync(resolve(target, "README.md"), readme);
console.log(`Created ${packageName} at ${target}`);
