// A desk's Claude cloud routines (the scheduled cloud agents /schedule makes, "routines" on claude.ai), for the
// Schedules tab (#1290). Read-only: listed the way Claude Code's RemoteTrigger tool lists them, with the desk's own
// claude.ai sign-in; editing stays on claude.ai.

export const ROUTINES_URL = 'https://api.anthropic.com/v1/code/triggers';
export const ROUTINES_BETA = 'ccr-triggers-2026-01-30';
export const ROUTINES_TTL = 5 * 60 * 1000;
export const routineLink = (id) => `https://claude.ai/code/routines/${encodeURIComponent(id)}`;

// The claude.ai account a desk is set up with, from its .claude.json text: { account, org, email } or null.
export function accountOf(claudeJsonText) {
  try {
    const a = JSON.parse(claudeJsonText)?.oauthAccount;
    return a?.accountUuid && a?.organizationUuid ? { account: a.accountUuid, org: a.organizationUuid, email: a.emailAddress || '' } : null;
  } catch { return null; }
}
// The access token in a desk's Claude sign-in text (.credentials.json or the keychain entry), while it has at least a
// minute left; otherwise null. Docket never refreshes it: the refresh token turns over on use, and the desk's own
// sessions keep it fresh.
export function tokenOf(signInText, now = Date.now()) {
  try {
    const o = JSON.parse(signInText)?.claudeAiOauth;
    return o?.accessToken && Number(o.expiresAt) > now + 60000 ? o.accessToken : null;
  } catch { return null; }
}

const clip = (s, n) => s.length > n ? s.slice(0, n).trimEnd() + '…' : s;
// One routine as the Schedules tab shows it. A paused routine has no next run (claude.ai keeps the last one it worked out).
export function routineRow(t) {
  const enabled = !!t.enabled;
  return {
    id: String(t.id), title: t.name || 'Cloud routine', cron: t.cron_expression || '',
    enabled, ended: !enabled && !!t.ended_reason,
    nextRunAt: enabled ? t.next_run_at || null : null,
    lastRunAt: t.last_run?.fired_at || t.last_fired_at || null,
    lastStatus: String(t.last_run?.status || '').replace(/^ROUTINE_RUN_STATUS_/, '').replace(/_?UNSPECIFIED$/, '').toLowerCase(),
    model: t.derived_state?.model || '',
    prompt: clip(String(t.derived_state?.prompt || ''), 600),
    url: routineLink(t.id),
  };
}

// GET the routines list with one access token. Throws an Error with .status on an answer that is not 2xx.
export async function fetchRoutines(token, org, { fetchFn = fetch, timeout = 15000 } = {}) {
  const r = await fetchFn(ROUTINES_URL, {
    headers: { Authorization: `Bearer ${token}`, 'anthropic-version': '2023-06-01', 'anthropic-beta': ROUTINES_BETA, 'x-organization-uuid': org },
    signal: AbortSignal.timeout(timeout),
  });
  if (!r.ok) throw Object.assign(new Error(`routines list answered ${r.status}`), { status: r.status });
  const j = await r.json();
  return Array.isArray(j?.data) ? j.data : [];
}

// The lister the app keeps: routines belong to a claude.ai account, so they are fetched and cached once per account
// for every desk set up with it. The token comes from the desk itself, or from another desk signed in to the same
// account when its own sign-in has lapsed. No account, no token or a refused call: no routines (the last list it had,
// if any), logged once per account until it works again.
//   desks: () => every desk; account(desk) -> accountOf(...); token(desk) -> tokenOf(...); fetchList(token, org) -> raw list
export function routineLister({ desks, account, token, fetchList, ttl = ROUTINES_TTL, now = Date.now, log = () => {} }) {
  const cache = new Map(), pending = new Map(), failed = new Map();
  async function refresh(key, me, desk) {
    const t = [desk, ...desks().filter((d) => d !== desk)]
      .map((d) => { const a = account(d); return a && a.account === me.account && a.org === me.org ? token(d) : null; })
      .find(Boolean);
    const had = cache.get(key)?.rows || [];
    if (!t) return had;
    try {
      const rows = (await fetchList(t, me.org)).map(routineRow);
      cache.set(key, { at: now(), rows });
      failed.delete(key);
      return rows;
    } catch (e) {
      cache.set(key, { at: now(), rows: had });
      if (failed.get(key) !== e.message) { failed.set(key, e.message); log(`cloud routines for ${me.email || me.account}: ${e.message}`); }
      return had;
    }
  }
  return {
    async list(desk) {
      const me = desk && account(desk);
      if (!me) return [];
      const key = `${me.org}:${me.account}`, hit = cache.get(key);
      if (hit && now() - hit.at < ttl) return hit.rows;
      if (!pending.has(key)) pending.set(key, refresh(key, me, desk).finally(() => pending.delete(key)));
      return pending.get(key);
    },
    forget() { cache.clear(); },
  };
}
