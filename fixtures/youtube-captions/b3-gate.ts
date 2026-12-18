// Stage B4 test kit: hands the caption tests the real Stage B3 CooldownController and its classifiers. It lives outside src/
// so that B3's own guard test ("nothing in NuzeHub imports the cool-down modules yet") keeps meaning what it says: the B4
// production modules take the gate and policy by injection and import no cool-down module. MIT, David P. Rush <davidprush@gmail.com>
export { CooldownController, MemoryCooldownStore, makeFailure, inspectResponse, classifyPlayability, classifyMessage, classifyThrown } from "../../src/lib/youtube/cooldown.ts";
export { JsonFileCooldownStore } from "../../src/lib/youtube/cooldown-store.ts";
import { makeFailure, inspectResponse, classifyPlayability, classifyMessage } from "../../src/lib/youtube/cooldown.ts";
import type { FailurePolicy } from "../../src/lib/youtube/captions-chain.ts";

/** The B3 classifiers as the caption chain's FailurePolicy. */
export const b3Policy: FailurePolicy = {
  makeFailure: (cls, init) => makeFailure(cls as Parameters<typeof makeFailure>[0], init),
  inspectResponse: (res, opts) => inspectResponse(res, opts),
  classifyPlayability: (status, reason) => classifyPlayability(status, reason),
  classifyMessage: (text) => classifyMessage(text),
};
