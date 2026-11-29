/** Loopback + CSRF (same-origin) gates for YouTube actions. Pure so tests do not need a request. */
import { isLoopbackIp } from "../host/trusted.ts";

export type ActionContext = {
  requestIp?: string | null;
  sameOrigin: boolean;
  open: boolean;
};

export const ACTION_LOOPBACK_ONLY = "YouTube actions can only run on the computer that hosts NuzeHub.";
export const ACTION_CSRF = "Forbidden: cross-site request blocked";
export const ACTION_LOCKED = "This remote session needs the API key.";

export function assertYoutubeRead(ctx: ActionContext): void {
  if (!ctx.open) throw new Error(ACTION_LOCKED);
}

export function assertYoutubeAction(ctx: ActionContext): void {
  if (!ctx.sameOrigin) throw new Error(ACTION_CSRF);
  if (!ctx.open) throw new Error(ACTION_LOCKED);
  if (!isLoopbackIp(ctx.requestIp)) throw new Error(ACTION_LOOPBACK_ONLY);
}
