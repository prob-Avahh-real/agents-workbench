# TEAM.md — agents-workbench collaboration contract

This file is the collaboration contract: who writes which files, how tasks move, and when work is done.

## 1. Roles

Runtime roles live in `roles/*.json` and must match `schema/role.schema.json`.

| Role | id | relation | reports |
|------|----|----------|---------|
| Team Lead | `lead` | lead | user |
| Builder | `forge` | managed | lead |
| Verifier | `audit` | managed | lead |

Flow-local roles used by `flows/demo.flow.json` (`analyst`, `architect`, `builder`, `writer`, `verifier`, `operator`, `auditor`) are also catalogued under `roles/`.

Write scopes are advisory isolation, not locks. Ask the lead before writing outside your scope.

## 2. Task lifecycle

```
queued ──▶ running ──▶ review ──▶ done
              │           │
              └──▶ failed ◀┘
                     │
                     └──▶ queued   (retry)
review ──▶ running                 (rework)
```

Legal statuses: `queued`, `running`, `review`, `done`, `failed`.

- A task starts `queued`.
- Dependencies (`needs`) must be `done` before `queued -> running`.
- `done` is terminal. `failed` may return to `queued` for retry.
- Every transition is appended to the run event log and can be reconstructed with `replay`.

## 3. Handoff format

```
task:        <task id>
status:      done | failed
artifacts:   <path + one-line note>
evidence:    <command + exit code>
open_risks:  <uncovered edges, or none>
```

## 4. CLI contract

| Command | Purpose |
|---------|---------|
| `node bin/workbench.mjs validate --flow <path>` | Validate a Flow against Task / Role / Flow schema |
| `node bin/workbench.mjs run --flow <path>` | Execute a flow and write `runs/<id>/events.jsonl` |
| `node bin/workbench.mjs board [--run <dir>]` | Show replayed task state |
| `node bin/workbench.mjs transition <id> --to <status>` | Apply one legal lifecycle edge |
| `node bin/workbench.mjs events [--run <dir>]` | Print the append-only event log |
| `node bin/workbench.mjs replay [--run <dir>]` | Rebuild state from the event log |

Default model provider is `mock`: deterministic, offline, no API key.
