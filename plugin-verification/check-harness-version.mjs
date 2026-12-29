// The reusable action runs in the caller's checkout without project dependencies.
const version = process.argv[2] ?? '';
const numeric = '(?:0|[1-9][0-9]*)';
const prerelease = `(?:${numeric}|[0-9]*[A-Za-z-][0-9A-Za-z-]*)`;
const build = '[0-9A-Za-z-]+';
const exact = new RegExp(
  `^${numeric}\\.${numeric}\\.${numeric}(?:-${prerelease}(?:\\.${prerelease})*)?(?:\\+${build}(?:\\.${build})*)?$`,
);
if (!exact.test(version)) {
  console.error('harness-version must be an exact SemVer, for example 0.2.1-rc.5');
  process.exitCode = 1;
}
