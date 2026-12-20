import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { ROOT } from '../src/paths.mjs';
import { inspectFlow } from '../src/flow.mjs';
import { validateFlowDocument, validateRole, validateTask } from '../src/schema.mjs';

const demo = JSON.parse(readFileSync(join(ROOT, 'flows/demo.flow.json'), 'utf8'));
const lead = JSON.parse(readFileSync(join(ROOT, 'roles/lead.json'), 'utf8'));

describe('Task / Role / Flow JSON Schema', () => {
  it('accepts the catalog role and demo flow', () => {
    assert.deepEqual(validateRole(lead), []);
    assert.deepEqual(validateFlowDocument(demo), []);
    assert.deepEqual(inspectFlow(demo).errors, []);
  });

  it('rejects a task with an unknown status or extra field', () => {
    const badStatus = validateTask({
      id: 'T-1',
      title: 'Bad',
      role: 'builder',
      status: 'pending',
    });
    assert.ok(badStatus.some((item) => item.includes('status')));

    const extra = validateTask({
      id: 'T-1',
      title: 'Bad',
      role: 'builder',
      owner: 'lead',
    });
    assert.ok(extra.some((item) => item.includes('additional property')));
  });

  it('rejects a role missing id and a flow with a dependency cycle', () => {
    const roleErrors = validateRole({ name: 'No Id' });
    assert.ok(roleErrors.some((item) => item.includes('id')));

    const cyclic = {
      id: 'cycle',
      tasks: [
        { id: 'A', title: 'A', role: 'builder', needs: ['B'] },
        { id: 'B', title: 'B', role: 'builder', needs: ['A'] },
      ],
    };
    const { errors } = inspectFlow(cyclic);
    assert.ok(errors.some((item) => item.includes('cycle')));
  });
});
