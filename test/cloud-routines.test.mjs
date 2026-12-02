// Tests for cloud-routines.mjs, a desk's Claude cloud routines in the Schedules tab (#1290). Run with: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { accountOf, tokenOf, routineRow, fetchRoutines, routineLister, ROUTINES_URL, ROUTINES_BETA } from '../cloud-routines.mjs';

const NOW = 1_800_000_000_000;
const claudeJson = (account, org = 'org-1') => JSON.stringify({ oauthAccount: { accountUuid: account, organizationUuid: org, emailAddress: `${account}@example.com` } });
const signIn = (token, expiresAt = NOW + 3600_000) => JSON.stringify({ claudeAiOauth: { accessToken: token, expiresAt } });

test('accountOf reads the account and org, and nothing from a desk never signed in', () => {
  assert.deepEqual(accountOf(claudeJson('acc-1')), { account: 'acc-1', org: 'org-1', email: 'acc-1@example.com' });
  assert.equal(accountOf('{}'), null);
  assert.equal(accountOf('not json'), null);
  assert.equal(accountOf(undefined), null);
});

test('tokenOf gives the token only while it has more than a minute left', () => {
  assert.equal(tokenOf(signIn('tok'), NOW), 'tok');
  assert.equal(tokenOf(signIn('tok', NOW + 30_000), NOW), null, 'about to lapse');
  assert.equal(tokenOf(signIn('', 0), NOW), null, 'signed out: an empty token');
  assert.equal(tokenOf(null, NOW), null);
});

test('routineRow: a paused routine has no next run, and links to claude.ai', () => {
  const raw = { id: 'trig_1', name: 'Daily Inbox Cleanup', cron_expression: '0 14 * * *', enabled: false, ended_reason: '',
    next_run_at: '2026-11-30T14:08:12Z', last_fired_at: '2026-11-29T14:09:16Z',
    last_run: { fired_at: '2026-11-29T14:09:16Z', status: 'ROUTINE_RUN_STATUS_SUCCEEDED' }, derived_state: { model: 'claude-sonnet-4-6', prompt: 'x'.repeat(700) } };
  const r = routineRow(raw);
  assert.equal(r.enabled, false);
  assert.equal(r.ended, false);
  assert.equal(r.nextRunAt, null);
  assert.equal(r.lastStatus, 'succeeded');
  assert.equal(r.url, 'https://claude.ai/code/routines/trig_1');
  assert.ok(r.prompt.length <= 601 && r.prompt.endsWith('…'));
  assert.equal(routineRow({ ...raw, enabled: true }).nextRunAt, '2026-11-30T14:08:12Z');
  assert.equal(routineRow({ ...raw, ended_reason: 'RAN_ONCE' }).ended, true);
  assert.equal(routineRow({ id: 'x', last_run: { status: 'ROUTINE_RUN_STATUS_UNSPECIFIED' } }).lastStatus, '');
});

test('fetchRoutines sends the sign-in, org and beta header the CLI uses', async () => {
  let seen;
  const fetchFn = async (url, opts) => { seen = { url, ...opts }; return { ok: true, json: async () => ({ data: [{ id: 'a' }], has_more: false }) }; };
  assert.deepEqual(await fetchRoutines('tok', 'org-1', { fetchFn }), [{ id: 'a' }]);
  assert.equal(seen.url, ROUTINES_URL);
  assert.equal(seen.headers.Authorization, 'Bearer tok');
  assert.equal(seen.headers['anthropic-beta'], ROUTINES_BETA);
  assert.equal(seen.headers['x-organization-uuid'], 'org-1');
  await assert.rejects(fetchRoutines('tok', 'org-1', { fetchFn: async () => ({ ok: false, status: 401 }) }), (e) => e.status === 401);
});

function setup({ desks, fetchList }) {
  let now = NOW;
  const logs = [], calls = [];
  const lister = routineLister({
    desks: () => desks, now: () => now, log: (m) => logs.push(m),
    account: (d) => accountOf(d.claudeJson), token: (d) => tokenOf(d.signIn, now),
    fetchList: async (token, org) => { calls.push(token); return fetchList(token, org); },
  });
  return { lister, logs, calls, later: (ms) => { now += ms; } };
}

test('one fetch per account, cached a few minutes, shared by desks on that account', async () => {
  const a = { claudeJson: claudeJson('acc-1'), signIn: signIn('tok-a') }, b = { claudeJson: claudeJson('acc-1'), signIn: signIn('tok-b') };
  const t = setup({ desks: [a, b], fetchList: async () => [{ id: 'r1', name: 'One', enabled: true }] });
  assert.equal((await t.lister.list(a))[0].title, 'One');
  assert.equal((await t.lister.list(b))[0].id, 'r1');
  assert.deepEqual(t.calls, ['tok-a']);
  t.later(6 * 60_000);
  await t.lister.list(b);
  assert.deepEqual(t.calls, ['tok-a', 'tok-b'], 'fetched again after the cache time, with the asking desk\'s own token first');
});

test('a desk whose sign-in lapsed borrows the token of a desk signed in to the same account', async () => {
  const out = { claudeJson: claudeJson('acc-1'), signIn: signIn('', 0) }, other = { claudeJson: claudeJson('acc-2'), signIn: signIn('tok-x') };
  const same = { claudeJson: claudeJson('acc-1'), signIn: signIn('tok-same') };
  const t = setup({ desks: [out, other, same], fetchList: async () => [{ id: 'r1' }] });
  assert.equal((await t.lister.list(out)).length, 1);
  assert.deepEqual(t.calls, ['tok-same']);
});

test('no account, no token or a refused call: no routines, logged once', async () => {
  const none = { claudeJson: '{}', signIn: signIn('tok') }, lapsed = { claudeJson: claudeJson('acc-9'), signIn: signIn('', 0) };
  const bad = { claudeJson: claudeJson('acc-3'), signIn: signIn('tok') };
  const t = setup({ desks: [none, lapsed, bad], fetchList: async () => { throw new Error('routines list answered 403'); } });
  assert.deepEqual(await t.lister.list(none), []);
  assert.deepEqual(await t.lister.list(lapsed), []);
  assert.deepEqual(await t.lister.list(bad), []);
  t.later(6 * 60_000);
  assert.deepEqual(await t.lister.list(bad), []);
  assert.deepEqual(t.calls, ['tok', 'tok']);
  assert.equal(t.logs.length, 1);
  assert.match(t.logs[0], /acc-3@example\.com: routines list answered 403/);
});

test('a failed refresh keeps the last list it had', async () => {
  const d = { claudeJson: claudeJson('acc-1'), signIn: signIn('tok') };
  let fail = false;
  const t = setup({ desks: [d], fetchList: async () => { if (fail) throw new Error('boom'); return [{ id: 'r1' }]; } });
  assert.equal((await t.lister.list(d)).length, 1);
  fail = true; t.later(6 * 60_000);
  assert.equal((await t.lister.list(d)).length, 1);
});
