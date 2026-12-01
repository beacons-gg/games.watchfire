// Bundle the DM into one file (the SDK and the game's core included), so its container image needs
// nothing but Node: no install.
import { fileURLToPath } from "node:url";
import { bundle } from "../../scripts/bundle.ts";

const here = (path: string) => fileURLToPath(new URL(path, import.meta.url));
await bundle(here("./src/dm.ts"), here("./dist/dm.mjs"));
