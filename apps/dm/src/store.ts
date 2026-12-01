// What the DM keeps, in its home folder (/data in the image): `dm.json`, its cast and its memory,
// and `keys.json`, its keepers' wallets, every value sealed with the master key. Both written
// atomically, owner-only. One process owns the folder, so keys.json is read once and kept.

import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { loadOrCreateWallet, type SecureKeyStore } from "@beaconsgg/client-sdk";
import type { Wallet } from "@beaconsgg/identity";
import type { DailyLogs } from "@watchfire/core";
import { loadMasterKey, sealed } from "@watchfire/core/sealed";
import { readJson, serial, writePrivate } from "watchfire/local";
import type { Memory } from "./director.ts";
import { PLACES, type Place } from "./places.ts";

export interface CastMember {
  /** Its key in keys.json: "k01", "k02"… */
  id: string;
  did: string;
  /** The key of the place it lives, a regular there: it sets the keeper's time zone. */
  place: string;
  nextVisitAt: number;
  logs: DailyLogs;
}

export interface DmState {
  version: 1;
  cast: CastMember[];
  memory: Memory;
}

/** Where a keeper lives. (A place taken off the list leaves its keepers living at the first.) */
export const homeOf = (k: CastMember): Place => PLACES.find((p) => p.key === k.place) ?? PLACES[0]!;

export class DmStore {
  private readonly home: string;
  private key: Buffer | undefined;
  private keys: Promise<Record<string, Record<string, string>>> | undefined;
  private readonly keysPath: string;
  private readonly oneAtATime: ReturnType<typeof serial>;

  /** `key` for tests; otherwise the master key is loaded when a wallet is first opened. */
  constructor(home: string, key?: Buffer) {
    this.home = home;
    this.key = key;
    this.keysPath = join(home, "keys.json");
    this.oneAtATime = serial(this.keysPath);
    mkdirSync(home, { recursive: true, mode: 0o700 });
  }

  async load(): Promise<DmState> {
    return (await readJson<DmState>(join(this.home, "dm.json"))) ?? { version: 1, cast: [], memory: { tended: {}, lights: [], rescues: [] } };
  }

  save(state: DmState): Promise<void> {
    return writePrivate(join(this.home, "dm.json"), JSON.stringify(state));
  }

  /** A cast member's wallet: made the first time, sealed at rest. */
  wallet(id: string): Promise<Wallet> {
    this.key ??= masterKey(this.home);
    return loadOrCreateWallet(sealed(this.keyStore(id), this.key));
  }

  /** One keeper's entries in keys.json. */
  private keyStore(id: string): SecureKeyStore {
    const all = () => (this.keys ??= readJson<Record<string, Record<string, string>>>(this.keysPath).then((k) => k ?? {}));
    const change = (edit: (mine: Record<string, string>) => void) =>
      this.oneAtATime(async () => {
        const a = await all();
        edit((a[id] ??= {}));
        await writePrivate(this.keysPath, JSON.stringify(a));
      });
    return {
      getItem: async (k) => (await all())[id]?.[k] ?? null,
      setItem: (k, v) => change((m) => void (m[k] = v)),
      deleteItem: (k) => change((m) => void delete m[k]),
    };
  }
}

/**
 * The master key: WATCHFIRE_DM_MASTER_KEY, or the file WATCHFIRE_DM_MASTER_KEY_FILE names (a
 * Docker secret), or else `<home>/master.key`, made on first start. The last keeps the key next to
 * what it seals: fine for trying it out, not for a DM you want to keep.
 */
const masterKey = (home: string) => loadMasterKey("WATCHFIRE_DM_MASTER_KEY", join(home, "master.key"));
