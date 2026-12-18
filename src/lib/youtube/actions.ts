/** The YTT UI actions: what the YouTube port's runAction takes (port.ts). Pure. Stage B14 removed the `brain youtube` argv mapping. */

export type YoutubeAction =
  | { type: "add"; ref: string }
  | { type: "remove"; ref: string }
  | { type: "import-takeout"; file: string }
  | { type: "import-opml"; file: string }
  | { type: "import-list"; file: string }
  | { type: "auth"; mode?: "start" | "status" | "revoke"; captions?: boolean; noBrowser?: boolean }
  | { type: "pause"; channel?: string }
  | { type: "resume"; channel?: string }
  | { type: "retry"; channel?: string }
  | { type: "sync"; backfill?: boolean; limit?: number; channel?: string }
  | { type: "refresh" }
  | { type: "set"; key: string; value: string; channel?: string }
  | { type: "unset"; key?: string; channel: string }
  | { type: "grab"; url: string; first?: number; follow?: boolean; languages?: string; whisper?: boolean }
  | { type: "preset-last-50" };
