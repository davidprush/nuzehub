const originInput = document.querySelector("#origin");
const textInput = document.querySelector("#text");

chrome.storage.local.get("origin").then((stored) => {
  if (stored.origin) originInput.value = stored.origin;
});

chrome.tabs.query({ active: true, currentWindow: true }).then((tabs) => {
  const tab = tabs[0];
  if (tab?.url) textInput.value = `${tab.title || ""}\n${tab.url}`.trim();
});

document.querySelector("#save").addEventListener("click", async () => {
  const origin = originInput.value.trim() || "http://127.0.0.1:8080";
  await chrome.storage.local.set({ origin });
  const text = textInput.value.trim();
  const url = `${origin.replace(/\/$/, "")}/#capture=${encodeURIComponent(text)}`;
  await chrome.tabs.create({ url });
  window.close();
});
