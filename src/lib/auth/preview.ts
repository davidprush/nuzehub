/**
 * Shared LIVE-PREVIEW OAuth client (server-only — NEVER import from the client).
 *
 * The sandbox serves each live preview on a dynamic `https://*.grok-sandbox.com`
 * URL, which can't be pre-registered per app. The broker instead exposes ONE
 * shared "preview" client that accepts any
 * `https://*.grok-sandbox.com/api/auth/oauth2/callback/*`
 * (broker: `app-builder-deployer/auth/src/preview-oauth.ts`). The client id below
 * is public. The client secret is NEVER stored in this repository: set
 * `GROK_AUTH_CLIENT_SECRET` in the environment, `.env.local`, or `.env` (all
 * git-ignored except `.env.example`). When deployed, the deployer injects a
 * per-app `GROK_AUTH_*` that overrides these (see `server.ts`).
 *
 * The secret MUST equal the broker's `GROK_PREVIEW_CLIENT_SECRET` (set in the
 * broker's Vercel env; the broker stores only the secret's `base64url(SHA-256)`
 * hash). This is a dedicated, low-privilege client (preview-only,
 * `*.grok-sandbox.com`). Rotate it by regenerating the broker env var and this
 * machine's env file together.
 */
import { readEnvSetting } from "../host/env-file.ts";

export const PREVIEW_CLIENT_ID = "grok_preview";

/** Env / dotenv key for the preview client secret. */
export const PREVIEW_CLIENT_SECRET_ENV = "GROK_AUTH_CLIENT_SECRET";

/**
 * Read the preview client secret from the process environment, then `.env.local`,
 * then `.env`. Returns an empty string when it is not set.
 */
export function previewClientSecret(
  root: string = process.cwd(),
  env: Record<string, string | undefined> = process.env,
): string {
  return (readEnvSetting(PREVIEW_CLIENT_SECRET_ENV, root, env) ?? "").trim();
}

/** The shared auth broker issuer (OIDC discovery lives under it). */
export const GROK_ISSUER_DEFAULT = "https://auth.grok.me";

/**
 * Host patterns whose callbacks the preview client accepts. Better Auth derives
 * the live preview's real origin from the request host and validates it against
 * this list (wildcard-matched), so the OAuth `redirect_uri` becomes the concrete
 * `https://<preview-host>/api/auth/oauth2/callback/...` the broker allows.
 */
export const PREVIEW_ALLOWED_HOSTS = ["*.grok-sandbox.com"] as const;
