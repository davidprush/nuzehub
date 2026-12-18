/** Stage B6 test bridge to the Stage B5 state store (tests and the restart child only; production B6 modules take any object
 * with the store's .db and never import state-store.ts, so B5 stays shadow-only). MIT, David P. Rush <davidprush@gmail.com> */
export { YoutubeStateStore, STATE_SCHEMA_VERSION } from "../../src/lib/youtube/state-store.ts";
