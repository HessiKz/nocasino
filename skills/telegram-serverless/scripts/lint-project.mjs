#!/usr/bin/env node
// lint-project.mjs — static checks for a Telegram Serverless (tgcloud) project.
//
// Usage: node lint-project.mjs [project-dir] [--offline] [--json]
//
// Needs no credentials and never contacts the bot. With network access it fetches the
// public capabilities descriptor to validate handler names; --offline (or a failed fetch)
// falls back to the list captured on 2026-09-08.
//
// Exit code 1 when any error is found; warnings alone exit 0.

import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const FALLBACK_HANDLER_NAMES = [
  'message', 'edited_message', 'channel_post', 'edited_channel_post',
  'inline_query', 'chosen_inline_result', 'callback_query', 'guest_message',
  'business_connection', 'business_message', 'edited_business_message', 'deleted_business_messages',
  'shipping_query', 'pre_checkout_query', 'purchased_paid_media', 'subscription',
  'message_reaction', 'message_reaction_count', 'poll', 'poll_answer',
  'my_chat_member', 'chat_member', 'chat_join_request', 'chat_boost', 'removed_chat_boost',
  'managed_bot',
];
const FALLBACK_DATE = '2026-09-08';
const CAPABILITIES_URL = 'https://cloud.telegram.org/capabilities';

const args = process.argv.slice(2);
const offline = args.includes('--offline');
const asJson = args.includes('--json');
const root = path.resolve(args.find((a) => !a.startsWith('--')) ?? '.');

const findings = [];
const err = (file, msg) => findings.push({ level: 'error', file, msg });
const warn = (file, msg) => findings.push({ level: 'warn', file, msg });
const info = (file, msg) => findings.push({ level: 'info', file, msg });

function read(rel) {
  return fs.readFileSync(path.join(root, rel), 'utf8');
}
function exists(rel) {
  return fs.existsSync(path.join(root, rel));
}
function listJs(dir) {
  const abs = path.join(root, dir);
  if (!fs.existsSync(abs)) return [];
  const out = [];
  const walk = (d, relBase) => {
    for (const entry of fs.readdirSync(d, { withFileTypes: true })) {
      const rel = relBase ? `${relBase}/${entry.name}` : entry.name;
      if (entry.isDirectory()) walk(path.join(d, entry.name), rel);
      else if (entry.name.endsWith('.js')) out.push(`${dir}/${rel}`);
    }
  };
  walk(abs, '');
  return out;
}

function handlerNamesFrom(descriptor) {
  const handlers = descriptor?.directories?.find((d) => d.name === 'handlers');
  return Array.isArray(handlers?.allowed_names) && handlers.allowed_names.length ? handlers.allowed_names : null;
}

// Order: live descriptor → the CLI's own cache (.tgcloud/capabilities.json, written by any
// online tgcloud command; holds no secrets) → the list bundled with this script.
async function loadHandlerNames() {
  let why = '';
  if (!offline) {
    try {
      const ctrl = new AbortController();
      const t = setTimeout(() => ctrl.abort(), 8000);
      const res = await fetch(CAPABILITIES_URL, { signal: ctrl.signal });
      clearTimeout(t);
      const names = handlerNamesFrom((await res.json())?.result);
      if (names) return { names, source: 'live capabilities descriptor' };
      why = 'unexpected response shape';
    } catch (e) {
      why = e?.name === 'AbortError' ? 'timeout' : (e?.message ?? 'fetch failed');
    }
  }
  try {
    const names = handlerNamesFrom(JSON.parse(read('.tgcloud/capabilities.json')));
    if (names) return { names, source: 'CLI cache .tgcloud/capabilities.json' + (why ? ` (live fetch: ${why})` : '') };
  } catch {
    // no cache
  }
  return {
    names: FALLBACK_HANDLER_NAMES,
    source: `bundled list (${FALLBACK_DATE})` + (why ? `; live fetch: ${why}` : ''),
  };
}

// --- project shape -----------------------------------------------------------------

if (!exists('schema.js') && !exists('handlers') && !exists('lib') && !exists('.tgcloud')) {
  err('.', 'No tgcloud project found here (expected schema.js, handlers/, lib/, or .tgcloud/).');
}

const rootJs = fs.existsSync(root)
  ? fs.readdirSync(root).filter((f) => f.endsWith('.js') && f !== 'schema.js')
  : [];
for (const f of rootJs) {
  warn(f, 'Stray .js at the project root: not deployed. Move it under lib/ or delete it.');
}

if (exists('handlers')) {
  for (const entry of fs.readdirSync(path.join(root, 'handlers'), { withFileTypes: true })) {
    if (entry.isDirectory()) err(`handlers/${entry.name}`, 'handlers/ must be flat; nested directories are not allowed.');
  }
}

if (exists('.gitignore')) {
  const gi = read('.gitignore').split(/\r?\n/).map((l) => l.trim());
  if (!gi.some((l) => l === '.tgcloud' || l === '.tgcloud/' || l === '/.tgcloud' || l === '/.tgcloud/')) {
    err('.gitignore', 'Add ".tgcloud/" so credentials and CLI state are never committed.');
  }
  if (!gi.some((l) => /^\/?node_modules\/?$/.test(l))) warn('.gitignore', 'Add "node_modules/".');
} else if (exists('.tgcloud') || exists('package.json')) {
  err('.gitignore', 'Missing .gitignore; create one containing ".tgcloud/" and "node_modules/".');
}

if (exists('package.json')) {
  try {
    const pkg = JSON.parse(read('package.json'));
    const dev = pkg.devDependencies?.['@tgcloud/cli'] ?? pkg.dependencies?.['@tgcloud/cli'];
    if (!dev) warn('package.json', '@tgcloud/cli is not a dependency; "npx tgcloud" may resolve to an unrelated package. Run: npm i -D @tgcloud/cli');
    if (pkg.type !== 'module') warn('package.json', '"type" is not "module"; the scaffold sets it so local tooling treats .js as ESM.');
  } catch {
    err('package.json', 'Not valid JSON.');
  }
}

// Credentials committed?
try {
  const tracked = execFileSync('git', ['ls-files', '--', '.tgcloud'], { cwd: root, stdio: ['ignore', 'pipe', 'ignore'] })
    .toString().trim();
  if (tracked) err('.tgcloud', `Tracked by git: ${tracked.split('\n').join(', ')}. Remove from the index and rotate the token in @BotFather.`);
} catch {
  // not a git repository or git unavailable
}

// --- deployable sources ------------------------------------------------------------

const TOKEN_RE = /\bapp\d{3,}:[A-Za-z0-9_-]{8,}\b/;
const BOT_TOKEN_RE = /\b\d{8,}:[A-Za-z0-9_-]{30,}\b/;

const deployables = [
  ...(exists('schema.js') ? ['schema.js'] : []),
  ...listJs('lib'),
  ...listJs('handlers'),
];

for (const rel of deployables) {
  const src = read(rel);
  const lines = src.split(/\r?\n/);
  const isHandler = rel.startsWith('handlers/');

  if (isHandler && src.trim() === '') {
    warn(rel, 'Empty handler file: the platform runs nothing for this update type and does not subscribe to it.');
    continue;
  }
  if (isHandler && !/export\s+default\b/.test(src)) {
    err(rel, 'Handler has no "export default"; the platform invokes the default export.');
  }

  lines.forEach((line, i) => {
    const n = i + 1;
    const imp = line.match(/^\s*(?:import|export)\b[^'"]*from\s*['"]([^'"]+)['"]/) || line.match(/^\s*import\s*['"]([^'"]+)['"]/);
    if (imp) {
      const spec = imp[1];
      if (spec.startsWith('./') || spec.startsWith('../') || spec.startsWith('/')) {
        err(`${rel}:${n}`, `Relative import "${spec}" will not compile; import by bare module name (e.g. 'schema', 'lib/x', 'sdk').`);
      } else if (/\.(m?js|cjs|ts)$/.test(spec)) {
        err(`${rel}:${n}`, `Import "${spec}" has a file extension; drop it.`);
      } else if (!/^(sdk(\/[a-z]+)?|schema|lib\/[A-Za-z0-9_\-/]+|handlers\/[a-z_]+)$/.test(spec)) {
        err(`${rel}:${n}`, `Import "${spec}" is not resolvable at runtime (only sdk, sdk/*, schema, lib/*, handlers/* exist; no npm packages).`);
      } else if (spec.startsWith('lib/') && !exists(`${spec}.js`)) {
        err(`${rel}:${n}`, `Import "${spec}" has no matching file ${spec}.js.`);
      }
    }
    if (/\brequire\s*\(/.test(line)) err(`${rel}:${n}`, 'CommonJS require() is not available; use ES module imports.');
    if (/\.references\s*\(|\bforeignKey\s*\(/.test(line)) err(`${rel}:${n}`, 'Foreign keys throw at declaration on this platform; use plain columns and enforce integrity in code.');
    if (/\bprocess\.env\b/.test(line)) err(`${rel}:${n}`, 'process.env is not available at runtime; there is no documented secrets store.');
    if (/\bBuffer\./.test(line)) warn(`${rel}:${n}`, 'Buffer is not documented in the runtime; prefer Uint8Array/TextEncoder/TextDecoder.');
    if (/\bapi\.(setWebhook|deleteWebhook|getWebhookInfo)\s*\(/.test(line)) err(`${rel}:${n}`, 'Webhook methods are restricted; the platform manages the webhook.');
    if (/\bapi\.sendMessageDraft\s*\(/.test(line) && /can_stop\s*:\s*true/.test(src)) {
      warn(`${rel}:${n}`, 'can_stop is set but the platform did not accept a stopped_message_generation handler as of ' + FALLBACK_DATE + '; the stop press cannot be received.');
    }
    if (/\bsetTimeout\s*\(|\bsetInterval\s*\(/.test(line)) warn(`${rel}:${n}`, 'Timers are undocumented in the runtime; verify with "npx tgcloud run" before relying on them.');
    if (TOKEN_RE.test(line)) err(`${rel}:${n}`, 'Looks like a CLI access token in source. Remove it and rotate it in @BotFather.');
    if (BOT_TOKEN_RE.test(line)) err(`${rel}:${n}`, 'Looks like a Bot API token in source. The platform never needs it; remove and rotate.');
    if (/console\.(log|info|warn|error)\([^)]*\b(authorization|api[_-]?key|token|secret)\b/i.test(line)) {
      warn(`${rel}:${n}`, 'Logging something named like a secret; log status codes and ids only.');
    }
  });

  // Unawaited db calls (heuristic): a statement starting with db.<verb>( that is not awaited/returned/assigned.
  lines.forEach((line, i) => {
    if (/^\s*db\.(select|insert|update|delete|run|all|get|values|\$count)\s*\(/.test(line)) {
      warn(`${rel}:${i + 1}`, 'db call is not awaited or returned; every db call is async.');
    }
  });
}

// --- handler names -----------------------------------------------------------------

const { names, source } = await loadHandlerNames();
info('handlers', `Handler names validated against ${source}.`);
for (const rel of listJs('handlers')) {
  const name = path.basename(rel, '.js');
  if (!names.includes(name)) err(rel, `"${name}" is not an accepted handler name. Accepted: ${names.join(', ')}.`);
}

// --- report ------------------------------------------------------------------------

const errors = findings.filter((f) => f.level === 'error');
const warnings = findings.filter((f) => f.level === 'warn');

if (asJson) {
  console.log(JSON.stringify({ root, errors: errors.length, warnings: warnings.length, findings }, null, 2));
} else {
  for (const f of findings) {
    const tag = f.level === 'error' ? 'ERROR' : f.level === 'warn' ? 'WARN ' : 'INFO ';
    console.log(`${tag} ${f.file}: ${f.msg}`);
  }
  console.log(`\n${errors.length} error(s), ${warnings.length} warning(s) in ${root}`);
}
process.exit(errors.length ? 1 : 0);
