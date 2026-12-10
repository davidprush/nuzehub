# NuzeHub web 1.3.4 paste blocks (AirHub)

1.3.4 is the accepted 1.3.3 plus YouTube actions on the Transcripts (YTT) page from trusted devices, and nothing else.
The install block fetches `apply-nuzehub-1.3.4.zsh` from BotMachine, checks its pinned sha256 and runs it with `/bin/zsh -f`.
The script shows a read-only pre-check and a plan, waits for `APPROVE NUZEHUB 1.3.4`, installs, and leaves `.env.local` byte for byte as it is (it says so).
The rollback block fetches `rollback-nuzehub-1.3.4.zsh`, waits for `APPROVE NUZEHUB 1.3.4 UNDO` and reinstalls the released 1.3.3 (zip pinned to the
released sha256); `.env.local` is not touched.

- Install: `AirHub.zsh`
- Rollback: `AirHub-rollback.zsh`
