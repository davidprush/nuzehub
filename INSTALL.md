# NuzeHub

A private daily desk: news, geopolitics, tasks, calendar, markets, and writing ideas. Briefs, drafts, and explanations go to a model you run on the Mac. Grok, ChatGPT and Claude can be added as optional fallbacks; they are off until you turn one on and save its key. Preferences stay in this browser.

## What you need

- Apple Silicon or Intel Mac
- [Node.js 22](https://nodejs.org/) or newer (`node -v`)
- A local model server: [Ollama](https://ollama.com/) or [LM Studio](https://lmstudio.ai/)
- Network access for the news feeds and public quotes. Those requests do not include your notes, tasks, or prompts.

## Install

Unzip this archive, then in Terminal:

```sh
cd nuzehub
npm install
npm run dev
```

Open [http://127.0.0.1:8080](http://127.0.0.1:8080).

Leave that Terminal window open while you use the desk. It prints the remote API key and the local network address that includes the key. Stop it with Control-C.

`npm install` can take a few minutes the first time. You do not need a database or an account.

For the always-on desk (and for NuzeHub.app, where the globe is only smooth on the built bundle), build once and serve the build instead of the dev server:

```sh
npm run build
npm run serve          # the built app on port 8080, same hosts as npm run dev
```

On AirHub the 1.2.16 paste block switches the NuzeHub LaunchAgent to `npm run serve` for you. Run `npm run build` again after every update.

## Local model

### Ollama

```sh
brew install ollama
ollama pull qwen2.5:14b
```

Start Ollama so the desk is allowed to call it. In the same Terminal session you use to serve Ollama:

```sh
export OLLAMA_ORIGINS="http://127.0.0.1:8080,http://localhost:8080"
ollama serve
```

If Ollama is already running as an app, quit it first, or set `OLLAMA_ORIGINS` for the launch agent and restart the app. The value must include the exact origin in the address bar.

In NuzeHub, open Settings, choose the Ollama preset, and press **Check model**. The model name must match what you pulled (`qwen2.5:14b`, or another local name). If that model is not installed, NuzeHub uses the smallest model the server lists.

### LM Studio

1. Load a model.
2. Open the Developer / local server tab.
3. Start the server.
4. In NuzeHub Settings, choose the LM Studio preset, or paste the base URL. It should end in `/v1`, usually `http://127.0.0.1:1234/v1`.
5. Set the model name to the one LM Studio is serving, then press **Check model**.

The local endpoint field only accepts a model server on your own machine. If you paste a cloud API address there, the check fails on purpose.

### Optional: cloud models (Grok, ChatGPT, Claude)

Cloud models are off by default and are never used unless you opt in. NuzeHub always prefers a local engine: Ollama first, then LM Studio, then the cloud providers you enabled, in your order (default Grok → ChatGPT → Claude). If one fails, times out, is rate limited or rejects its key, the next one answers and that provider sits out for a while.

1. Create an API key: Grok at [console.x.ai](https://console.x.ai), ChatGPT at [platform.openai.com/api-keys](https://platform.openai.com/api-keys), Claude at [console.anthropic.com](https://console.anthropic.com/settings/keys) (now served from platform.claude.com).
2. On the Mac that hosts NuzeHub, open Settings → AI model → Cloud providers, paste the key, press **Save key**, tick the provider and press **Test**.
3. Pick the model per provider (defaults: `grok-4.7`, `gpt-6.1-sol`, `claude-sonnet-5-5`), or press **List models** to load what your key can use.

Keys are stored only in `data/instance.json` on the host, can only be changed from the host, and are sent only to their own provider from the server. The browser only learns that a key is saved.

**Privacy:** when a cloud model answers, your chat messages and the headlines, snippets and desk context used for that request (for example the brief) are sent to that provider and handled under its terms. Embeddings for Brain search stay local-only.

## Using the desk

- **Brief** ranks your feeds on this machine and can ask the model (local first) for a short brief.
- **News, Day, Markets, Ideas** work without the model. The model is used only when you press a writing or explain button.
- Search covers news, tasks, events, ideas, and symbols. Press `/` to focus it.
- Settings stores topics, sources, appearance, and the model address in this browser only. Export a profile if you want a backup file.

## If the model check fails

- The page is `http://127.0.0.1:8080` and the model is on that same Mac.
- Ollama is running and `OLLAMA_ORIGINS` includes `http://127.0.0.1:8080`.
- The model name matches a model you have downloaded.
- A page served over **https** cannot call `http://127.0.0.1`. Open NuzeHub over http on the Mac, or put an https tunnel in front of both the desk and the model and set `OLLAMA_ORIGINS` to that https origin.

## Optional: start the desk when you log in

Save this as `~/Library/LaunchAgents/nuzehub.plist` and change `YOUR_USER` and the path to the unzipped folder.

```xml
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>nuzehub</string>
  <key>WorkingDirectory</key>
  <string>/Users/YOUR_USER/nuzehub</string>
  <key>ProgramArguments</key>
  <array>
    <string>/usr/local/bin/npm</string>
    <string>run</string>
    <string>dev</string>
  </array>
  <key>RunAtLoad</key>
  <true/>
  <key>KeepAlive</key>
  <true/>
</dict>
</plist>
```

Use the real path to `npm` (`which npm`). Then:

```sh
launchctl bootstrap gui/$(id -u) ~/Library/LaunchAgents/nuzehub.plist
```

Unload it with `launchctl bootout gui/$(id -u) ~/Library/LaunchAgents/nuzehub.plist`.

## Update

Replace the folder with a newer unzip, keep nothing but your exported profile if you want a clean copy, then run `npm install` again. Your desk data lives in the browser, not in this folder, unless you exported it.
