# M3b Wave 0: review findings and what no reviewer has seen

Kept by the lead. A finding leaves this file only as "fixed in <commit>" or "recorded, owner <who>".

## Findings
_None yet: the first reviews start when the two database branches are green._

## Unproven until later (not findings)
| What | Why | Owner, when |
| --- | --- | --- |
| Lock orders of extra time (member, SLA job, start now), lobby withdrawal against start, withdrawal against mirror | the race harness is in `scripts/**` (W0-6) | lead, Wave 0 if chat A agrees, else after BUILD 4 |
| DC-M3b-4, the axe baseline of today's screens | needs `e2e/**` | lead, after BUILD 4 |
| DC-M3b-1 against the local edge (it passed against a plain server) | needs `e2e/**` | lead, after BUILD 4 |
| Every Hindi text: catalog, notice v2, message templates | drafts until a native reviewer and counsel approve them (F-M3b-6) | founder, before M8 |
| The tier bounds of `DEVICE_TIER_POLICY_V1` | provisional until a real low-end phone is measured (DC-M3b-3) | BUILD 5; nothing reads the level before M4 |

## For counsel, with the notice v2 (F-M3b-6)
- The notice does not say that an AI model may help score written or spoken answers. Nothing does today; M5 needs that line and a new template version before it ships.
- It does not say where data is stored. Durable Object storage is not pinned to India (build-notes Q43), so "stored in India" would be untrue.
