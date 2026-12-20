# agents-workbench

Local multi-agent orchestration runtime: Task / Role / Flow JSON Schema, explicit task lifecycle, replayable event log, and one CLI.

## Commands

```bash
node bin/workbench.mjs validate --flow flows/demo.flow.json
node bin/workbench.mjs run --flow flows/demo.flow.json
node bin/workbench.mjs board
node bin/workbench.mjs events
node bin/workbench.mjs replay
npm test
```

## Harness / Loop

- Guide = this file + `TEAM.md`
- Sensor = `npm test` + `node bin/workbench.mjs validate --flow flows/demo.flow.json`
- Runtime writes only under `runs/`. Task definitions live in `flows/`. Roles live in `roles/`.

## Done

```bash
npm test
node bin/workbench.mjs validate --flow flows/demo.flow.json
```

Done means schema validation, lifecycle tests, event-log replay, and CI are green.
