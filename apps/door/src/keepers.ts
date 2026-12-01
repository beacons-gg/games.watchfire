import { createHash } from "node:crypto";
import { join } from "node:path";
import { loadOrCreateWallet, revealRecoveryPhrase } from "@beaconsgg/client-sdk";
import type { Wallet } from "@beaconsgg/identity";
import { loadMasterKey, sealed } from "@watchfire/core/sealed";
import type { KeeperStore } from "watchfire/session";
import type { DoorStore, FileStore } from "./store.ts";

export interface Keeper {
  wallet: Wallet;
  store: KeeperStore;
  /** The recovery phrase, for "take your keeper home". */
  revealPhrase(): Promise<string | null>;
}

/** A keeper's id in the store: its SSH key's SHA-256, hex. */
const keeperId = (sshKey: Buffer) => createHash("sha256").update(sshKey).digest("hex");

/**
 * The door holds a Beacon wallet for each SSH key: an SSH session can't sign with the player's own
 * keys. Each keeper is kept in the door's store under its SSH key's SHA-256, the wallet store's
 * values (recovery phrase included) encrypted with the door's master key (AES-256-GCM), so the
 * store (files or a database) is no use without it.
 *
 * The master key (32 bytes, hex or base64) comes from the environment or a secret file, or, for a door
 * kept in files, is made once and kept in `<home>/master.key` (see masterKey). Moving it to a KMS
 * is on the roadmap.
 */
export class Keepers {
  private readonly store: DoorStore;
  private readonly key: Buffer;

  constructor(store: DoorStore, key: Buffer) {
    this.store = store;
    this.key = key;
  }

  /**
   * The keeper for an SSH public key (its wire-format blob): made on the first visit. The door
   * seats one session per keeper, so two opens of one key never race to make two wallets.
   */
  async open(sshKey: Buffer): Promise<Keeper> {
    const kept = await this.store.keeper(keeperId(sshKey));
    const keys = sealed(kept.keys, this.key);
    return { wallet: await loadOrCreateWallet(keys), store: kept.state, revealPhrase: () => revealRecoveryPhrase(keys) };
  }
}

/**
 * The master key: WATCHFIRE_DOOR_MASTER_KEY itself, or the file WATCHFIRE_DOOR_MASTER_KEY_FILE
 * names (a Docker secret), or else, for a door kept in files, `<home>/master.key`, made on first
 * start. A door kept in a database must be given it: making one would leave it on this disk,
 * where nobody would think to back it up.
 */
export function masterKey(store: DoorStore): Buffer {
  return loadMasterKey("WATCHFIRE_DOOR_MASTER_KEY", store.kind === "files" ? join((store as FileStore).home, "master.key") : undefined);
}
