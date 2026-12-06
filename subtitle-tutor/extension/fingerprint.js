// File fingerprint (same algorithm as server/local/fingerprint.js):
// sha256("<size>|" + first 1 MiB + middle 1 MiB + last 1 MiB), first 24 hex chars.
const CHUNK = 1024 * 1024;

export async function fingerprint(file) {
  const size = file.size;
  const parts = [new TextEncoder().encode(`${size}|`)];
  const ranges = size <= 3 * CHUNK
    ? [[0, size]]
    : [[0, CHUNK], [Math.floor(size / 2) - CHUNK / 2, Math.floor(size / 2) + CHUNK / 2], [size - CHUNK, size]];
  for (const [a, b] of ranges) parts.push(new Uint8Array(await file.slice(a, b).arrayBuffer()));
  const all = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) {
    all.set(p, o);
    o += p.length;
  }
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', all));
  return [...digest].map((b) => b.toString(16).padStart(2, '0')).join('').slice(0, 24);
}
