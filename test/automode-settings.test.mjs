// The Auto mode rules Docket passes each Claude session (#1262): "$defaults" first unless the user dropped the built-in
// rules on purpose, merged after a gateway's own settings layer, and the user's settings.json read as Claude Code reads it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DOCKET_AUTO_MODE, docketAutoMode, withAutoMode, userAutoMode, cleanTrustedFolders, cleanAllowRules, deskAutoMode, trustedLine } from '../automode-settings.mjs';

test('with no user lists, each Docket list starts with $defaults', () => {
  for (const user of [undefined, null, {}, { allow: [] }]) {
    const a = docketAutoMode(user);
    assert.deepEqual(a.allow, ['$defaults', ...DOCKET_AUTO_MODE.allow]);
    assert.deepEqual(a.environment, ['$defaults', ...DOCKET_AUTO_MODE.environment]);
  }
});

test('a user list that has $defaults still gets $defaults (a second one is harmless)', () => {
  const a = docketAutoMode({ allow: ['$defaults', 'my own rule'] });
  assert.equal(a.allow[0], '$defaults');
  assert.equal(a.environment[0], '$defaults');
});

test('a non-empty user list without $defaults keeps the built-ins dropped, for that key only', () => {
  const a = docketAutoMode({ allow: ['only my rule'], environment: [] });
  assert.deepEqual(a.allow, DOCKET_AUTO_MODE.allow);
  assert.equal(a.environment[0], '$defaults');
});

test('Docket names only its own tools and safe cleanup, never --force', () => {
  const all = [...DOCKET_AUTO_MODE.allow, ...DOCKET_AUTO_MODE.environment].join(' ');
  assert.match(all, /mcp__portal__/);
  assert.match(all, /git worktree remove \(no --force\)/);
  assert.match(all, /git branch -d/);
});

test('a gateway settings layer keeps its own keys and gets autoMode added', () => {
  const gw = { apiKeyHelper: 'lite token', env: { X: '1' } };
  const s = withAutoMode(gw, docketAutoMode({}));
  assert.equal(s.apiKeyHelper, 'lite token');
  assert.deepEqual(s.env, { X: '1' });
  assert.deepEqual(s.autoMode.allow, ['$defaults', ...DOCKET_AUTO_MODE.allow]);
  assert.equal(gw.autoMode, undefined); // not changed in place
});

test('autoMode lists already in the layer come first, with one $defaults', () => {
  const s = withAutoMode({ autoMode: { allow: ['$defaults', 'gateway rule'], soft_deny: ['x'] } }, docketAutoMode({}));
  assert.deepEqual(s.autoMode.allow, ['$defaults', 'gateway rule', ...DOCKET_AUTO_MODE.allow]);
  assert.deepEqual(s.autoMode.soft_deny, ['x']);
});

test('no gateway: the layer is just autoMode', () => {
  assert.deepEqual(Object.keys(withAutoMode(undefined, docketAutoMode({}))), ['autoMode']);
});

test("userAutoMode reads the home's settings.json, and counts it empty when the user layer is off", () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'automode-'));
  try {
    assert.deepEqual(userAutoMode(home), {});
    fs.writeFileSync(path.join(home, 'settings.json'), '{ not json');
    assert.deepEqual(userAutoMode(home), {});
    fs.writeFileSync(path.join(home, 'settings.json'), JSON.stringify({ autoMode: { allow: ['mine'] } }));
    assert.deepEqual(userAutoMode(home), { allow: ['mine'] });
    assert.deepEqual(userAutoMode(home, ['user', 'project']), { allow: ['mine'] });
    assert.deepEqual(userAutoMode(home, ['project', 'local']), {});
  } finally { fs.rmSync(home, { recursive: true, force: true }); }
});

// ---------- a desk's trusted folders and allow rules (#1295 #1296) ----------
test('trusted folders: full paths only, trailing slash dropped, each once case aside', () => {
  assert.deepEqual(cleanTrustedFolders(['V:/LOCAL-DEV/', ' v:/local-dev ', 'relative/path', '', null, '/home/me/notes//', 'C:/']), ['V:/LOCAL-DEV', '/home/me/notes', 'C:/']);
  assert.equal(cleanTrustedFolders([]), undefined);
  assert.equal(cleanTrustedFolders('V:/x'), undefined);
});

test('allow rules: trimmed to one line, each once, $defaults is not a rule', () => {
  assert.deepEqual(cleanAllowRules(['  running npm and git\n in my repos is fine ', 'running npm and git in my repos is fine', '$defaults', '']), ['running npm and git in my repos is fine']);
  assert.equal(cleanAllowRules(undefined), undefined);
  assert.equal(cleanAllowRules(['x'.repeat(900)])[0].length, 500);
});

test("a desk's folders become environment lines and its rules go on the allow list, after $defaults and Docket's", () => {
  const desk = { trustedFolders: ['V:/LOCAL-DEV'], autoModeAllow: ['running npm and git in my repos is fine'] };
  assert.deepEqual(deskAutoMode(desk), { allow: ['running npm and git in my repos is fine'], environment: [trustedLine('V:/LOCAL-DEV')] });
  assert.match(trustedLine('V:/LOCAL-DEV'), /^V:\/LOCAL-DEV is the user's own work area/);
  const a = docketAutoMode({}, desk);
  assert.deepEqual(a.allow, ['$defaults', ...DOCKET_AUTO_MODE.allow, 'running npm and git in my repos is fine']);
  assert.deepEqual(a.environment, ['$defaults', ...DOCKET_AUTO_MODE.environment, trustedLine('V:/LOCAL-DEV')]);
});

test('removing a rule or folder drops it; a desk with neither gets the same layer as before', () => {
  assert.deepEqual(docketAutoMode({}, { autoModeAllow: [], trustedFolders: [] }), docketAutoMode({}));
  assert.deepEqual(docketAutoMode({}, {}), { allow: ['$defaults', ...DOCKET_AUTO_MODE.allow], environment: ['$defaults', ...DOCKET_AUTO_MODE.environment] });
});

test("a desk's rules are kept when the user dropped the built-ins, still without $defaults", () => {
  const a = docketAutoMode({ allow: ['only mine'] }, { autoModeAllow: ['npm is fine'] });
  assert.deepEqual(a.allow, [...DOCKET_AUTO_MODE.allow, 'npm is fine']);
});
