/** YouTube transcripts (YT-E) types. Matches Second Brain 1.4.0 docs/YOUTUBE.md (sb-youtube-transcript/1, sb-youtube-status/1). */

export const TRANSCRIPT_SCHEMA = "sb-youtube-transcript/1";
export const STATUS_SCHEMA = "sb-youtube-status/1";

export type PlatformId = "youtube" | "rumble" | string;

export type VideoStatus = "pending" | "done" | "no-captions" | "restricted" | "error" | "retry";
export type Origin = "subscribed" | "one-off" | "playlist";
export type CaptionsKind = "manual" | "auto" | "";

export type TranscriptSegment = {
  idx: number;
  anchor: string;
  start_ms: number;
  end_ms: number;
  t: number;
  url: string;
  text: string;
};

export type TranscriptItem = {
  schema?: string;
  item_id: string;
  platform: PlatformId;
  video_id: string;
  ulid?: string;
  title: string;
  channel: string;
  channel_id: string;
  published?: string;
  duration?: string;
  duration_s?: number;
  watch_url: string;
  status: VideoStatus;
  transcript_source?: string;
  language?: string;
  captions?: CaptionsKind;
  fetched?: string;
  origin: Origin;
  playlist?: string;
  playlist_id?: string | null;
  note_rel?: string;
  note_exists?: boolean;
  privacy?: string;
  tags?: string[];
  source?: string;
  segments: TranscriptSegment[];
};

export type ChannelSource = string;

export type ChannelRow = {
  channel_id: string;
  title: string;
  url?: string;
  platform: PlatformId;
  sources: ChannelSource[];
  paused?: boolean;
  removed?: boolean;
};

export type PlaylistRow = {
  playlist_id: string;
  title: string;
  channel_id?: string;
  follow: boolean;
  origin?: Origin;
  platform: PlatformId;
};

export type FetcherHealth = {
  last_ok?: string | null;
  last_error_class?: string | null;
  failures?: number;
  cooling_down?: boolean;
};

/** 1.2.16: Second Brain's newest run (a row of its runs table). Every field is a plain value; see status.ts. */
export type RunRecord = {
  id: number | null;
  kind: string;
  dry_run: boolean;
  started: string | null;
  finished: string | null;
  channels: number | null;
  found: number | null;
  queued: number | null;
  errors: number | null;
};

export type YoutubeStatus = {
  schema?: string;
  channels?: number;
  playlists?: number;
  notes_written?: number;
  queue_depth?: number;
  by_status?: Record<string, number>;
  by_transcript_source?: Record<string, number>;
  /** 1.2.16: a RunRecord (Second Brain 1.3+ sends an object; an older string timestamp is converted by normalizeRun). */
  last_run?: RunRecord | null;
  in_progress?: boolean;
  backoff?: string | null;
  whisper?: boolean;
  oauth_connected?: boolean;
  paused?: boolean;
  fetchers?: Record<string, FetcherHealth>;
  instances?: Record<string, FetcherHealth>;
  sources?: Record<string, FetcherHealth>;
};

export type SettingGroup = "aut" | "cfg";

export type SettingRow = {
  key: string;
  group: SettingGroup;
  type: string;
  value: string | number | boolean | string[] | null;
  default: string | number | boolean | string[] | null;
  per_channel: boolean;
  help?: string;
};

export type SavedSearch = {
  id: string;
  name: string;
  filters: TranscriptFilters;
};

export type TranscriptFilters = {
  channel?: string;
  dateFrom?: string;
  dateTo?: string;
  durationMinS?: number;
  durationMaxS?: number;
  source?: string;
  language?: string;
  tags?: string[];
  origin?: Origin | "";
  platform?: string;
  query?: string;
  sort?: "relevance" | "date";
};

export type SearchHit = {
  item_id: string;
  video_id: string;
  title: string;
  channel: string;
  published?: string;
  anchor?: string;
  snippet?: string;
  watch_url: string;
  platform: PlatformId;
  score: number;
};
