import { exactVersion } from './exact-version.mjs';

// The reusable action runs in the caller's checkout without project dependencies.
const version = process.argv[2] ?? '';
if (!exactVersion.test(version)) {
  console.error('harness-version must be an exact SemVer, for example 0.2.1-rc.5');
  process.exitCode = 1;
}
