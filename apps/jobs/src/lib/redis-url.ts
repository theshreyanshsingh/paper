/**
 * Catch the common mistake `redis://:nearzero@379@host` (two `@` in the "auth" segment).
 * Prefer `redis://USERNAME:PASSWORD@HOST:PORT` or encode `@` in the password as `%40`.
 */
export function explainRedisUrlIfLikelyMalformed(url: string): string | null {
  const trimmed = url.trim();
  if (!trimmed.startsWith('redis://') && !trimmed.startsWith('rediss://')) {
    return null;
  }
  const noScheme = trimmed.replace(/^rediss?:\/\//, '');
  const atCount = (noScheme.match(/@/g) ?? []).length;
  if (atCount >= 2 && /^:[^/]+@/.test(noScheme)) {
    return (
      'REDIS_URL looks like `redis://:part1@part2@HOST` — the second @ confuses parsers. ' +
      'If username is `part1` and password is `part2`, use `redis://part1:part2@HOST:PORT`. ' +
      'If the password contains `@`, use %40 instead of @.'
    );
  }
  return null;
}
