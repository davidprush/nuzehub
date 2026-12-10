/** Loopback-or-trusted-device + CSRF (same-origin) gates for YouTube actions. Pure so tests do not need a request. */
import { isLoopbackIp } from "../host/trusted.ts";

export type ActionContext = {
  /** The real socket address of the connection. Never X-Forwarded-For, Forwarded or X-Real-IP. */
  requestIp?: string | null;
  /** 1.3.4: true only when the socket address matches NUZEHUB_TRUSTED_IPS (instance.server.ts peerKind() === "trusted"). */
  trustedPeer?: boolean;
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
  if (!isLoopbackIp(ctx.requestIp) && ctx.trustedPeer !== true) throw new Error(ACTION_LOOPBACK_ONLY);
}
