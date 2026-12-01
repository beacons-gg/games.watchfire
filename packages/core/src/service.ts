// For the apps that run as services, the SSH door and the DM: settings, the log line, pacing
// writes to Beacon, and secrets kept in files. Nothing here runs on load, so an entry point can use
// it to report a setting that stops it.
import { existsSync, readFileSync, writeFileSync } from "node:fs";

/** A setting, or undefined when it's unset or blank (a blank line in .env means "the default"). */
export const setting = (name: string): string | undefined => process.env[name]?.trim() || undefined;

/** A list setting, comma-separated, or undefined when it's unset or blank. */
export const listSetting = (name: string): string[] | undefined => {
  const list = setting(name)?.split(",").map((s) => s.trim()).filter(Boolean);
  return list?.length ? list : undefined;
};

/** A number setting, its default when unset or blank. Anything else that isn't a number is an error, which stops the app. */
export function numberSetting(name: string, fallback: number): number {
  const raw = setting(name);
  if (raw === undefined) return fallback;
  const n = Number(raw);
  if (!Number.isFinite(n) || n < 0) throw new Error(`${name} must be a number, not "${raw}"`);
  return n;
}

/** One JSON line on stdout. */
export const log = (event: string, fields: Record<string, unknown> = {}) =>
  console.log(JSON.stringify({ t: new Date().toISOString(), event, ...fields }));

/** A secret made once and kept (owner-only): a door's host key, a master key. */
export function readOrCreate(path: string, make: () => string): string {
  if (!existsSync(path)) writeFileSync(path, make(), { mode: 0o600 });
  return readFileSync(path, "utf8");
}

/** What a fetch call asks for: its method (upper case) and URL, from either way of calling fetch. */
export function requestOf(input: RequestInfo | URL, init?: RequestInit): { method: string; url: URL; read: boolean } {
  const method = (init?.method ?? (input instanceof Request ? input.method : "GET")).toUpperCase();
  const url = new URL(input instanceof Request ? input.url : String(input));
  return { method, url, read: method === "GET" || method === "HEAD" };
}

/**
 * Beacon limits signed writes per address (120 a minute by default), and every door player (or
 * DM keeper) writes from one address. This fetch spaces writes (any non-GET) to each server evenly, at
 * `perMinute`, so the door stays under that. Reads go straight through.
 *
 * A write that would wait longer than `maxWaitMs` isn't queued: it gets the answer Beacon itself
 * gives an over-budget write (`rateLimited`), so the player sees "try again in a moment" at once
 * instead of the SDK timing the request out (15 s) while it waits here.
 */
export function pacedFetch(perMinute = 100, inner: typeof fetch = fetch, windowMs = 60_000, maxWaitMs = 10_000): typeof fetch {
  const gap = windowMs / perMinute;
  const nextAt = new Map<string, number>(); // origin -> when its next write may go

  return (async (input: RequestInfo | URL, init?: RequestInit) => {
    const { read, url } = requestOf(input, init);
    if (read) return inner(input, init);
    const origin = url.origin;
    const now = Date.now();
    const at = Math.max(now, nextAt.get(origin) ?? 0);
    if (at - now > maxWaitMs) return busy(Math.ceil((at - now) / 1000));
    nextAt.set(origin, at + gap);
    if (at > now) await new Promise((r) => setTimeout(r, at - now));
    return inner(input, init);
  }) as typeof fetch;
}

/** Beacon's own refusal for an over-budget write, so the SDK and the game treat it the same. */
const busy = (retryAfterSec: number) =>
  new Response(JSON.stringify({ ok: false, error: "rateLimited", message: "The door is busy. Try again in a moment." }), {
    status: 429,
    headers: { "content-type": "application/json", "retry-after": String(retryAfterSec) },
  });
