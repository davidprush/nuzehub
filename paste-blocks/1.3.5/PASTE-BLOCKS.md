# NuzeHub web 1.3.5 paste blocks (AirHub)

1.3.5 is the accepted 1.3.4 plus YTT Stage 1 (the real Transcripts queue, Backoff and RUN NOW result; no visual change), and nothing else.
The install block fetches `apply-nuzehub-1.3.5.zsh` from BotMachine, checks its pinned sha256 and runs it with `/bin/zsh -f`.
The script shows a read-only pre-check and a plan, waits for `APPROVE NUZEHUB 1.3.5`, installs, and leaves `.env.local` byte for byte as it is (it says so).
The rollback block fetches `rollback-nuzehub-1.3.5.zsh`, waits for `APPROVE NUZEHUB 1.3.5 UNDO` and reinstalls the released 1.3.4 (zip pinned to the
released sha256); `.env.local` is not touched.

- Install: `AirHub.zsh`
- Rollback: `AirHub-rollback.zsh`
