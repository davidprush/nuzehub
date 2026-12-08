/**
 * 1.2.7 items 1-2: layout of a YTT settings row (CFG and AUT panels). Before 1.2.7 the key and help shared a narrow
 * column beside a 12rem control, so long keys ran under the input, the checkbox overlapped the key, help wrapped to
 * three lines and a list value such as sources.order was cut with no sign of more. Now the key and control share the
 * first line, the help spans the full row, and list or long values get a full-width control.
 */
export interface SettingLike {
  key: string;
  type: string;
  value: unknown;
}

export function settingDisplayValue(row: SettingLike): string {
  return Array.isArray(row.value) ? row.value.join(",") : String(row.value ?? "");
}

/** Text that fits the compact control column (about 14 characters in the mono input). */
export const COMPACT_VALUE_CHARS = 14;

export function settingRowWide(row: SettingLike): boolean {
  if (row.type === "bool") return false;
  if (row.type === "list") return true;
  if (/\.(path|dir|file|url|query)$/.test(row.key)) return true;
  if (row.type.startsWith("choice:")) return row.type.slice(7).split("|").some((choice) => choice.length > COMPACT_VALUE_CHARS);
  return settingDisplayValue(row).length > COMPACT_VALUE_CHARS;
}

/** Split a dotted key into segments that may break after each dot ("rate.", "backoff_max_s"). */
export function settingKeySegments(key: string): string[] {
  const parts = key.split(".");
  return parts.map((part, index) => (index < parts.length - 1 ? `${part}.` : part));
}
