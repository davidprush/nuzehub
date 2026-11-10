# data/

Runtime state written by the NuzeHub server. Everything in this folder except this README and
`instance.example.json` is ignored by git.

- `instance.json` is created automatically the first time the server runs. It holds the **remote host
  key**, remote seats, the synced desk and brain, and any **API keys** you saved in Settings (market data
  sources and cloud AI providers). Treat it like a password file: do not commit, share or upload it.
- `blobs/` holds files attached to Brain notes (created on demand).

`instance.example.json` shows the shape with empty values. You do not need to copy it; delete
`instance.json` to start over with a fresh host key (you will lose the synced desk and saved keys).
