/** The version after `last`, a tag like "v1.2.3", given the new Conventional Commits. */
export function nextVersion(last: string, subjects: string[]) {
  if (!last) return "0.1.0";
  const [major = 0, minor = 0, patch = 0] = last.slice(1).split(".").map(Number);
  const isFeature = subjects.some((subject) => /^(feat[(:]|\w+(\([^)]+\))?!:)/.test(subject));
  return isFeature ? `${major}.${minor + 1}.0` : `${major}.${minor}.${patch + 1}`;
}
