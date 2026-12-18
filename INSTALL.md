# NuzeHub

A private daily desk: news, geopolitics, tasks, calendar, markets, and writing ideas. Briefs, drafts, and explanations go to a model you run on the Mac. Grok, ChatGPT and Claude can be added as optional fallbacks; they are off until you turn one on and save its key. Preferences stay in this browser.

## What you need

- Apple Silicon or Intel Mac
- [Node.js 22](https://nodejs.org/) or newer (`node -v`)
- A local model server: [Ollama](https://ollama.com/) or [LM Studio](https://lmstudio.ai/)
- Network access for the news feeds and public quotes. Those requests do not include your notes, tasks, or prompts.

## Install

Clone the repository into any folder (nothing assumes `~/Sites` or a particular user name), then in Terminal:

```sh
git clone https://github.com/davidprush/nuzehub.git nuzehub
cd nuzehub
npm ci
npm run build
npm run serve
```

Open [http://127.0.0.1:8080](http://127.0.0.1:8080).

Leave that Terminal window open while you use the desk. It prints the remote API key and the local network address that includes the key. Stop it with Control-C.

`npm ci` installs the exact versions in `package-lock.json` and can take a few minutes the first time. You do not need a database, an account, Second Brain, a notes folder, Python or `yt-dlp`; those are optional integrations described in README.md.

`npm run serve` serves the built bundle (the always-on desk, and the one NuzeHub.app needs for a smooth globe). For development with hot reload use `npm run dev` instead. Run `npm run build` again after every update.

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

## Optional: start the desk when you log in (macOS)

NuzeHub installs and owns its LaunchAgent, `com.nuzehub.server`. It runs `npm run serve` in the folder you cloned, with only `HOME` and `PATH` set, and logs to `~/Library/Logs/nuzehub.log`. Build first, then:

```sh
node bin/nuzehub.mjs service install --dry-run   # shows the plist; changes nothing
node bin/nuzehub.mjs service install
node bin/nuzehub.mjs service status
```

`service restart` restarts it after an update, and `service uninstall` unloads it and moves the plist aside (never deleted) under `~/.local/share/nuzehub/service-backup/`. On a Mac that still runs the older `net.secondbrain.nuzehub` LaunchAgent, `service install` migrates it (same settings, new label) and `service rollback` puts it back; see README.md.

## Update

In the cloned folder:

```sh
git pull
npm ci
npm run build
node bin/nuzehub.mjs service restart   # or stop and start npm run serve
```

Your desk data stays in `data/instance.json` (ignored by git) and in the browser; export a profile from Settings if you want a backup file.
