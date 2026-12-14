export const MAX_EXCLUSIONS = 20;
export const MAX_TERM_LENGTH = 40;

export function parseExclusions(raw?: string | string[]) {
  const terms = new Map<string, string>();
  for (const value of Array.isArray(raw) ? raw : [raw ?? ""]) {
    const label = value.trim().slice(0, MAX_TERM_LENGTH);
    const key = label.toLowerCase();
    if (label && !terms.has(key)) terms.set(key, label);
    if (terms.size === MAX_EXCLUSIONS) break;
  }
  return [...terms.values()];
}

export { exclusionTest } from "./format";
