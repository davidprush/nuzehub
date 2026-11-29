/** Map UI actions to `brain youtube` argv. Pure. */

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

export function argvFor(action: YoutubeAction): string[][] {
  switch (action.type) {
    case "add":
      return [["add", action.ref, "--json"]];
    case "remove":
      return [["remove", action.ref]];
    case "import-takeout":
      return [["import-takeout", action.file, "--json"]];
    case "import-opml":
      return [["import-opml", action.file, "--json"]];
    case "import-list":
      return [["import-list", action.file, "--json"]];
    case "auth": {
      if (action.mode === "status") return [["auth", "--status"]];
      if (action.mode === "revoke") return [["auth", "--revoke"]];
      const args = ["auth", "--no-browser"];
      if (action.captions) args.push("--captions");
      return [args];
    }
    case "pause":
      return [action.channel ? ["pause", "--channel", action.channel] : ["pause"]];
    case "resume":
      return [action.channel ? ["resume", "--channel", action.channel] : ["resume"]];
    case "retry":
      return [action.channel ? ["retry", "--channel", action.channel] : ["retry"]];
    case "sync": {
      const args = ["sync", "--json"];
      if (action.backfill) args.push("--backfill");
      if (action.limit) args.push("--limit", String(action.limit));
      if (action.channel) args.push("--channel", action.channel);
      return [args];
    }
    case "refresh":
      return [["refresh", "--json"]];
    case "set": {
      const args = ["set", action.key, action.value];
      if (action.channel) args.push("--channel", action.channel);
      return [args];
    }
    case "unset": {
      const args = ["unset", "--channel", action.channel];
      if (action.key) args.push(action.key);
      return [args];
    }
    case "grab": {
      const args = ["grab", action.url, "--json"];
      if (action.first && action.first > 0) args.push("--first", String(action.first));
      if (action.follow) args.push("--follow");
      return [args];
    }
    case "preset-last-50":
      return [
        ["set", "retrieval.backfill", "last_n"],
        ["set", "retrieval.last_n", "50"],
      ];
    default: {
      const _never: never = action;
      return _never;
    }
  }
}

/** Optional settings to apply and restore around a one-off grab. */
export function grabOverrides(action: Extract<YoutubeAction, { type: "grab" }>): { key: string; value: string }[] {
  const out: { key: string; value: string }[] = [];
  if (action.languages) out.push({ key: "retrieval.languages", value: action.languages });
  if (typeof action.whisper === "boolean") out.push({ key: "retrieval.whisper", value: action.whisper ? "true" : "false" });
  return out;
}
