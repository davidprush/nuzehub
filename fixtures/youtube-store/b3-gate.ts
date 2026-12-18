// Stage B5 test kit: hands the state-store tests the real Stage B3 cool-down controller and SQLite store. It lives outside src/
// so B3's guard test ("nothing in NuzeHub imports the cool-down modules yet") keeps meaning what it says: state-store.ts keeps
// the cool-down state with the same shape and imports no cool-down module. MIT, David P. Rush <davidprush@gmail.com>
export { CooldownController, MemoryCooldownStore, emptyState, COOLDOWN_SCHEMA } from "../../src/lib/youtube/cooldown.ts";
export type { CooldownState, CooldownStore } from "../../src/lib/youtube/cooldown.ts";
export { SqliteCooldownStore } from "../../src/lib/youtube/cooldown-sqlite-store.ts";
