// The Watchfire DM: a cast of house keepers who play the game like people, to keep the world from
// going quiet. See docs/dm.md.
//
//   node dm.mjs            # run: every few minutes, the keepers due a visit play
//   node dm.mjs status     # the cast and the fires the DM lit, from its state (no network)
//   node dm.mjs health     # the container's health check: has the loop run lately?

import { statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Wallet } from "@beaconsgg/identity";
import {
  connect,
  DEFAULT_SERVERS,
  formatDuration,
  isDown,
  keeperName,
  logsLeft,
  mergeLook,
  needsRecheck,
  nowSec,
  spendLog,
  WORLD_CELLS,
  type FireView,
  type Watchfire,
} from "@watchfire/core";
import { listSetting, log, numberSetting, pacedFetch, setting } from "@watchfire/core/service";
import { DEFAULT_SETTINGS, localDay, nextVisitAt, planVisit, prune, retireAt, shuffle, tzOf, type Action, type DmSettings } from "./director.ts";
import { PLACE_SPREAD_METERS, PLACES } from "./places.ts";
import { DmStore, homeOf, type CastMember, type DmState } from "./store.ts";

// --- settings ---------------------------------------------------------------------------------

const HOME = setting("WATCHFIRE_DM_HOME") ?? ".watchfire-dm";
const SERVERS = listSetting("WATCHFIRE_SERVERS") ?? [...DEFAULT_SERVERS];
const TYPE = setting("WATCHFIRE_FIRE_TYPE");
// Enough logs for the target: a fire needs 6 a day to keep pace with the clock, a keeper has 3.
const CAST_SIZE = numberSetting("WATCHFIRE_DM_CAST", 64);
const TICK_MS = Math.max(1, numberSetting("WATCHFIRE_DM_TICK_MINUTES", 1)) * 60_000;
const WRITES_PER_MINUTE = numberSetting("WATCHFIRE_DM_WRITES_PER_MINUTE", 30);
const DRY_RUN = /^(1|true|yes|on)$/i.test(setting("WATCHFIRE_DM_DRY_RUN") ?? "");
const SETTINGS: DmSettings = {
  ...DEFAULT_SETTINGS,
  targetFires: numberSetting("WATCHFIRE_DM_FIRES", DEFAULT_SETTINGS.targetFires),
  lightsPerDay: numberSetting("WATCHFIRE_DM_LIGHTS_PER_DAY", DEFAULT_SETTINGS.lightsPerDay),
};

/** A visit whose every move failed (servers down, say) is tried again this soon (seconds). */
const RETRY_SEC = 30 * 60;
/** When no server answers, or one stops answering, the DM connects afresh this soon (seconds). */
const RECONNECT_SEC = 10 * 60;
/** The loop beats after every tick and every visit; this long without a beat, it's stuck. */
const STUCK_MS = 3 * TICK_MS + 15 * 60_000;

const HEARTBEAT = join(HOME, "heartbeat");
let lastBeat = Date.now();
const beat = () => {
  lastBeat = Date.now();
  writeFileSync(HEARTBEAT, "");
};

// --- commands ---------------------------------------------------------------------------------

const command = process.argv[2] ?? "run";
if (command === "health") {
  process.exitCode = health();
} else if (command === "status") {
  await status();
} else if (command === "run") {
  await run();
} else {
  console.error(`unknown command "${command}": run, status or health`);
  process.exitCode = 2;
}

function health(): number {
  try {
    return Date.now() - statSync(HEARTBEAT).mtimeMs < STUCK_MS ? 0 : 1;
  } catch {
    return 1;
  }
}

async function status() {
  const state = await new DmStore(HOME).load();
  const now = nowSec();
  const placeOf = (key: string) => PLACES.find((p) => p.key === key);
  console.log(`cast: ${state.cast.length} keepers (${Math.min(CAST_SIZE, state.cast.length)} play)`);
  for (const k of state.cast) {
    const due = k.nextVisitAt - now;
    const home = homeOf(k);
    const tz = tzOf(home);
    console.log(`  ${k.id}  ${keeperName(k.did, { tag: true }).padEnd(24)} ${home.town.padEnd(22)} UTC${tz >= 0 ? "+" : ""}${tz}  next visit ${due > 0 ? `in ${formatDuration(due)}` : "now"}`);
  }
  const tended = Object.entries(state.memory.tended);
  console.log(`fires the DM lit: ${tended.length}`);
  for (const [id, t] of tended) {
    const left = t.retireAt - now;
    console.log(`  ${(placeOf(t.place)?.name ?? t.place).padEnd(32)} ${left > 0 ? `tended for ${formatDuration(left)} more` : "let go"}  ${id}`);
  }
}

// --- the loop ---------------------------------------------------------------------------------

async function run() {
  const store = new DmStore(HOME);
  const state = await store.load();
  const wallets = await fillCast(store, state);
  await store.save(state);
  log("start", { servers: SERVERS, type: TYPE ?? "watchfire", cast: CAST_SIZE, targetFires: SETTINGS.targetFires, dryRun: DRY_RUN });

  // A request that never answers would hold the loop forever: exit, and let the container restart.
  setInterval(() => {
    if (Date.now() - lastBeat > STUCK_MS) {
      log("stuck", { sinceBeat: Math.round((Date.now() - lastBeat) / 1000) });
      process.exit(1);
    }
  }, 60_000).unref();

  let stopping = false;
  let wake = () => {};
  for (const sig of ["SIGTERM", "SIGINT"] as const) {
    process.on(sig, () => {
      stopping = true;
      wake();
    });
  }

  let wf: Watchfire | null = null;
  // Connect afresh every six hours, to pick up servers that changed, or sooner (below).
  let reconnectAt = 0;
  // No server answered: keepers wait until then, still due.
  let waitUntil = 0;
  let down = "";
  let fires: FireView[] = [];
  while (!stopping) {
    beat();
    try {
      const now = nowSec();
      const due = state.cast.slice(0, CAST_SIZE).filter((k) => k.nextVisitAt <= now);
      if (due.length && now >= waitUntil) {
        if (!wf || now >= reconnectAt) {
          wf = await connect({ servers: SERVERS, fetch: pacedFetch(WRITES_PER_MINUTE), ...(TYPE ? { type: TYPE } : {}) });
          reconnectAt = now + 6 * 3600;
        }
        const conn = wf;
        const look = await conn.fires(WORLD_CELLS);
        const failed = new Set(look.failedHosts);
        // Servers that were down at connect, and those that stopped answering since. Logged when it
        // changes, not every tick it lasts.
        const downNow = [...new Set([...conn.statuses.filter(isDown).map((s) => s.host ?? s.origin), ...failed])].sort();
        if (downNow.join(",") !== down) log(downNow.length ? "unreachable" : "reachable", { servers: downNow });
        down = downNow.join(",");
        // One that answered at connect and not now: connect afresh soon, to see it as down (or back).
        if (look.failedHosts.some((h) => conn.statuses.some((s) => s.host === h && s.state === "ok"))) {
          reconnectAt = Math.min(reconnectAt, now + RECONNECT_SEC);
        }
        if (!look.answeredHosts.length) {
          // No server answered, so the world looks empty when it isn't: lighting would only fail
          // (and use up places), and the fires that need logs can't be seen. Wait, and connect afresh.
          wf = null;
          waitUntil = now + RECONNECT_SEC;
        } else {
          fires = mergeLook(fires, look);
          state.memory = prune(state.memory, fires, now, SETTINGS);
          // Where a keeper may light, and the server that takes it: the first that would and answered.
          const lightAt = new Map<string, string>();
          for (const p of PLACES) {
            const target = conn.lightTargets(p).find((t) => !failed.has(t.host ?? t.origin));
            if (target) lightAt.set(p.key, target.origin);
          }
          const cast = new Set(state.cast.map((c) => c.did));
          for (const k of shuffle(due)) {
            if (stopping) break;
            fires = await visit(conn, k, wallets.get(k.id)!, cast, lightAt, state, fires);
            await store.save(state);
            beat();
          }
          // A server that was down (or a membership that was pending) has changed: connect afresh,
          // as the game and the door do.
          if (conn.statuses.some(needsRecheck) && (await conn.recheck())) wf = null;
        }
      }
    } catch (e) {
      log("error", { message: (e as Error).message });
      wf = null;
    }
    if (!stopping) await new Promise<void>((r) => ((wake = r), setTimeout(r, TICK_MS)));
  }
  log("stop");
  process.exit(0);
}

/**
 * Make keepers until the cast is full, each a regular of the place fewest keepers live at, and
 * open every keeper's wallet.
 */
async function fillCast(store: DmStore, state: DmState): Promise<Map<string, Wallet>> {
  const wallets = new Map<string, Wallet>();
  for (const k of state.cast) wallets.set(k.id, await store.wallet(k.id));
  const now = nowSec();
  for (let i = state.cast.length; i < CAST_SIZE; i++) {
    const id = `k${String(i + 1).padStart(2, "0")}`;
    const wallet = await store.wallet(id);
    const residents = (key: string) => state.cast.filter((k) => k.place === key).length;
    const fewest = Math.min(...PLACES.map((p) => residents(p.key)));
    const home = shuffle(PLACES.filter((p) => residents(p.key) === fewest))[0]!;
    state.cast.push({
      id,
      did: wallet.account.did,
      place: home.key,
      // The first visits spread over the next two hours, so the cast doesn't arrive at once.
      nextVisitAt: now + Math.round(Math.random() * 2 * 3600),
      logs: { logsUsed: 0 },
    });
    wallets.set(id, wallet);
    log("keeper", { id, name: keeperName(wallet.account.did), home: home.town });
  }
  return wallets;
}

/** One keeper's visit: plan it, carry it out, and book the next. Returns the world as it now is. */
async function visit(
  wf: Watchfire,
  k: CastMember,
  wallet: Wallet,
  cast: ReadonlySet<string>,
  lightAt: ReadonlyMap<string, string>,
  state: DmState,
  fires: FireView[],
): Promise<FireView[]> {
  const now = nowSec();
  const home = homeOf(k);
  const tz = tzOf(home);
  const today = localDay(now, tz);
  const plan = (mayLight: boolean) =>
    planVisit({
      me: k.did,
      home,
      logsLeft: logsLeft(k.logs, today),
      cast,
      fires,
      memory: state.memory,
      now,
      settings: SETTINGS,
      mayLight,
      covers: (p) => lightAt.has(p.key),
    });
  const done: string[] = [];
  let failed = 0;
  let actions = plan(true);
  while (actions.length) {
    const a = actions.shift()!;
    if (DRY_RUN) {
      done.push(describe(a, fires));
      continue;
    }
    try {
      const fire = await act(wf, wallet, a, k, today, state, now, lightAt.get(a.kind === "light" ? a.place.key : ""));
      if (fire) fires = [...fires.filter((f) => f.id !== fire.id), fire];
      done.push(describe(a, fires));
      // A plan ends at a light: plan the rest of the visit with the fire now in the world.
      if (a.kind === "light") actions = plan(false);
    } catch (e) {
      failed++;
      log("refused", { keeper: keeperName(k.did), move: describe(a, fires), message: (e as Error).message });
    }
  }
  // Nothing went through (a server down, most likely): come back soon rather than tomorrow.
  k.nextVisitAt = failed > 0 && done.length === 0 ? now + RETRY_SEC : nextVisitAt(now, tz);
  log("visit", { keeper: keeperName(k.did), id: k.id, logsLeft: logsLeft(k.logs, today), moves: done, dryRun: DRY_RUN || undefined });
  return fires;
}

/** One move, and the fire as it is afterwards (null if it couldn't be read). Throws when a server refuses it. */
async function act(
  wf: Watchfire,
  wallet: Wallet,
  a: Action,
  k: CastMember,
  today: string,
  state: DmState,
  now: number,
  /** For a light: the server to light on. */
  origin?: string,
): Promise<FireView | null> {
  if (a.kind === "light") {
    // Counted as lit even if it fails, so a place the servers won't take isn't tried every visit.
    state.memory.lights.push({ at: now, place: a.place.key });
    const fire = await wf.light(wallet, { lat: a.place.lat, lng: a.place.lng }, a.place.name, origin, PLACE_SPREAD_METERS);
    k.logs = spendLog(k.logs, today);
    state.memory.tended[fire.id] = { place: a.place.key, litAt: now, retireAt: retireAt(now, SETTINGS) };
    return fire;
  }
  const moves = { feed: wf.feed, ember: wf.collectEmber, warm: wf.warmHands, rake: wf.rakeAshes };
  const r = await moves[a.kind].call(wf, wallet, a.fire);
  if (!r.ok) throw new Error(`${a.kind}: ${r.error ?? "refused"}`);
  if (a.kind === "feed") {
    k.logs = spendLog(k.logs, today);
    if (a.why === "rescue") state.memory.rescues.push({ at: now, fire: a.fire });
  }
  return wf.fire(a.fire).catch(() => null);
}

function describe(a: Action, fires: readonly FireView[]): string {
  if (a.kind === "light") return `light ${a.place.name}`;
  const name = fires.find((f) => f.id === a.fire)?.name ?? a.fire;
  return a.kind === "feed" ? `feed ${name} (${a.why})` : `${a.kind} ${name}`;
}
