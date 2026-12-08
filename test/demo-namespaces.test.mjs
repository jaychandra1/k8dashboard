// The demo cluster (the test fixture behind the UI checks) can create and
// delete a namespace the way the Namespaces page does it: a Namespace
// manifest through /api/apply, and DELETE /api/resource/-/namespace/<name>.
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer } from './helpers/server.mjs';

describe('demo cluster: namespaces', () => {
  let srv;
  const call = async (p, init = {}) => {
    const r = await srv.authed(p, { ...init, headers: { 'Content-Type': 'application/json' }, body: init.body ? JSON.stringify(init.body) : undefined });
    return { status: r.status, body: await r.json() };
  };
  const names = async () => (await call('/api/namespaces')).body.namespaces;

  before(async () => {
    srv = await startServer();
    const r = await call('/api/config/context', { method: 'POST', body: { contextName: 'demo-cluster' } });
    assert.equal(r.body.currentContext, 'demo-cluster');
  });
  after(async () => { await srv?.stop(); });

  test('a Namespace manifest creates it: listed, with its own (empty) lists', async () => {
    assert.equal((await names()).includes('team-demo'), false);
    const made = await call('/api/apply', { method: 'POST', body: { yaml: 'apiVersion: v1\nkind: Namespace\nmetadata:\n  name: team-demo\n' } });
    assert.deepEqual([made.status, made.body.success, made.body.message], [200, true, 'namespace/team-demo created']);
    assert.ok((await names()).includes('team-demo'));
    const listed = await call('/api/namespaces');
    assert.equal(listed.body.details.find((d) => d.name === 'team-demo').status, 'Active');
    const inside = await call('/api/resources/team-demo');
    assert.equal(inside.status, 200);
    assert.deepEqual(inside.body.pods, []);
    // Applying it again changes nothing.
    const again = await call('/api/apply', { method: 'POST', body: { yaml: 'apiVersion: v1\nkind: Namespace\nmetadata:\n  name: team-demo\n' } });
    assert.equal(again.body.message, 'namespace/team-demo unchanged');
    assert.equal((await names()).filter((n) => n === 'team-demo').length, 1);
  });

  test('deleting it takes it off the list; the other namespaces stay', async () => {
    const before = await names();
    const gone = await call('/api/resource/-/namespace/team-demo', { method: 'DELETE' });
    assert.deepEqual([gone.status, gone.body.success], [200, true]);
    const left = await names();
    assert.equal(left.includes('team-demo'), false);
    assert.deepEqual(left, before.filter((n) => n !== 'team-demo'));
    assert.ok(left.includes('shop') && left.includes('kube-system'));
  });
});
