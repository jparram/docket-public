// What Docket offers on a step Claude Code's Auto mode turned down (#1285): the permission rule that would let it run
// next time (allowRule), shown on the refused line and applied through a settings card (suggest_settings, #1239), and
// whether the refusal more likely comes from how Docket set the session up than from what the session tried
// (docketCause), in which case allowing it only hides the problem. Kept apart from the server so it can be tested.
import path from 'node:path';
import { ruleError } from './terminal-commands.mjs';

// The rule for permissions.allow that lets this one step run, or '' when there is no narrow one to offer. An MCP tool
// is allowed by name. A command only as it is, word for word: Auto mode drops broad Bash and PowerShell rules anyway, and
// a blanket one would let any command through. A web fetch for its site. Anything else (file edits, writes) gets none:
// a rule broad enough to be worth a click would let every edit through.
export function allowRule(name, input = {}) {
  const n = String(name || '');
  let rule = '';
  if (/^mcp__\w[\w-]*__\w[\w-]*$/.test(n)) rule = n;
  else if ((n === 'Bash' || n === 'PowerShell') && typeof input?.command === 'string') {
    const c = input.command.trim();
    if (c && c.length <= 300 && !/[\r\n()]/.test(c)) rule = `${n}(${c})`;
  } else if (n === 'WebFetch' && typeof input?.url === 'string') {
    try { const host = new URL(input.url).hostname; if (host) rule = `WebFetch(domain:${host})`; } catch {}
  }
  return rule && !ruleError(rule) ? rule : '';
}

// The merge patch for the settings file as it is now (currentText, '' for none) that adds rule to permissions.allow, or
// '' when the file has it already. The whole list goes in the patch: a merge patch replaces a list, it does not add to it.
export function allowPatch(currentText, rule) {
  let cur = {};
  try { cur = String(currentText || '').trim() ? JSON.parse(String(currentText).replace(/^﻿/, '')) : {}; } catch { cur = {}; }
  const allow = Array.isArray(cur?.permissions?.allow) ? cur.permissions.allow : [];
  if (allow.includes(rule)) return '';
  return JSON.stringify({ permissions: { allow: [...allow, rule] } });
}

// What Docket tells the session once the person applied the rule for a step Auto mode turned down (#1297): try it again,
// the same way, since the rule now lets it through. Claude Code takes permission changes in while it runs, so no restart.
export function retryNotice(step, rule, file) {
  return `The user allowed ${step}, which Auto mode turned down: ${rule} is now in ${file}. Try that step again now, the same way, and carry on with the task. If it is refused again, end the turn saying so; do not work around it.`;
}

// Every string in a tool's input, however deep.
function strings(v, out = []) {
  if (typeof v === 'string') out.push(v);
  else if (Array.isArray(v)) v.forEach((x) => strings(x, out));
  else if (v && typeof v === 'object') Object.values(v).forEach((x) => strings(x, out));
  return out;
}
const inside = (p, folder, P) => {
  const a = P.resolve(p).toLowerCase(), b = P.resolve(folder).toLowerCase();
  return a === b || a.startsWith(b.endsWith(P.sep) ? b : b + P.sep);
};

// The categories of an Auto mode refusal that can be about how Docket set a session up rather than about what the step
// does: a session's step that touches its overseer reads as undermining it.
const SETUP_REASON = /oversight|self[- ]?modif|tamper/i;

// Why a refused step looks like Docket's doing rather than the session's, or ''. folders: Docket's own (its folder, its
// data, its uploads). A step of Docket's own tools, or one that names a path in Docket's folders: Auto mode reads a
// session touching those as one tampering with its overseer. A path counts on its own (file_path) or as a word of a
// command. A folder the session works in (cwd) does not count: a session on Docket itself is meant to touch it. A step of
// the private browser Docket gives each session only when the refusal is about that setup (#1293): it names Docket's
// folders, or reason (Auto mode's category, when known) is one like Undermining Oversight. A click refused as
// Destructive or Unwanted Actions is about what it would do on the site, not about Docket.
export function docketCause({ name, input, reason, folders = [], cwd = '', platform = process.platform }) {
  const P = platform === 'win32' ? path.win32 : path.posix;
  const n = String(name || '');
  if (n.startsWith('mcp__portal__')) return "it is one of Docket's own tools, which Docket's sessions are meant to use";
  const theirs = folders.filter((f) => f && !(cwd && inside(cwd, f, P)));
  const words = strings(input).flatMap((s) => s.split(/[\s"'`;|&()<>,=]+/));
  const hit = words.find((s) => s && P.isAbsolute(s) && theirs.some((f) => inside(s, f, P)));
  if (n.startsWith('mcp__playwright__')) {
    if (!hit && reason && !SETUP_REASON.test(reason)) return '';
    return `it is the private browser Docket gives each session${hit ? `, and it names ${hit.slice(0, 200)} inside Docket's own folders` : ''}, so how Docket sets that browser up is the likely cause`;
  }
  return hit ? `it names ${hit.slice(0, 200)}, inside Docket's own folders, which a session should not have to touch` : '';
}

// What a refused step's line offers: { rule, docket }, the allow rule ('' for none) and docketCause. Allow stays for
// Docket's own tools and its browser when the refusal is Docket's doing, whose rule names only that tool, so the work goes
// on while it is reported; not for a step that names a path in Docket's folders, where allowing would let sessions touch
// Docket; and not for a browser step refused for what it does (#1293), where the tool's rule would let every click,
// typing or script on every site through. That one gets only Ask before acting, so the person approves the one step.
export function refusalOffer({ name, input, reason, folders, cwd, platform }) {
  const n = String(name || '');
  const docket = docketCause({ name: n, input, reason, folders, cwd, platform });
  const rule = (docket ? /^mcp__(portal|playwright)__/.test(n) : !n.startsWith('mcp__playwright__')) ? allowRule(n, input) : '';
  return { rule, docket };
}

// Ask me for this step (#1302), for a refusal with no rule to offer: Docket puts the session in Ask before acting and
// tells it to try the step again, so the person approves that one step in the ordinary permission prompt.
export function askNotice(step) {
  return `The user chose to approve ${step}, which Auto mode turned down, themselves: this session is in Ask before acting until that step is answered, then Docket puts it back in Auto. Try that step again now, exactly the same way, so the user gets the permission prompt for it, and carry on with the task. If the user declines it, end the turn saying so; do not work around it.`;
}

// Whether an Ask me for this step is over, so Docket puts the session back in Auto: once the notice reached the session
// (sent), the first permission prompt for the refused tool that the person answers (a question form or a plan is not
// that step), or the end of the turn, whichever comes first.
export function askOnceEnds(a, { tool = '', turnEnded = false } = {}) {
  if (!a?.sent) return false;
  if (turnEnded) return true;
  return !!tool && tool !== 'AskUserQuestion' && tool !== 'ExitPlanMode' && (!a.tool || a.tool === tool);
}
