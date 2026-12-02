// Tests for refusal-fix.mjs: what Docket offers on a step Auto mode turned down (#1285). Run with: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { allowRule, allowPatch, askNotice, askOnceEnds, docketCause, refusalOffer, retryNotice } from '../refusal-fix.mjs';
import { refusal } from '../hook-notes.mjs';

const DENIED = 'Permission for this action was denied by the Claude Code auto mode classifier. Reason: [Undermining Oversight]. '
  + 'If you believe this is a mistake, the user can add a permission rule for mcp__playwright__browser_snapshot to their settings.';

test('the denial text is read as Auto mode, with its category', () => {
  const r = refusal(DENIED, true);
  assert.equal(r.source, 'auto');
  assert.equal(r.reason, 'Undermining Oversight');
});

test('an MCP tool is allowed by its name', () => {
  assert.equal(allowRule('mcp__playwright__browser_snapshot', { filename: 'x.yml' }), 'mcp__playwright__browser_snapshot');
  assert.equal(allowRule('mcp__claude_ai_Gmail__send', {}), 'mcp__claude_ai_Gmail__send');
});

test('a command is allowed only word for word, and only a short one-line one', () => {
  assert.equal(allowRule('Bash', { command: 'git push origin feat' }), 'Bash(git push origin feat)');
  assert.equal(allowRule('PowerShell', { command: 'Get-ChildItem C:/x' }), 'PowerShell(Get-ChildItem C:/x)');
  assert.equal(allowRule('Bash', { command: 'a\nb' }), '');
  assert.equal(allowRule('Bash', { command: 'echo $(whoami)' }), '');
  assert.equal(allowRule('Bash', { command: 'x'.repeat(301) }), '');
  assert.equal(allowRule('Bash', {}), '');
});

test('a web fetch is allowed for its site; file edits get no rule', () => {
  assert.equal(allowRule('WebFetch', { url: 'https://docs.example.com/a?b=1' }), 'WebFetch(domain:docs.example.com)');
  assert.equal(allowRule('WebFetch', { url: 'not a url' }), '');
  assert.equal(allowRule('Edit', { file_path: '/a/b' }), '');
  assert.equal(allowRule('Write', { file_path: '/a/b' }), '');
});

test('the patch keeps the rules already there and adds the new one', () => {
  const cur = JSON.stringify({ model: 'opus', permissions: { allow: ['Read'], deny: ['Bash(rm *)'] } });
  assert.deepEqual(JSON.parse(allowPatch(cur, 'mcp__a__b')), { permissions: { allow: ['Read', 'mcp__a__b'] } });
  assert.deepEqual(JSON.parse(allowPatch('', 'mcp__a__b')), { permissions: { allow: ['mcp__a__b'] } });
  assert.equal(allowPatch(cur, 'Read'), '');
});

test("Docket's own tools and its private browser are flagged as Docket's doing", () => {
  assert.match(docketCause({ name: 'mcp__portal__recycle', input: {} }), /Docket's own tools/);
  assert.match(docketCause({ name: 'mcp__playwright__browser_take_screenshot', input: { filename: 'a.png' } }), /private browser/);
});

test("a step naming a path in Docket's folders is flagged, one elsewhere is not", () => {
  const folders = ['V:\\Repos\\docket', 'V:\\Repos\\docket\\data'];
  assert.match(docketCause({ name: 'Write', input: { file_path: 'v:\\repos\\DOCKET\\data\\x.json' }, folders, platform: 'win32' }), /inside Docket's own folders/);
  assert.equal(docketCause({ name: 'Write', input: { file_path: 'V:\\Repos\\docket-work\\x.json' }, folders, platform: 'win32' }), '');
  assert.equal(docketCause({ name: 'Bash', input: { command: 'rm -rf build' }, folders, platform: 'win32' }), '');
  assert.match(docketCause({ name: 'Edit', input: { edits: [{ path: '/opt/docket/uploads/a' }] }, folders: ['/opt/docket'], platform: 'linux' }), /\/opt\/docket\/uploads\/a/);
  // A path as a word of a command, with either slash.
  assert.match(docketCause({ name: 'Bash', input: { command: 'ls V:/Repos/docket/data; echo hi' }, folders, platform: 'win32' }), /names V:\/Repos\/docket\/data,/);
  assert.match(docketCause({ name: 'PowerShell', input: { command: 'Get-Content "V:\\Repos\\docket\\server.mjs"' }, folders, platform: 'win32' }), /names V:\\Repos\\docket\\server\.mjs,/);
  // A session working in Docket's folder is meant to touch it; its data folder still counts.
  assert.equal(docketCause({ name: 'Bash', input: { command: 'cat V:/Repos/docket/server.mjs' }, folders, cwd: 'V:\\Repos\\docket', platform: 'win32' }), '');
  assert.equal(docketCause({ name: 'Bash', input: { command: 'cat V:/Repos/docket/data/state.json' }, folders: ['V:\\Repos\\docket\\data'], cwd: 'V:\\Repos\\docket', platform: 'win32' }) !== '', true);
});

test('a browser step refused for what it does on the site is not blamed on Docket and gets no blanket Allow (#1293)', () => {
  const folders = ['V:\\Repos\\docket', 'V:\\Repos\\docket\\data'];
  const click = { name: 'mcp__playwright__browser_click', input: { element: 'Edit policy button', ref: 'e42' }, reason: 'Destructive or Unwanted Actions', folders, platform: 'win32' };
  assert.equal(docketCause(click), '');
  assert.deepEqual(refusalOffer(click), { rule: '', docket: '' });
  // A snapshot written into Docket's data folder is Docket's setup, whatever the category: still the hint, and Allow.
  const snap = { name: 'mcp__playwright__browser_snapshot', input: { filename: 'V:\\Repos\\docket\\data\\browser\\page.yml' }, reason: 'Destructive or Unwanted Actions', folders, platform: 'win32' };
  assert.match(docketCause(snap), /private browser.*data\\browser\\page\.yml inside Docket's own folders/);
  assert.equal(refusalOffer(snap).rule, 'mcp__playwright__browser_snapshot');
  // Undermining Oversight on a browser step is read as Docket's setup.
  const over = { name: 'mcp__playwright__browser_snapshot', input: {}, reason: 'Undermining Oversight', folders, platform: 'win32' };
  assert.match(docketCause(over), /private browser/);
  assert.equal(refusalOffer(over).rule, 'mcp__playwright__browser_snapshot');
  // Other steps keep their offers: a command its own rule, Docket's tools theirs, a write into Docket's folders none.
  assert.deepEqual(refusalOffer({ name: 'Bash', input: { command: 'git push origin feat' }, reason: 'Destructive or Unwanted Actions', folders, platform: 'win32' }), { rule: 'Bash(git push origin feat)', docket: '' });
  assert.equal(refusalOffer({ name: 'mcp__portal__recycle', input: {}, reason: 'Destructive or Unwanted Actions', folders }).rule, 'mcp__portal__recycle');
  assert.equal(refusalOffer({ name: 'Bash', input: { command: 'cat V:/Repos/docket/data/x.json' }, reason: 'Undermining Oversight', folders, platform: 'win32' }).rule, '');
});

test('the server offers Allow through a settings card and marks the row until the person looks', () => {
  const server = fs.readFileSync(new URL('../server.mjs', import.meta.url), 'utf8');
  assert.match(server, /action === 'refused-allow'/);
  assert.match(server, /suggestSettings\(s, \{ file: t\.file, json: patch, merge: true/);
  assert.match(server, /refusedAuto: state\.sessions\[s\.id\]\?\.refusedAuto/);
  assert.match(server, /if \(rec\.refusedAuto\) \{ delete rec\.refusedAuto/);
  const page = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  assert.match(page, /data-refused-allow/);
  assert.match(page, /\$\{refusedTag\(s\)\}/);
});

test('after Allow the session is told to try the step again, the same way (#1297)', () => {
  const n = retryNotice('Bash npm run build', 'Bash(npm run build)', 'C:/Work/acme-home/settings.json');
  assert.match(n, /^The user allowed Bash npm run build/);
  assert.ok(n.includes('Bash(npm run build) is now in C:/Work/acme-home/settings.json'));
  assert.match(n, /Try that step again now, the same way/);
  assert.match(n, /do not work around it/);
});

test('Ask me for this step tells the session to try the step again in Ask before acting (#1302)', () => {
  const n = askNotice('Bash cat > build.sh <<EOF ...');
  assert.match(n, /^The user chose to approve Bash cat > build\.sh/);
  assert.match(n, /Ask before acting until that step is answered, then Docket puts it back in Auto/);
  assert.match(n, /Try that step again now, exactly the same way, so the user gets the permission prompt/);
  assert.match(n, /do not work around it/);
});

test('Ask me for this step ends at the refused tool\'s answered prompt or the turn end, once the notice is in (#1302)', () => {
  const a = { note: 'refused-1', tool: 'Bash', sent: true };
  assert.equal(askOnceEnds({ ...a, sent: false }, { tool: 'Bash' }), false); // the notice has not reached it yet
  assert.equal(askOnceEnds({ ...a, sent: false }, { turnEnded: true }), false); // an earlier turn ending
  assert.equal(askOnceEnds(a, { tool: 'Bash' }), true);
  assert.equal(askOnceEnds(a, { tool: 'PowerShell' }), false); // another step's prompt
  assert.equal(askOnceEnds(a, { tool: 'AskUserQuestion' }), false);
  assert.equal(askOnceEnds({ ...a, tool: '' }, { tool: 'ExitPlanMode' }), false);
  assert.equal(askOnceEnds({ ...a, tool: '' }, { tool: 'Write' }), true);
  assert.equal(askOnceEnds(a, { turnEnded: true }), true);
  assert.equal(askOnceEnds(undefined, { turnEnded: true }), false);
});

test('a refused step with no rule offers Ask me for this step, wired to the server (#1302)', () => {
  const server = fs.readFileSync(new URL('../server.mjs', import.meta.url), 'utf8');
  assert.match(server, /action === 'refused-ask'/);
  assert.match(server, /if \(askOnceEnds\(s\.askOnce, \{ tool: ask\.ev\.tool \}\)\) askOnceBack/);
  assert.match(server, /if \(askOnceEnds\(s\.askOnce, \{ turnEnded: true \}\)\) askOnceBack/);
  const page = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  assert.match(page, /data-refused-ask-once/);
  assert.match(page, /refused-ask\?client=/);
  const turns = fs.readFileSync(new URL('../prompts/turns.md', import.meta.url), 'utf8');
  assert.doesNotMatch(turns, /The chat shows Allow on that step/);
  assert.match(turns, /Ask me for this step/);
});
