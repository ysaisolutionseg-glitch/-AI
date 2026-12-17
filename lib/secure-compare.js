// Timing-safe string comparison for secrets and tokens.
//
// Uses SHA-256 hashing of both inputs followed by crypto.timingSafeEqual
// to prevent timing attacks. This ensures that the comparison always takes
// the same amount of time regardless of the input values, including when
// the inputs have different lengths.

import { createHash, timingSafeEqual } from "node:crypto";

/**
 * Compares two values in constant time.
 * Both values are converted to strings, hashed with SHA-256, and compared
 * using crypto.timingSafeEqual.
 *
 * @param {unknown} a - First value to compare
 * @param {unknown} b - Second value to compare
 * @returns {boolean} True if the values are equal, false otherwise
 */
export function safeEqual(a, b) {
  const strA = String(a ?? "");
  const strB = String(b ?? "");

  // Hash both strings to ensure constant-time comparison regardless of length
  const hashA = createHash("sha256").update(strA).digest();
  const hashB = createHash("sha256").update(strB).digest();

  return timingSafeEqual(hashA, hashB);
}