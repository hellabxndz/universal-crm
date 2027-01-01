const US = [
  ["America/New_York", "Eastern"], ["America/Chicago", "Central"], ["America/Denver", "Mountain"], ["America/Phoenix", "Arizona"],
  ["America/Los_Angeles", "Pacific"], ["America/Anchorage", "Alaska"], ["Pacific/Honolulu", "Hawaii"], ["America/Puerto_Rico", "Atlantic (Puerto Rico)"],
] as const;

/** US zones by their everyday names, plus the current one if it's somewhere else. */
export const timezoneOptions = (current?: string): (readonly [string, string])[] =>
  current && !US.some(([id]) => id === current) ? [...US, [current, current.replaceAll("_", " ")]] : [...US];
