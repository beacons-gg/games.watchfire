# The DM

Fires that nobody tends go dark, and in a small world that means a quiet one. The DM (like a dungeon master) is a program that keeps the world from going quiet. It runs a cast of **house keepers**: Beacon accounts that play Watchfire like people do. Players are told about it in [how-to-play.md](how-to-play.md#the-rules).

It runs on its own, from its own Docker image, apart from the door, so you choose where and whether it runs. Run **one** DM for the world: two would each think the other's fires were players'.

## What its keepers do

Each house keeper lives somewhere: it's a regular of one of the DM's places, and that sets its time zone. Its first visit is within two hours of joining the cast; after that it comes by every 5 to 19 hours, never in the middle of its night, with **three logs a day** like anyone else (back at its own midnight). On each visit it:

1. **Rakes the ashes** of fires it kept that have gone dark.
2. **Spends its logs where they're needed**, in this order (and among equals, the fire closest to going out, then the nearest):
   - **Rescues: anyone's fire about to go out** (under 12 hours left) gets a log, three a day per fire at most across the whole cast. That slows a dying fire down, but its keepers still have to keep it.
   - **The DM's own fires with under 12 hours left.** Each fire the DM lights gets a **lifespan of 4 to 14 days**. After that the DM stops feeding it and lets it go dark (the watch log needs endings), unless players have laid logs on it, when it's theirs.
   - **A new fire**, if fewer than **32** burn in the world, players' fires included. At most one per visit and 32 a day across the cast, so an empty world fills in a few hours. It picks a place from [`apps/dm/src/places.ts`](../apps/dm/src/places.ts) (70 of them) with no fire burning there and that the DM hasn't lit in the last week, and lays the rest of its logs on it.
   - **Top-ups**: the DM's own fires get logs until they have a day and a half left, no more.
4. Otherwise **keeps its logs**, like a person would.
5. **Takes an ember** from fires it keeps that hold 5 logs (most of the time), and **warms its hands** at a fire or two, players' fires first.

It sets no profile names, so its keepers show up with made-up names ("Amber Wren"), the same as a player who hasn't chosen one. The rules are in [`apps/dm/src/director.ts`](../apps/dm/src/director.ts), with tests in `apps/dm/test`.

### How many keepers

A fire needs 6 logs a day to keep pace with the clock, so 32 fires need about 192 logs a day: 64 keepers' worth. That's the default cast. With fewer, the DM's fires burn shorter lives.

### The places

Places with names that are fun to have a fire at: Smokey Point, Hell (twice), Toast, Burns, Sparks, Burntisland, Frostproof, Santa Claus, Batman… Each is a town in the game's city list, at that town's coordinates, and the fire is lit within 300 m, so the game labels it with the town in its name. A test checks every one. To add a place, find the town with the game's place search, copy its coordinates, and give it a new `key`. Don't rename a key that's been used: it's how the DM remembers where it lit.

## Run it

```sh
echo "WATCHFIRE_DM_MASTER_KEY=$(openssl rand -hex 32)" >> .env   # back this up separately
docker compose -f compose.dm.yaml up -d --build
docker compose -f compose.dm.yaml logs -f dm
```

Every release publishes the image, for x64 and ARM, as `ghcr.io/beacons-gg/watchfire-dm` (tagged with the version, and `latest`). To run that rather than build it, set `WATCHFIRE_DM_IMAGE=ghcr.io/beacons-gg/watchfire-dm:latest` in `.env` and use `docker compose -f compose.dm.yaml pull && docker compose -f compose.dm.yaml up -d`. Or with the image alone:

```sh
docker run -d --name watchfire-dm -v watchfire-dm:/data -e WATCHFIRE_DM_MASTER_KEY=<hex> ghcr.io/beacons-gg/watchfire-dm:latest
```

Try it first with `WATCHFIRE_DM_DRY_RUN=1`: it reads the real world and logs what each keeper would do, without making a move. Or play on test fires that normal play never shows: `WATCHFIRE_FIRE_TYPE=watchfire-dev`.

**Its data** lives in `/data` (a volume): `dm.json` (the cast, and what it remembers: the fires it lit, when, and its rescues) and `keys.json` (each keeper's wallet, every value sealed with the master key). Lose the volume and the DM starts over with a new cast; lose the master key and the old cast's wallets can't be opened. Without a master key it makes one in `/data/master.key`, which is fine for trying it out but keeps the key next to what it seals.

**Its log** is one JSON line per event: `keeper` (a keeper made), `start`, `visit` (who, and the moves they made), `refused` (a move a server turned down, and why), `unreachable` / `reachable` (the servers that aren't answering, when that changes), `error`, `stuck` (the loop stopped answering, so it exits and the container restarts), `stop`. A visit where every move failed is tried again in half an hour. When no server answers, keepers don't visit (an unseen world looks empty, and they'd try to light fires everywhere): they stay due, and the DM connects afresh in 10 minutes. A server that stops answering gets a fresh connect within 10 minutes too, and one that was down is checked on every look, as the game does. Keepers only light where a server that answered would take the fire.

```sh
docker compose -f compose.dm.yaml exec dm node dm.mjs status   # the cast, and the fires it lit
```

### Settings

| Setting | Default | |
| --- | --- | --- |
| `WATCHFIRE_DM_MASTER_KEY` / `_FILE` | made in `/data` | 32 bytes, hex or base64, that seal the keepers' wallets |
| `WATCHFIRE_DM_CAST` | `64` | How many keepers play. Lowering it rests the rest; raising it makes more |
| `WATCHFIRE_DM_FIRES` | `32` | How many fires should burn in the world, players' included |
| `WATCHFIRE_DM_LIGHTS_PER_DAY` | `32` | New fires the DM lights a day, at most |
| `WATCHFIRE_DM_TICK_MINUTES` | `1` | How often it checks who's due a visit (1 at least) |
| `WATCHFIRE_DM_WRITES_PER_MINUTE` | `30` | Spaces its moves out, under Beacon's limit per address |
| `WATCHFIRE_DM_DRY_RUN` | off | `1` (or `true`): plan visits and log them, make no moves |
| `WATCHFIRE_SERVERS` | `https://9q72.beacons.gg` | Beacon servers, comma-separated |
| `WATCHFIRE_FIRE_TYPE` | `watchfire` | `watchfire-dev` for test fires |
| `WATCHFIRE_DM_HOME` | `/data` | Where it keeps its data |

### Develop

```sh
nvm use
WATCHFIRE_DM_HOME=.watchfire-dm WATCHFIRE_FIRE_TYPE=watchfire-dev pnpm -C apps/dm run dev
node --test apps/dm/test/*.test.ts
```
