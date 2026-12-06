import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomBytes } from "node:crypto";
import { FIRE_TUNING, nearestCity, type FireView } from "@watchfire/core";
import { DEFAULT_SETTINGS, freePlace, localDay, nextVisitAt, planVisit, prune, type Memory, type Visit } from "../src/director.ts";
import { PLACES } from "../src/places.ts";
import { DmStore } from "../src/store.ts";

const NOW = 1_800_000_000;
const H = 3600;
const ME = "did:key:me";
const MATE = "did:key:mate";
const PLAYER = "did:key:player";
const CAST = new Set([ME, MATE]);

const fire = (id: string, left: number, over: Partial<FireView> = {}): FireView => ({
  id: `${id}@test`, name: id, location: { lat: 0, lng: 0 }, lighter: MATE, logs: 3, capacity: 180,
  placedAt: NOW - 10 * H, outAt: NOW + left, phase: left > 0 ? "burning" : "ash", secondsLeft: Math.max(0, left),
  keepers: [MATE], warmth: 0, warmedBy: [], emberHolders: [], raked: [], readAt: NOW, ...over,
});

const empty = (): Memory => ({ tended: {}, lights: [], rescues: [] });
const tend = (m: Memory, f: FireView, retireIn = 5 * 86400) => ((m.tended[f.id] = { place: "x", litAt: NOW - H, retireAt: NOW + retireIn }), m);

const visit = (fires: FireView[], memory: Memory, over: Partial<Visit> = {}): Visit => ({
  me: ME, home: { lat: 0, lng: 0 }, logsLeft: 3, cast: CAST, fires, memory, now: NOW,
  settings: { ...DEFAULT_SETTINGS, targetFires: 0 }, rand: () => 0.99, ...over,
});

const feeds = (actions: ReturnType<typeof planVisit>) => actions.filter((a) => a.kind === "feed");

describe("the DM's keepers", () => {
  test("top its living fires up to the horizon, and no further", () => {
    const low = fire("low", 30 * H);
    const full = fire("full", 40 * H);
    const actions = planVisit(visit([low, full], tend(tend(empty(), low), full)));
    // 30h + 4h = 34h < 36h needs a second log; 38h doesn't. The fire at 40h needs none.
    assert.deepEqual(feeds(actions).map((a) => a.kind === "feed" && a.fire), [low.id, low.id]);
  });

  test("let a fire go dark once its lifespan is up, unless players have joined it", () => {
    const alone = fire("alone", 2 * H);
    const joined = fire("joined", 2 * H, { keepers: [MATE, PLAYER] });
    const memory = tend(tend(empty(), alone, -H), joined, -H);
    const fed = feeds(planVisit(visit([alone, joined], memory)));
    assert.ok(fed.length > 0 && fed.every((a) => a.kind === "feed" && a.fire === joined.id && a.why === "rescue"));
  });

  test("rescue a player's dying fire, a few logs a day at most", () => {
    const theirs = fire("theirs", 2 * H, { lighter: PLAYER, keepers: [PLAYER] });
    assert.equal(feeds(planVisit(visit([theirs], empty()))).length, DEFAULT_SETTINGS.rescuesPerDay);
    const memory = { ...empty(), rescues: [{ at: NOW - H, fire: theirs.id }, { at: NOW - 2 * H, fire: theirs.id }] };
    assert.equal(feeds(planVisit(visit([theirs], memory))).length, 1);
    // A player's fire with plenty left is theirs to keep.
    assert.equal(feeds(planVisit(visit([fire("fine", 20 * H, { lighter: PLAYER, keepers: [PLAYER] })], empty()))).length, 0);
  });

  test("keep their logs when nothing needs one, and never spend more than they have", () => {
    const low = fire("low", H);
    assert.equal(feeds(planVisit(visit([fire("fine", 30 * H)], empty()))).length, 0);
    assert.equal(feeds(planVisit(visit([low], tend(empty(), low), { logsLeft: 1 }))).length, 1);
    assert.equal(planVisit(visit([low], tend(empty(), low), { logsLeft: 0 })).filter((a) => a.kind === "feed" || a.kind === "light").length, 0);
  });

  test("light fires at free places while the world is short, a few a day", () => {
    const settings = { ...DEFAULT_SETTINGS, targetFires: 15, lightsPerDay: 2 };
    // A plan ends at the light. Planned again with the fire lit, the keeper's other logs go on it.
    const first = planVisit(visit([], empty(), { settings }));
    assert.deepEqual(first.map((a) => a.kind), ["light"]);
    const place = first[0]!.kind === "light" ? first[0]!.place : null;
    const lit = fire("lit", FIRE_TUNING.baseSec + FIRE_TUNING.secPerLog, { lighter: ME, keepers: [ME], logs: 1 });
    const memory = { ...tend(empty(), lit), lights: [{ at: NOW, place: place!.key }] };
    const rest = planVisit(visit([lit], memory, { settings, logsLeft: 2, mayLight: false }));
    assert.deepEqual(feeds(rest).map((a) => a.kind === "feed" && a.fire), [lit.id, lit.id]);
    // The day's cap counts lights by the whole cast.
    const lights = (n: number) => ({ ...empty(), lights: Array.from({ length: n }, (_, i) => ({ at: NOW - H, place: PLACES[i]!.key })) });
    assert.equal(planVisit(visit([], lights(1), { settings })).filter((a) => a.kind === "light").length, 1);
    assert.equal(planVisit(visit([], lights(2), { settings })).filter((a) => a.kind === "light").length, 0);
    // The world has enough fires: no lighting.
    const many = Array.from({ length: 15 }, (_, i) => fire(`f${i}`, 30 * H, { lighter: PLAYER, keepers: [PLAYER] }));
    assert.equal(planVisit(visit(many, empty(), { settings })).filter((a) => a.kind === "light").length, 0);
  });

  test("light ahead of a top-up that can wait, but not ahead of a fire in danger", () => {
    const settings = { ...DEFAULT_SETTINGS, targetFires: 15 };
    const fine = fire("fine", 20 * H);
    assert.deepEqual(planVisit(visit([fine], tend(empty(), fine), { settings })).map((a) => a.kind), ["light"]);
    const low = fire("low", 5 * H);
    const actions = planVisit(visit([low], tend(empty(), low), { settings }));
    assert.deepEqual(actions.map((a) => a.kind), ["feed", "feed", "light"], "two logs take it past 12h, then it lights");
  });

  test("don't light where a fire burns or the DM lit lately", () => {
    const [a, b] = PLACES;
    const burningAtA = fire("a", 10 * H, { location: { lat: a!.lat, lng: a!.lng } });
    const memory = { ...empty(), lights: PLACES.filter((p) => p !== a && p !== b).map((p) => ({ at: NOW - 86400, place: p.key })) };
    assert.equal(freePlace([burningAtA], memory, NOW, DEFAULT_SETTINGS)?.key, b!.key);
    assert.equal(freePlace([burningAtA], { ...memory, lights: [...memory.lights, { at: NOW - H, place: b!.key }] }, NOW, DEFAULT_SETTINGS), null);
  });

  test("don't try to light where no server would take it (a failed light still uses up the place)", () => {
    const [a, b] = PLACES;
    assert.notEqual(a!.key, b!.key);
    const onlyB = (p: { key: string }) => p.key === b!.key;
    assert.equal(freePlace([], empty(), NOW, DEFAULT_SETTINGS, Math.random, onlyB)?.key, b!.key);
    // Every server down: nothing is covered, so nothing is lit, and its logs wait.
    const settings = { ...DEFAULT_SETTINGS, targetFires: 4 };
    assert.deepEqual(planVisit(visit([], empty(), { settings, covers: () => false })), []);
  });

  test("rake their logs back, take embers they've earned, and warm their hands", () => {
    const dark = fire("dark", -H, { keepers: [ME] });
    const kept = fire("kept", 30 * H, { keepers: [ME], logs: FIRE_TUNING.emberAt });
    const theirs = fire("theirs", 30 * H, { lighter: PLAYER, keepers: [PLAYER] });
    const actions = planVisit(visit([dark, kept, theirs], empty(), { rand: () => 0.1 }));
    assert.deepEqual(actions.find((a) => a.kind === "rake"), { kind: "rake", fire: dark.id });
    assert.deepEqual(actions.find((a) => a.kind === "ember"), { kind: "ember", fire: kept.id });
    assert.deepEqual(actions.find((a) => a.kind === "warm"), { kind: "warm", fire: theirs.id }, "a player's fire first");
  });

  test("come by in the daytime where they live", () => {
    for (const tz of [-8, 0, 9]) {
      for (let i = 0; i < 50; i++) {
        const at = nextVisitAt(NOW, tz);
        const hour = (((at / H + tz) % 24) + 24) % 24;
        assert.ok(hour >= 7 && at - NOW >= 5 * H, `UTC${tz}: hour ${hour}`);
      }
    }
    assert.equal(localDay(Date.UTC(2026, 0, 1, 23) / 1000, 2), "2026-01-02");
  });

  test("forget lights and rescues once they no longer count", () => {
    const memory: Memory = {
      tended: { "gone@test": { place: "x", litAt: 0, retireAt: NOW - 40 * 86400 }, "here@test": { place: "y", litAt: 0, retireAt: NOW - 40 * 86400 } },
      lights: [{ at: NOW - 8 * 86400, place: "x" }, { at: NOW - 86400, place: "y" }],
      rescues: [{ at: NOW - 2 * 86400, fire: "a" }, { at: NOW - H, fire: "b" }],
    };
    const p = prune(memory, [fire("here", -H)], NOW, DEFAULT_SETTINGS);
    assert.deepEqual(Object.keys(p.tended), ["here@test"]);
    assert.deepEqual(p.lights.map((l) => l.place), ["y"]);
    assert.deepEqual(p.rescues.map((r) => r.fire), ["b"]);
  });
});

describe("the DM's places", () => {
  test("every place is labelled as the town in its name", async () => {
    const keys = new Set<string>();
    for (const p of PLACES) {
      assert.ok(!keys.has(p.key), `${p.key} twice`);
      keys.add(p.key);
      assert.ok(p.name.length <= 48, `${p.name} is too long`);
      assert.equal((await nearestCity(p))?.name, p.town, p.key);
    }
  });
});

describe("the DM's store", () => {
  test("keeps each keeper's wallet sealed, and finds the same one again", async () => {
    const home = mkdtempSync(join(tmpdir(), "wf-dm-"));
    const key = randomBytes(32);
    const store = new DmStore(home, key);
    const [a, b] = [await store.wallet("k01"), await store.wallet("k02")];
    assert.notEqual(a.account.did, b.account.did);
    assert.equal((await new DmStore(home, key).wallet("k01")).account.did, a.account.did);
    const stored = JSON.parse(readFileSync(join(home, "keys.json"), "utf8")) as Record<string, Record<string, string>>;
    assert.ok(Object.values(stored).flatMap(Object.values).every((v) => v.startsWith("v1:")));
  });
});
