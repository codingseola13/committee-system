// Lightweight, zero-dependency failed-login rate limiter (AUD-09).
// Counts failed sign-in attempts per (ip, studentId) and per ip within a fixed
// window so brute-force and credential-stuffing attacks receive HTTP 429 while
// concurrent valid logins (including shared campus NAT and load tests) succeed.

export function createLoginRateLimiter({
  windowMs = 15 * 60_000,
  maxAccountFailures = 10,
  maxIpFailures = 25,
  maxKeys = 5000,
} = {}) {
  const accountBuckets = new Map();
  const ipBuckets = new Map();

  const normIp = (ip) => String(ip || "unknown").trim() || "unknown";
  const normAccount = (studentId) => String(studentId || "").trim().toLowerCase();

  function prune(map, now) {
    for (const [k, entry] of map) {
      if (entry.resetAt <= now) map.delete(k);
    }
    while (map.size > maxKeys) {
      const oldest = map.keys().next().value;
      if (oldest === undefined) break;
      map.delete(oldest);
    }
  }

  function activeBucket(map, key, now) {
    const entry = map.get(key);
    if (!entry) return null;
    if (entry.resetAt <= now) {
      map.delete(key);
      return null;
    }
    return entry;
  }

  function increment(map, key, now) {
    if (map.size >= maxKeys) prune(map, now);
    const existing = activeBucket(map, key, now);
    if (existing) {
      existing.count += 1;
      return existing;
    }
    const created = { count: 1, resetAt: now + windowMs };
    map.set(key, created);
    return created;
  }

  return {
    check(ip, studentId, now = Date.now()) {
      const ipKey = normIp(ip);
      const acctKey = `${ipKey}|${normAccount(studentId)}`;
      const acct = activeBucket(accountBuckets, acctKey, now);
      if (acct && acct.count >= maxAccountFailures) {
        return {
          allowed: false,
          retryAfterSec: Math.max(1, Math.ceil((acct.resetAt - now) / 1000)),
        };
      }
      const byIp = activeBucket(ipBuckets, ipKey, now);
      if (byIp && byIp.count >= maxIpFailures) {
        return {
          allowed: false,
          retryAfterSec: Math.max(1, Math.ceil((byIp.resetAt - now) / 1000)),
        };
      }
      return { allowed: true, retryAfterSec: 0 };
    },

    recordFailure(ip, studentId, now = Date.now()) {
      const ipKey = normIp(ip);
      const acctKey = `${ipKey}|${normAccount(studentId)}`;
      increment(accountBuckets, acctKey, now);
      increment(ipBuckets, ipKey, now);
    },

    recordSuccess(ip, studentId) {
      const ipKey = normIp(ip);
      const acctKey = `${ipKey}|${normAccount(studentId)}`;
      accountBuckets.delete(acctKey);
    },
  };
}
