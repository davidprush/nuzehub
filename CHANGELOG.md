# Changelog

## 1.1.0 (Ops Centre S7: NuzeHub Server onboarding, zero visual change)

- New standalone `nuzehub` command (`bin/nuzehub`, pure Node, no dependencies): `nuzehub --version` and
  `nuzehub health [--json]` (`ops-health/1`, counts and states only, under 4 KB, typically under 1 s). Host id
  from `NUZEHUB_OPS_HOST` or `~/.config/nuzehub/ops.env`; unset or invalid exits 2 with no output.
- `ops-app.toml` (`ops-app/2`, version 1.1.0, kind `service`) and `ops-role.toml` (`ops-role/1`, the
  `nuzehub-server` role with launchd argv lists for `net.secondbrain.nuzehub`).
- Works standalone with Ops Centre's `ops-agent` absent, present or removed; no runtime dependency on `ops-core`
  or `ops-agent`.
- README: Ops Centre section and Wikipedia Library (Hugging Face download, local `sb-wiki-build`, CC BY-SA 4.0,
  never upload the dataset). `.gitignore` guards `*.sqlite*`, `*.jsonl.gz`, `wikipedia-markdown/`.
- Paste blocks for AirHub, AlphaPro and AirClient (`paste-blocks/`) with `test-blocks.zsh`.
- **Zero visual change:** no UI, CSS, layout, globe, theme, font or public asset file changed; the built output is
  byte-identical to 1.0.0 apart from Nitro's build timestamp, and masked headless screenshots are pixel-identical.

## 1.0.0

- The NuzeHub desk as of the live AirHub patch series through the Wikipedia Library panel (see CHANGES.md).
