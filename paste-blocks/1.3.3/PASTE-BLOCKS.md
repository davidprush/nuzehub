# NuzeHub web 1.3.3 paste blocks (AirHub)

1.3.3 is the accepted 1.3.2 plus trusted devices that work under `npm run serve`, and nothing else.
The install block fetches `apply-nuzehub-1.3.3.zsh` from BotMachine, checks its pinned sha256 and runs it with `/bin/zsh -f`.
The script shows a read-only pre-check and a plan, waits for `APPROVE NUZEHUB 1.3.3`, saves `.env.local`, installs, and APPENDS AlphaPro and AirClient
to the existing `NUZEHUB_TRUSTED_IPS` line (counts only are printed, never an address).
The rollback block fetches `rollback-nuzehub-1.3.3.zsh`, waits for `APPROVE NUZEHUB 1.3.3 UNDO`, reinstalls the released 1.3.2 (zip pinned to the
released sha256) and puts `.env.local` back byte for byte.

- Install: `AirHub.zsh`
- Rollback: `AirHub-rollback.zsh`
