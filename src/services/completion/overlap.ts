/** Remove only an exact suffix/prefix overlap with text already after the cursor. */
export function trimSuffixOverlap(completion: string, suffix: string): string {
  const max = Math.min(completion.length, suffix.length);
  for (let n = max; n > 0; n--) {
    if (completion.endsWith(suffix.slice(0, n))) return completion.slice(0, -n);
  }
  return completion;
}
