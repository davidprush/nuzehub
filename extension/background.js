const DEFAULT_ORIGIN = "http://127.0.0.1:8080";

chrome.runtime.onInstalled.addListener(() => {
  chrome.contextMenus.create({
    id: "nuzehub-capture",
    title: "Save to NuzeHub",
    contexts: ["page", "selection", "link"],
  });
});

chrome.contextMenus.onClicked.addListener(async (info, tab) => {
  const stored = await chrome.storage.local.get("origin");
  const origin = stored.origin || DEFAULT_ORIGIN;
  const text = info.selectionText || info.linkUrl || tab?.url || "";
  const url = `${origin.replace(/\/$/, "")}/#capture=${encodeURIComponent(text)}`;
  await chrome.tabs.create({ url });
});
