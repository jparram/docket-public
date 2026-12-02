// The Auto mode rules Docket passes each Claude session (#1262), so Auto mode's check knows what Docket's tools are
// and stops refusing routine steps (closing a finished child, cleaning up a merged worktree).
// Claude Code reads autoMode only from the user's settings, the --settings layer (the SDK's settings option) and policy;
// each list is joined across them, then the first "$defaults" stands for the built-in rules. A list with no
// "$defaults" anywhere replaces the built-ins, so Docket's lists start with it, unless the user's own list for that
// key is non-empty and has none: then they dropped the built-ins on purpose, and Docket keeps that choice.
import fs from 'node:fs';
import path from 'node:path';

export const DOCKET_AUTO_MODE = {
  allow: [
    'Docket (mcp__portal__*) is the user\'s own session manager on this machine. Closing or archiving a child session that reported done is routine and can be undone from the archive; recycle sends files to the Recycle Bin.',
    'After a pull request is merged, removing its clean worktree with git worktree remove (no --force) and deleting its merged branch with git branch -d is routine cleanup the user has standing permission for.',
  ],
  environment: [
    'Docket is the user\'s session manager on this machine; its portal tools (mcp__portal__*) manage the user\'s own sessions.',
  ],
};

// ---------- what a desk adds (its settings on the Desks screen, #1295 #1296) ----------
// trustedFolders: folders outside a session's own where the user is fine with it creating and editing files. Each is
// passed as one of the SDK's additionalDirectories and gets an environment line, so Auto mode's check counts writes
// there as routine. autoModeAllow: things the user is fine with, in their own words, added to the allow list.
const MAX_ITEMS = 50, MAX_RULE = 500;
const isFull = (p) => /^([a-zA-Z]:[\\/]|[\\/])/.test(p);
const list = (v) => (Array.isArray(v) ? v : []).map((x) => String(x ?? '').trim()).filter(Boolean);
const unique = (a, key = (x) => x) => a.filter((x, i) => a.findIndex((y) => key(y) === key(x)) === i).slice(0, MAX_ITEMS);
// The folders as saved: full paths only, a trailing slash dropped (not a drive's own), each once, case aside as on Windows.
export function cleanTrustedFolders(v) {
  const out = unique(list(v).filter(isFull).map((p) => p.replace(/(?<=[^:\\/])[\\/]+$/, '')), (p) => p.toLowerCase());
  return out.length ? out : undefined;
}
// The rules as saved: one line each, at most MAX_RULE characters, each once.
export function cleanAllowRules(v) {
  const out = unique(list(v).map((r) => r.replace(/\s+/g, ' ').slice(0, MAX_RULE)).filter((r) => r !== '$defaults'));
  return out.length ? out : undefined;
}
export const trustedLine = (folder) => `${folder} is the user's own work area, trusted for this desk in Docket: creating, editing and organizing files there is routine and wanted, just like in the session's own folder.`;
// The desk's additions to Docket's lists: { allow, environment }.
export function deskAutoMode(desk) {
  return { allow: cleanAllowRules(desk?.autoModeAllow) || [], environment: (cleanTrustedFolders(desk?.trustedFolders) || []).map(trustedLine) };
}

// userAutoMode: the autoMode object from the user's own settings (or nothing); desk: the desk, for its trusted folders
// and allow rules. Returns Docket's autoMode layer.
export function docketAutoMode(userAutoMode, desk) {
  const user = userAutoMode && typeof userAutoMode === 'object' ? userAutoMode : {};
  const own = deskAutoMode(desk);
  const out = {};
  for (const [key, docket] of Object.entries(DOCKET_AUTO_MODE)) {
    const rules = [...docket, ...(own[key] || [])];
    const theirs = Array.isArray(user[key]) ? user[key] : [];
    const dropped = theirs.length > 0 && !theirs.includes('$defaults');
    out[key] = dropped ? [...rules] : ['$defaults', ...rules];
  }
  return out;
}

// settings: the settings layer a run already has (the gateway's, or {}). Docket's autoMode lists go after any it holds.
export function withAutoMode(settings, autoMode) {
  const base = settings && typeof settings === 'object' ? settings : {};
  const had = base.autoMode && typeof base.autoMode === 'object' ? base.autoMode : {};
  const merged = { ...had };
  for (const [key, rules] of Object.entries(autoMode)) {
    const before = Array.isArray(had[key]) ? had[key] : [];
    merged[key] = [...before, ...rules.filter((r) => !(r === '$defaults' && before.includes('$defaults')))];
  }
  return { ...base, autoMode: merged };
}

// The autoMode object in a Claude home's settings.json; {} when there is none or it can't be read. sources: the
// desk's settingSources, if it set them; without 'user' Claude Code never reads that file, so it counts as empty.
export function userAutoMode(home, sources) {
  if (Array.isArray(sources) && !sources.includes('user')) return {};
  try {
    const a = JSON.parse(fs.readFileSync(path.join(home, 'settings.json'), 'utf8'))?.autoMode;
    return a && typeof a === 'object' ? a : {};
  } catch { return {}; }
}
