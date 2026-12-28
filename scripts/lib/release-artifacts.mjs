import {
  constants,
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { basename, extname, join, relative, resolve, sep } from "node:path";
import { walkFiles } from "./files.mjs";

const platformFiles = {
  macos: [".dmg", ".dmg.sha256", ".app.tar.gz", ".app.tar.gz.sig"],
  windows: [".exe", ".exe.sha256", ".exe.sig"],
  linux: [
    ".AppImage",
    ".AppImage.sha256",
    ".AppImage.sig",
    ".deb",
    ".deb.sha256",
    ".deb.sig",
  ],
};

const installerFolders = new Map([
  [".dmg", "dmg"],
  [".exe", "nsis"],
  [".msi", "msi"],
  [".appimage", "appimage"],
  [".deb", "deb"],
  [".rpm", "rpm"],
]);

export function isReleaseInstaller(bundleRoot, file) {
  const parts = relative(resolve(bundleRoot), resolve(file)).split(sep);
  const expectedFolder = installerFolders.get(extname(file).toLowerCase());
  return parts.length === 2 && parts[0] === expectedFolder && !basename(file).startsWith("rw.");
}

export function stageReleaseArtifacts(platform, bundleRoot, outputDirectory, options = {}) {
  const requiredSuffixes = platformFiles[platform];
  if (!requiredSuffixes) {
    throw new Error(`Unsupported release platform: ${platform}`);
  }

  const sourceRoot = resolve(bundleRoot);
  const destinationRoot = resolve(outputDirectory);
  if (!existsSync(sourceRoot)) {
    throw new Error(`Release bundle root does not exist: ${sourceRoot}`);
  }

  const macArchitecture = options.macArchitecture;
  const version = options.version;
  if (platform === "macos") {
    if (!["aarch64", "x64"].includes(macArchitecture) || !version) {
      throw new Error("macOS staging requires aarch64|x64 architecture and a version");
    }
  }

  const files = walkFiles(sourceRoot);
  const sources = new Map();
  for (const suffix of requiredSuffixes) {
    const matches = files.filter(
      (file) => file.endsWith(suffix) && !basename(file).startsWith("rw."),
    );
    if (matches.length !== 1) {
      throw new Error(
        `${platform} release requires exactly one ${suffix} artifact, found ${matches.length}`,
      );
    }
    sources.set(suffix, matches[0]);
  }

  // Renaming both macOS artifacts would otherwise hide an unrelated signature.
  for (const [suffix, source] of sources) {
    if (suffix.endsWith(".sig") && source !== `${sources.get(suffix.slice(0, -4))}.sig`) {
      throw new Error(`Release signature must be next to its matching artifact: ${basename(source)}`);
    }
  }

  // Validate the whole batch before a later error can strand earlier files.
  const plan = new Map();
  for (const [suffix, source] of sources) {
    const destinationName = (
      platform === "macos" && suffix.startsWith(".app.tar.gz")
        ? `DSH Desk_${version}_${macArchitecture}${suffix}`
        : basename(source)
    ).replaceAll(" ", ".");
    const destination = join(destinationRoot, destinationName);
    if (existsSync(destination)) {
      throw new Error(`Refusing to overwrite staged release artifact: ${destination}`);
    }
    let checksumText = null;
    if (suffix.endsWith(".sha256")) {
      // The checksum writer records the build filename; release assets use dotted names.
      const sourceName = basename(source, ".sha256");
      const publishedName = basename(destination, ".sha256");
      const checksum = /^([0-9a-f]{64})  ([^\r\n]+)\r?\n?$/i.exec(
        readFileSync(source, "utf8"),
      );
      if (
        !checksum ||
        source !== `${sources.get(suffix.slice(0, -".sha256".length))}.sha256` ||
        checksum[2] !== sourceName ||
        !plan.has(join(destinationRoot, publishedName))
      ) {
        throw new Error(`Checksum must name its staged installer: ${sourceName}`);
      }
      checksumText = `${checksum[1]}  ${publishedName}\n`;
    }
    plan.set(destination, { source, checksumText });
  }

  mkdirSync(destinationRoot, { recursive: true });
  for (const [destination, { source, checksumText }] of plan) {
    if (checksumText === null) copyFileSync(source, destination, constants.COPYFILE_EXCL);
    else writeFileSync(destination, checksumText, { flag: "wx" });
  }
  return [...plan.keys()];
}

export function assembleUpdateManifest({
  artifactDirectory,
  version,
  tag,
  repository,
  notes = "See the GitHub release for details.",
  pubDate = new Date().toISOString(),
}) {
  if (!version || tag !== `v${version}`) {
    throw new Error(`Release tag ${tag ?? "missing"} must match version ${version ?? "missing"}`);
  }
  if (!/^[^/]+\/[^/]+$/.test(repository ?? "")) {
    throw new Error(`Invalid GitHub repository: ${repository ?? "missing"}`);
  }

  const root = resolve(artifactDirectory);
  const files = walkFiles(root);
  const macosArm64 = signedArtifact(files, "_aarch64.app.tar.gz");
  const macosX64 = signedArtifact(files, "_x64.app.tar.gz");
  const windows = signedArtifact(files, ".exe");
  const appImage = signedArtifact(files, ".AppImage");
  const deb = signedArtifact(files, ".deb");
  const entry = (artifact) => ({
    signature: artifact.signature,
    url: releaseAssetUrl(repository, tag, basename(artifact.path)),
  });

  const macosArm64Entry = entry(macosArm64);
  const macosX64Entry = entry(macosX64);
  const windowsEntry = entry(windows);
  const appImageEntry = entry(appImage);
  const manifest = {
    version,
    notes,
    pub_date: pubDate,
    platforms: {
      "darwin-aarch64": macosArm64Entry,
      "darwin-aarch64-app": macosArm64Entry,
      "darwin-x86_64": macosX64Entry,
      "darwin-x86_64-app": macosX64Entry,
      "windows-x86_64": windowsEntry,
      "windows-x86_64-nsis": windowsEntry,
      "linux-x86_64": appImageEntry,
      "linux-x86_64-appimage": appImageEntry,
      "linux-x86_64-deb": entry(deb),
    },
  };
  const output = join(root, "latest.json");
  writeFileSync(output, `${JSON.stringify(manifest, null, 2)}\n`);
  return { manifest, output };
}

function signedArtifact(files, suffix) {
  const matches = files.filter((file) => file.endsWith(suffix));
  if (matches.length !== 1) {
    throw new Error(`Release requires exactly one ${suffix} artifact, found ${matches.length}`);
  }
  const signaturePath = `${matches[0]}.sig`;
  if (!files.includes(signaturePath)) {
    throw new Error(`Release signature is missing for ${basename(matches[0])}`);
  }
  const signature = readFileSync(signaturePath, "utf8").trim();
  validateEncodedSignature(basename(matches[0]), signature);
  return { path: matches[0], signature };
}

export function validateEncodedSignature(name, encoded) {
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(encoded)) {
    throw new Error(`Release artifact ${name} has a malformed signature`);
  }
  const lines = Buffer.from(encoded, "base64").toString("utf8").trim().split(/\r?\n/);
  if (
    lines.length !== 4 ||
    !lines[0].startsWith("untrusted comment:") ||
    !lines[2].startsWith("trusted comment:")
  ) {
    throw new Error(`Release artifact ${name} has malformed minisign data`);
  }
}

function releaseAssetUrl(repository, tag, filename) {
  return `https://github.com/${repository}/releases/download/${encodeURIComponent(tag)}/${encodeURIComponent(filename)}`;
}
