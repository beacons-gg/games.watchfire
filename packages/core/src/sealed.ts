// Sealing a wallet store at rest, for the apps that hold keepers for other people or for
// themselves on a server: the SSH door and the DM. Not part of the game's own index: the game
// keeps its one keeper in a file the player owns, unsealed (see docs/beacon-integration.md).
import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import type { SecureKeyStore } from "@beaconsgg/client-sdk";
import { readOrCreate, setting } from "./service.ts";

/** A key store whose values are sealed with AES-256-GCM: `v1:` + base64(iv | tag | ciphertext). */
export function sealed(store: SecureKeyStore, key: Buffer): SecureKeyStore {
  const seal = (plain: string) => {
    const iv = randomBytes(12);
    const c = createCipheriv("aes-256-gcm", key, iv);
    const body = Buffer.concat([c.update(plain, "utf8"), c.final()]);
    return `v1:${Buffer.concat([iv, c.getAuthTag(), body]).toString("base64")}`;
  };
  const unseal = (stored: string) => {
    if (!stored.startsWith("v1:")) throw new Error("unknown sealed keeper format");
    const raw = Buffer.from(stored.slice(3), "base64");
    const d = createDecipheriv("aes-256-gcm", key, raw.subarray(0, 12));
    d.setAuthTag(raw.subarray(12, 28));
    return Buffer.concat([d.update(raw.subarray(28)), d.final()]).toString("utf8");
  };
  return {
    getItem: async (k) => {
      const v = await store.getItem(k);
      return v === null ? null : unseal(v);
    },
    setItem: (k, v) => store.setItem(k, seal(v)),
    deleteItem: (k) => store.deleteItem(k),
  };
}

/**
 * A master key: the setting `name` itself, or the file `<name>_FILE` names (a Docker secret), or
 * else the file `fallback`, made on first use. Without a fallback, a missing key is an error. Hex
 * (openssl rand -hex 32: nothing a settings page could mangle) or base64, 32 bytes.
 */
export function loadMasterKey(name: string, fallback?: string): Buffer {
  const value = setting(name);
  const file = setting(`${name}_FILE`);
  let text: string;
  let source: string;
  if (value) [text, source] = [value, name];
  else if (file) [text, source] = [readFileSync(file, "utf8"), file];
  else if (fallback) [text, source] = [readOrCreate(fallback, () => randomBytes(32).toString("base64")), fallback];
  else throw new Error(`No master key: set ${name}_FILE (or ${name})`);
  const trimmed = text.trim();
  const key = Buffer.from(trimmed, /^[0-9a-f]{64}$/i.test(trimmed) ? "hex" : "base64");
  if (key.length !== 32) throw new Error(`${source} must hold 32 bytes, hex or base64`);
  return key;
}
