import { createServerFn, createServerOnlyFn } from "@tanstack/react-start";

const host = createServerOnlyFn(async () => {
  return import("@/lib/host/instance.server");
});

/** The notes-folder notice (which folders macOS refused to list, and the node program to allow), or null. Cheap: reads the last scan, not the disk. */
export const readVaultNotice = createServerFn({ method: "POST" }).handler(async () => {
  return (await host()).vaultNotice();
});
