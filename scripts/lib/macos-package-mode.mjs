export function macPackageMode(env) {
  const preview = env.DSH_ALLOW_ADHOC === "1";
  const release = env.DSH_PRESERVE_SIGNATURE === "1";
  if (preview === release) {
    throw new Error("Set exactly one of DSH_ALLOW_ADHOC=1 (preview) or DSH_PRESERVE_SIGNATURE=1 (signed release).");
  }
  return preview ? "preview" : "release";
}
