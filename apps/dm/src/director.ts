// What the DM's keepers do. Pure: the world and the DM's state in, moves out, so it's tested
// without a server. dm.ts carries the moves out.
//
// The DM plays like its keepers are people, by the same rules: three logs a day each, spent at
// times that are daytime where the keeper lives. What it aims for:
//
//   1. Rescue: a fire about to go out (anyone's) gets a log, a few a day at most, so the DM never
//      becomes a fire's main keeper.
//   2. Its own fires burn for a while: each gets a lifespan when it's lit. Until then the DM keeps
//      it topped up to a day and a half ahead, no more, so players' logs always count.
//   3. Then it lets them go dark. "The fire at Hell went dark after 9 days" is part of the game.
//      Once a fire's lifespan is up, the DM stops feeding it, unless players have joined it, when
//      it's theirs and gets only the rescues anyone's fire gets.
//   4. While fewer fires burn than the target, it lights new ones at fun places, ahead of topping
//      up fires in no danger, so an empty world fills in hours rather than days.

import { ageFire, DAY_SEC, distanceKm, FIRE_TUNING, LOW_SEC, moveBlocker, ttlSec, type FireView, type LatLng, type Move } from "@watchfire/core";
import { PLACES, type Place } from "./places.ts";

export interface DmSettings {
  /** How many fires should burn in the world, the DM's and players' together. */
  targetFires: number;
  /** New fires the DM lights a day, at most. */
  lightsPerDay: number;
  /** The DM keeps its living fires burning at least this far ahead (seconds). */
  horizonSec: number;
  /**
   * A fire it doesn't tend gets a rescue log when it has less than this left, and its own fires
   * need a log before anything else is lit (seconds).
   */
  rescueBelowSec: number;
  /** Rescue logs one fire gets from the DM in a day, at most. */
  rescuesPerDay: number;
  /** How long the DM keeps a fire it lit going, at least and at most (seconds). */
  lifespanSec: [number, number];
  /** A place isn't lit again this soon after the DM last lit it (seconds). */
  placeCooldownSec: number;
}

export const DEFAULT_SETTINGS: DmSettings = {
  targetFires: 32,
  lightsPerDay: 32,
  horizonSec: 36 * 3600,
  // When the game starts calling a fire "low".
  rescueBelowSec: LOW_SEC,
  rescuesPerDay: 3,
  lifespanSec: [4 * DAY_SEC, 14 * DAY_SEC],
  placeCooldownSec: 7 * DAY_SEC,
};

/** A fire the DM lit. */
export interface Tended {
  place: string;
  litAt: number;
  /** After this the DM stops feeding it (epoch seconds). */
  retireAt: number;
}

/** What the DM remembers between visits, besides its keepers. */
export interface Memory {
  tended: Record<string, Tended>;
  /** Fires the DM lit, when, and where: for the lights-a-day cap and the place cooldown. */
  lights: { at: number; place: string }[];
  /** Rescue logs on fires it doesn't tend: for the rescues-a-day cap. */
  rescues: { at: number; fire: string }[];
}

export type Action =
  | { kind: "feed"; fire: string; why: "tend" | "rescue" }
  | { kind: "light"; place: Place }
  | { kind: "ember"; fire: string }
  | { kind: "warm"; fire: string }
  | { kind: "rake"; fire: string };

export interface Visit {
  /** The visiting keeper's DID. */
  me: string;
  home: LatLng;
  logsLeft: number;
  /** Every keeper in the DM's cast. */
  cast: ReadonlySet<string>;
  fires: readonly FireView[];
  memory: Memory;
  now: number;
  settings: DmSettings;
  /** False once the keeper has lit a fire this visit: one a visit. */
  mayLight?: boolean;
  /**
   * Whether a server the DM plays on would take a fire at a place right now. A place it wouldn't
   * isn't tried: a failed light still counts against the place's cooldown.
   */
  covers?: (place: Place) => boolean;
  rand?: () => number;
}

/** Rakes are open this long after a fire goes out. */
const RAKE_SEC = ttlSec(FIRE_TUNING.claimTtl);
/** A burning fire within this of a place counts as being there already. */
const SAME_PLACE_KM = 5;

/** Whether players (anyone outside the cast) have laid logs on a fire. */
const hasPlayers = (f: FireView, cast: ReadonlySet<string>) => f.keepers.some((k) => !cast.has(k));

/**
 * A place the DM may light now: a server covers it, none burning there, not lit lately. Null when
 * none is free.
 */
export function freePlace(
  fires: readonly FireView[],
  memory: Memory,
  now: number,
  settings: DmSettings,
  rand = Math.random,
  covers: (place: Place) => boolean = () => true,
): Place | null {
  const lit = fires.filter((f) => f.outAt > now);
  const recent = new Set(memory.lights.filter((l) => now - l.at < settings.placeCooldownSec).map((l) => l.place));
  const free = PLACES.filter((p) => !recent.has(p.key) && !lit.some((f) => distanceKm(f.location, p) < SAME_PLACE_KM) && covers(p));
  return free.length ? free[Math.floor(rand() * free.length)]! : null;
}

/**
 * Everything one keeper does on one visit, in order. A plan that lights a fire ends there: the
 * fire's real id comes from lighting it, so the rest of the visit is planned again afterwards
 * (with `mayLight: false`), and the lighter's other logs go on it then.
 */
export function planVisit(v: Visit): Action[] {
  const rand = v.rand ?? Math.random;
  const { me, cast, memory, now, settings } = v;
  const actions: Action[] = [];
  // A working copy, judged by `now`: logs the keeper lays push fires' "out" times back as it goes.
  const fires = v.fires.map((f) => ({ ...ageFire(f, now), keepers: [...f.keepers] }));
  const can = (move: Move, f: FireView, logsLeft = 0) => moveBlocker(move, f, { me, logsLeft }) === null;
  const rescues = memory.rescues.filter((r) => now - r.at < DAY_SEC);
  let logs = v.logsLeft;

  // Ashes first: its own logs back from fires it kept that have gone dark.
  for (const f of fires) if (now < f.outAt + RAKE_SEC && can("rake", f)) actions.push({ kind: "rake", fire: f.id });

  while (logs > 0) {
    // What needs a log: rescues first, then the fire closest to going out, then the nearest
    // (people lean towards fires near them).
    let best: { f: (typeof fires)[number]; why: "tend" | "rescue"; key: number[] } | null = null;
    for (const f of fires) {
      if (!can("feed", f, logs)) continue;
      const tended = memory.tended[f.id];
      let why: "tend" | "rescue" | null = null;
      if (tended && now < tended.retireAt) {
        if (f.secondsLeft < settings.horizonSec) why = "tend";
      } else if (tended && !hasPlayers(f, cast)) {
        // Its time is up and nobody else has joined it: let it go dark.
      } else if (f.secondsLeft < settings.rescueBelowSec && rescues.filter((r) => r.fire === f.id).length < settings.rescuesPerDay) {
        why = "rescue";
      }
      if (!why) continue;
      const key = [why === "rescue" ? 0 : 1, f.secondsLeft, distanceKm(v.home, f.location)];
      if (!best || before(key, best.key)) best = { f, why, key };
    }
    // Short of fires: light one ahead of a top-up that can wait.
    const lightsToday = memory.lights.filter((l) => now - l.at < DAY_SEC).length;
    const burning = fires.filter((f) => f.phase === "burning").length;
    const mayLight = v.mayLight !== false && burning < settings.targetFires && lightsToday < settings.lightsPerDay;
    const urgent = best && (best.why === "rescue" || best.f.secondsLeft < settings.rescueBelowSec);
    if (mayLight && !urgent) {
      const place = freePlace(fires, memory, now, settings, rand, v.covers);
      if (place) return [...actions, { kind: "light", place }];
    }
    if (best) {
      const f = best.f;
      actions.push({ kind: "feed", fire: f.id, why: best.why });
      f.logs += 1;
      f.outAt += FIRE_TUNING.secPerLog;
      f.secondsLeft += FIRE_TUNING.secPerLog;
      if (!f.keepers.includes(me)) f.keepers.push(me);
      if (best.why === "rescue") rescues.push({ at: now, fire: f.id });
      logs--;
      continue;
    }
    // Keep the rest: a person doesn't throw logs on fires that don't need them.
    break;
  }

  // An ember from each fire it keeps that has earned one (most of the time: people forget).
  for (const f of fires) if (can("ember", f) && rand() < 0.8) actions.push({ kind: "ember", fire: f.id });

  // Warm its hands at a fire or two it hasn't yet, players' fires first: a visitor shows there.
  const unwarmed = fires.filter((f) => can("warm", f));
  const players = unwarmed.filter((f) => !cast.has(f.lighter ?? ""));
  const pool = players.length && rand() < 0.7 ? players : unwarmed;
  const warms = rand() < 0.6 ? Math.min(pool.length, 1 + Math.floor(rand() * 2)) : 0;
  for (const f of shuffle(pool, rand).slice(0, warms)) actions.push({ kind: "warm", fire: f.id });

  return actions;
}

/** Whether sort key `a` comes before `b`. */
const before = (a: number[], b: number[]) => {
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return a[i]! < b[i]!;
  return false;
};

/** The fire's lifespan, from when it's lit. */
export const retireAt = (litAt: number, settings: DmSettings, rand = Math.random) => {
  const [lo, hi] = settings.lifespanSec;
  return litAt + Math.round(lo + rand() * (hi - lo));
};

/**
 * When a keeper next comes by: 5 to 19 hours on, moved to the morning if that's the middle of the
 * night where they live.
 */
export function nextVisitAt(now: number, tzHours: number, rand = Math.random): number {
  let at = now + Math.round((5 + rand() * 14) * 3600);
  const localHour = (((at / 3600 + tzHours) % 24) + 24) % 24;
  if (localHour < 7) at += Math.round((7 - localHour + rand() * 3) * 3600);
  return at;
}

/** The keeper's day (YYYY-MM-DD) where they live: their three logs come back at their midnight. */
export const localDay = (now: number, tzHours: number) => new Date((now + tzHours * 3600) * 1000).toISOString().slice(0, 10);

/** The hours a place is ahead of UTC, near enough: one per 15 degrees of longitude. */
export const tzOf = (p: LatLng) => Math.round(p.lng / 15);

/** Forget what no longer matters: lights and rescues older than the cooldown, fires long gone. */
export function prune(memory: Memory, fires: readonly FireView[], now: number, settings: DmSettings): Memory {
  const seen = new Set(fires.map((f) => f.id));
  const tended = Object.fromEntries(
    // A fire is kept until it's gone from the world, or a month past its lifespan if it never shows.
    Object.entries(memory.tended).filter(([id, t]) => seen.has(id) || now < t.retireAt + 30 * DAY_SEC),
  );
  return {
    tended,
    lights: memory.lights.filter((l) => now - l.at < Math.max(settings.placeCooldownSec, DAY_SEC)),
    rescues: memory.rescues.filter((r) => now - r.at < DAY_SEC),
  };
}

export function shuffle<T>(list: readonly T[], rand = Math.random): T[] {
  const a = [...list];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [a[i], a[j]] = [a[j]!, a[i]!];
  }
  return a;
}
