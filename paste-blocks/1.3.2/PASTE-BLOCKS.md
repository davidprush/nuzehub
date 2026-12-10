# NuzeHub web 1.3.2 paste blocks (AirHub)

1.3.2 is the accepted 1.3.0 plus a maximise button on the centred page panels, and nothing else.
The install block fetches `apply-nuzehub-1.3.2.zsh` from BotMachine, checks its pinned sha256 and runs it with `/bin/zsh -f`.
The script shows a read-only pre-check and a plan, waits for `APPROVE NUZEHUB 1.3.2`, then installs. It never reads or writes `.env.local`.
The rollback block fetches `rollback-nuzehub-1.3.2.zsh`, waits for `APPROVE NUZEHUB 1.3.2 UNDO` and reinstalls the released 1.3.0
(its apply script is pinned to cedeaaae969ceac91b1f4bac8f4ff87807ac305b7311a7547928a50aee187917); `.env.local` is not touched.

- Install: `AirHub.zsh`
- Rollback: `AirHub-rollback.zsh`
