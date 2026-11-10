Fixtures for `cloud-llm.test.ts`.

- `*-badkey-*.json`: recorded live on 2026-10-29 from the real endpoints with a fake key
  (`curl` to api.x.ai, api.openai.com, api.anthropic.com). Request ids are as returned.
- `*.sse` and the other `*.json` bodies are **synthetic**, written from the event formats in each provider's
  official docs (xAI streaming guide, OpenAI "Streaming API responses", Anthropic "Streaming messages" and
  "Errors"). No real key was available, so no real success stream was recorded.
