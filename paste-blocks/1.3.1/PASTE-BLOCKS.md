# NuzeHub web 1.3.1 paste blocks (AirHub)

1.3.1 is the accepted 1.3.0 plus a maximise button on the centred page panels and AlphaPro and AirClient as trusted devices.
The install block fetches `apply-nuzehub-1.3.1.zsh` from BotMachine, checks its pinned sha256 and runs it with `/bin/zsh -f`.
The script shows a read-only pre-check and a plan, waits for `APPROVE NUZEHUB 1.3.1`, then installs. The rollback block
fetches `rollback-nuzehub-1.3.1.zsh`, waits for `APPROVE NUZEHUB 1.3.1 UNDO`, puts `.env.local` back and reinstalls the
released 1.3.0 (its apply script is pinned to cedeaaae969ceac91b1f4bac8f4ff87807ac305b7311a7547928a50aee187917).

- Install: `AirHub.zsh`
- Rollback: `AirHub-rollback.zsh`
