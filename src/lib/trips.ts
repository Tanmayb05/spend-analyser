/** Small stable string hash (FNV-1a, 32-bit). Same input, same number, on server and client. */
export function hashString(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/** A trip has ended once its own end date is before today. Trips without an end date never count as ended. */
export function isTripEnded(endDate: string | null | undefined, today: string): boolean {
  return Boolean(endDate) && endDate!.slice(0, 10) < today;
}
