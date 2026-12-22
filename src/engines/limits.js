const LIMIT = /rate.?limit|usage limit|session limit|weekly limit|quota|too many requests|\b429\b/i;
const PERMANENT = /usage limit|limit reached|quota (exceeded|exhausted)|insufficient (balance|credits)/i;

export const isLimitError = (text) => LIMIT.test(text || "");

/** Some CLIs silently retry when a limit is reached; this catches the permanent limit in stderr. */
export function permanentLimit(line) {
  if (!/error/i.test(line) || !PERMANENT.test(line)) return "";
  return /error\.error="?([^"]{1,300})/.exec(line)?.[1] || line.slice(0, 300);
}
