# agents-workbench

Local Agent Workbench Runtime: one CLI, strict Task / Role / Flow JSON Schema, an explicit task lifecycle, and a replayable event log.

## Lifecycle

`queued` → `running` → `review` → `done` | `failed`

`failed` can retry to `queued`. `review` can return to `running` for rework.

## CLI

```bash
node bin/workbench.mjs validate --flow flows/demo.flow.json
node bin/workbench.mjs run --flow flows/demo.flow.json
node bin/workbench.mjs board
node bin/workbench.mjs events
node bin/workbench.mjs replay
```

Schemas live in `schema/`. Roles live in `roles/`. Flow definitions live in `flows/`. Each run writes `runs/<id>/events.jsonl` and a replayed `state.json`.

## Test

```bash
npm test
```

Requires Node 20+. No third-party packages.
