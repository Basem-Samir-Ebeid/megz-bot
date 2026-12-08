'use strict';
/*
 * tagscript.js — محرك قوالب آمن (TagScript-style) للأوامر المخصصة والردود التلقائية.
 *
 * أمان: ده محرك قوالب نصية فقط — مفيش eval / Function / vm ولا أي تنفيذ كود من مدخلات المستخدم.
 * التعبيرات الحسابية بتتحل بمحلّل حسابي مكتوب يدويًا (recursive descent)، والشروط بمقارنات بسيطة.
 * حدود صارمة: طول القالب، طول الناتج، عمق التداخل، وعدد خطوات التنفيذ — أي تجاوز بيوقف التنفيذ بأمان.
 */

const LIMITS = {
  MAX_TEMPLATE: 8000,   // أقصى طول لنص القالب
  MAX_OUTPUT: 4000,     // أقصى طول للناتج (المستدعي بيقصّه تاني حسب نوع الرسالة)
  MAX_DEPTH: 10,        // أقصى عمق تداخل للبلوكات
  MAX_STEPS: 1000,      // أقصى عدد عقد/خطوات تنفيذ في عملية رندر واحدة
  MAX_MATH_LEN: 200,    // أقصى طول لتعبير {math:...}
  MAX_MATH_TOKENS: 100,
  MAX_CHOOSE: 50,       // أقصى عدد اختيارات في {choose:...}
  MAX_REPEAT: 20,       // أقصى تكرار في {repeat:n:...}
  MAX_SENDS: 3,         // أقصى رسائل إضافية من {send:...:...}
  MAX_COOLDOWN: 86400,  // أقصى كولداون من {cooldown:...} (يوم)
};

const VAR_NAME_RE = /^[\p{L}\p{N}_.\[\]:-]{1,60}$/u;

// هل النص فيه بلوكات/أكشنز (مش مجرد متغيرات بسيطة)؟ بيحدد إن الرد كله قالب واحد مش سطور عشوائية.
const BLOCK_RE = /\{\s*(\/?if\b|else\s*\}|choose\s*:|rand\s*:|math\s*:|upper\s*:|lower\s*:|cooldown\s*:|give_role\s*:|remove_role\s*:|send\s*:|count\b|var\s*:|setvar\s*:|incvar\s*:|counter\s*:|repeat\s*:)/i;
const hasBlockSyntax = (text) => BLOCK_RE.test(String(text || ''));
// أي صيغة قالب (متغيرات أو بلوكات)
const hasTemplateSyntax = (text) => /\{[A-Za-z][^{}]{0,80}\}/.test(String(text || '')) || hasBlockSyntax(text);

/* ================= أدوات نصية ================= */

// يلاقي قوس الإغلاق المطابق لقوس فتح عند start (بيحترم التداخل والهروب \{ \})
function findMatchingBrace(s, start) {
  let depth = 0;
  for (let i = start; i < s.length; i++) {
    const ch = s[i];
    if (ch === '\\' && (s[i + 1] === '{' || s[i + 1] === '}')) { i++; continue; }
    if (ch === '{') depth++;
    else if (ch === '}') { depth--; if (depth === 0) return i; }
  }
  return -1;
}

// يقسّم على فاصل بره الأقواس المتداخلة وبره علامات التنصيص
function splitTopLevel(str, sep) {
  const parts = [];
  let depth = 0, quote = null, cur = '';
  for (let i = 0; i < str.length; i++) {
    const ch = str[i];
    if (quote) { cur += ch; if (ch === quote) quote = null; continue; }
    if (ch === '"' || ch === "'") { quote = ch; cur += ch; continue; }
    if (ch === '{' || ch === '(' || ch === '[') depth++;
    if (ch === '}' || ch === ')' || ch === ']') depth--;
    if (depth === 0 && str.startsWith(sep, i)) { parts.push(cur); cur = ''; i += sep.length - 1; continue; }
    cur += ch;
  }
  parts.push(cur);
  return parts;
}

/* ================= التخزين (متغيرات محفوظة) ================= */

// مخزن ذاكرة — للاختبارات والمعاينة (dry-run)
function createMemoryStore(seed = {}) {
  const map = new Map(Object.entries(seed));
  const key = (scope, name) => `${scope}:${name}`;
  return {
    map,
    async get(scope, name) { return map.has(key(scope, name)) ? map.get(key(scope, name)) : null; },
    async set(scope, name, value) { map.set(key(scope, name), String(value).slice(0, 500)); },
    async inc(scope, name, amount = 1) {
      const cur = Number(map.get(key(scope, name)));
      const next = (Number.isFinite(cur) ? cur : 0) + amount;
      map.set(key(scope, name), String(next));
      return next;
    },
  };
}

// مخزن قاعدة بيانات — جدول customcmd_vars بيتعمل lazily (من غير تعديل db.js)
// scope: 'user' (لكل مستخدم) أو 'guild' (مشترك في السيرفر كله)، دايمًا داخل (سيرفر + أمر) واحد.
function createDbStore(db, { guildId, commandName, userId }) {
  let ensured = null;
  const ensure = () => (ensured ||= db.q(`CREATE TABLE IF NOT EXISTS customcmd_vars (
    guild_id TEXT, command_name TEXT, scope TEXT, user_id TEXT, var_name TEXT, value TEXT,
    PRIMARY KEY (guild_id, command_name, scope, user_id, var_name))`).catch(() => {}));
  const uid = (scope) => (scope === 'guild' ? '' : String(userId || ''));
  return {
    async get(scope, name) {
      await ensure();
      const { rows } = await db.q('SELECT value FROM customcmd_vars WHERE guild_id=$1 AND command_name=$2 AND scope=$3 AND user_id=$4 AND var_name=$5',
        [guildId, commandName, scope, uid(scope), name]);
      return rows[0] ? rows[0].value : null;
    },
    async set(scope, name, value) {
      await ensure();
      await db.q(`INSERT INTO customcmd_vars(guild_id,command_name,scope,user_id,var_name,value) VALUES($1,$2,$3,$4,$5,$6)
        ON CONFLICT (guild_id,command_name,scope,user_id,var_name) DO UPDATE SET value=EXCLUDED.value`,
        [guildId, commandName, scope, uid(scope), name, String(value).slice(0, 500)]);
    },
    async inc(scope, name, amount = 1) {
      await ensure();
      try {
        const { rows } = await db.q(`INSERT INTO customcmd_vars(guild_id,command_name,scope,user_id,var_name,value) VALUES($1,$2,$3,$4,$5,$6)
          ON CONFLICT (guild_id,command_name,scope,user_id,var_name)
          DO UPDATE SET value = (COALESCE(NULLIF(customcmd_vars.value,'')::numeric, 0) + $7)::text RETURNING value`,
          [guildId, commandName, scope, uid(scope), name, String(amount), String(amount), amount]);
        const n = Number(rows[0]?.value);
        if (Number.isFinite(n)) return n;
      } catch { /* قيمة قديمة غير رقمية: نرجع للمسار اليدوي */ }
      const cur = Number(await this.get(scope, name));
      const next = (Number.isFinite(cur) ? cur : 0) + amount;
      await this.set(scope, name, String(next));
      return next;
    },
  };
}

/* ================= المحلّل (Parser) ================= */

function classifyTag(innerRaw, depth) {
  if (depth >= LIMITS.MAX_DEPTH) return { type: 'text', value: '' }; // سقف التداخل: أي وسم أعمق من كده بيتلغي
  const inner = innerRaw.trim();
  const lower = inner.toLowerCase();
  const literal = { type: 'text', value: `{${innerRaw}}` };
  let m;
  if ((m = /^choose\s*:([\s\S]*)$/i.exec(inner))) {
    const opts = splitTopLevel(m[1], '|').slice(0, LIMITS.MAX_CHOOSE);
    return { type: 'choose', options: opts.map((o) => parseTemplate(o, depth + 1)) };
  }
  if ((m = /^rand\s*:\s*(-?[\w.]+)\s*-\s*(-?[\w.]+)\s*$/.exec(inner))) return { type: 'rand', minRaw: m[1], maxRaw: m[2] };
  if ((m = /^math\s*:([\s\S]*)$/i.exec(inner))) return { type: 'math', expr: m[1].trim().slice(0, LIMITS.MAX_MATH_LEN) };
  if ((m = /^(upper|lower)\s*:([\s\S]*)$/i.exec(inner))) return { type: 'transform', mode: m[1].toLowerCase(), body: parseTemplate(m[2], depth + 1) };
  if ((m = /^cooldown\s*:\s*([\d.]+)\s*$/.exec(inner))) return { type: 'cooldown', seconds: Number(m[1]) };
  if ((m = /^(give_role|remove_role)\s*:\s*(\d{5,20})\s*$/i.exec(inner))) return { type: 'action', kind: m[1].toLowerCase(), roleId: m[2] };
  if ((m = /^send\s*:\s*(\d{5,20})\s*(?::([\s\S]*))?$/.exec(inner))) {
    if (m[2] !== undefined) return { type: 'send_extra', channelId: m[1], body: parseTemplate(m[2], depth + 1) };
    return { type: 'action', kind: 'send_redirect', channelId: m[1] };
  }
  if ((m = /^count(?:\s*:\s*(global|guild))?\s*$/i.exec(inner))) return { type: 'counter', name: '__count', scope: m[1] ? 'guild' : 'user' };
  if ((m = /^counter\s*:\s*(?:(guild|global)\s*:\s*)?([\p{L}\p{N}_-]{1,40})\s*$/u.exec(inner))) return { type: 'counter', name: m[2], scope: m[1] ? 'guild' : 'user' };
  if ((m = /^incvar\s*:\s*(?:(guild|global)\s*:\s*)?([\p{L}\p{N}_-]{1,40})(?:\s*:\s*(-?[\d.]+))?\s*$/u.exec(inner))) return { type: 'counter', name: m[2], scope: m[1] ? 'guild' : 'user', amount: m[3] !== undefined ? Number(m[3]) : 1 };
  if ((m = /^var\s*:\s*(?:(guild|global)\s*:\s*)?([\p{L}\p{N}_-]{1,40})\s*$/u.exec(inner))) return { type: 'stored_var', name: m[2], scope: m[1] ? 'guild' : 'user' };
  if ((m = /^setvar\s*:\s*(?:(guild|global)\s*:\s*)?([\p{L}\p{N}_-]{1,40})\s*:\s*([\s\S]*)$/u.exec(inner))) {
    return { type: 'setvar', name: m[2], scope: m[1] ? 'guild' : 'user', body: parseTemplate(m[3], depth + 1) };
  }
  if ((m = /^repeat\s*:\s*(\d{1,3})\s*:\s*([\s\S]*)$/i.exec(inner))) return { type: 'repeat', count: Math.min(Number(m[1]) || 0, LIMITS.MAX_REPEAT), body: parseTemplate(m[2], depth + 1) };
  if (lower === 'else' || lower === '/if') return literal; // زائدة بره if: تفضل كنص
  if (VAR_NAME_RE.test(inner)) return { type: 'var_ref', name: inner };
  return literal; // أي حاجة مش مفهومة تفضل نص حرفي (توافق خلفي + أمان)
}

// بيقرأ تسلسل عقد لحد ما يقابل وسم وقوف (else / /if) أو نهاية النص
function parseSeq(p, stopTags, depth) {
  const nodes = [];
  let buf = '';
  const flush = () => { if (buf) { nodes.push({ type: 'text', value: buf }); buf = ''; } };
  while (p.i < p.s.length) {
    const ch = p.s[p.i];
    if (ch === '\\' && (p.s[p.i + 1] === '{' || p.s[p.i + 1] === '}')) { buf += p.s[p.i + 1]; p.i += 2; continue; }
    if (ch !== '{') { buf += ch; p.i++; continue; }
    // وسم وقوف؟ ({else} أو {/if} — بسيطة من غير تداخل)
    const closeIdx = p.s.indexOf('}', p.i);
    if (closeIdx !== -1) {
      const peek = p.s.slice(p.i + 1, closeIdx).trim().toLowerCase();
      if (stopTags.includes(peek)) { flush(); p.i = closeIdx + 1; return { nodes, terminator: peek }; }
    }
    // بلوك شرطي {if cond}...{else}...{/if}
    if (/^\{\s*if[\s}]/.test(p.s.slice(p.i, p.i + 6)) || p.s.startsWith('{if}', p.i)) {
      if (closeIdx === -1) { buf += p.s.slice(p.i); p.i = p.s.length; break; }
      const cond = p.s.slice(p.i + 1, closeIdx).trim().replace(/^if\b/i, '').trim();
      flush();
      p.i = closeIdx + 1;
      if (depth >= LIMITS.MAX_DEPTH) { // عمق زيادة: بنتجاهل ترويسة البلوك من غير ما نغوص أكتر (حماية من stack overflow)
        nodes.push({ type: 'text', value: '' });
        continue;
      }
      const thenPart = parseSeq(p, ['else', '/if'], depth + 1);
      let elseNodes = [];
      if (thenPart.terminator === 'else') elseNodes = parseSeq(p, ['/if'], depth + 1).nodes;
      nodes.push({ type: 'if', cond: cond.slice(0, 300), then: thenPart.nodes, else: elseNodes });
      continue;
    }
    // وسم عادي: نلاقي قوسه المطابق
    const match = findMatchingBrace(p.s, p.i);
    if (match === -1) { buf += p.s.slice(p.i); p.i = p.s.length; break; } // قوس مش مقفول: نص حرفي
    flush();
    nodes.push(classifyTag(p.s.slice(p.i + 1, match), depth));
    p.i = match + 1;
  }
  flush();
  return { nodes, terminator: null };
}

function parseTemplate(str, depth = 0) {
  const s = String(str ?? '').slice(0, LIMITS.MAX_TEMPLATE);
  return parseSeq({ s, i: 0 }, [], depth).nodes;
}

/* ================= حلّ المتغيرات ================= */

const UNKNOWN = Symbol('unknown');

async function resolveVar(name, ctx, state) {
  const raw = String(name);
  const n = raw.toLowerCase();
  // متغيرات قديمة من msgs.memberVars ({userName}، {serverName}...) — توافق خلفي
  if (ctx.legacy && Object.prototype.hasOwnProperty.call(ctx.legacy, raw)) return ctx.legacy[raw];
  const u = ctx.user || {}, sv = ctx.server || {}, ch = ctx.channel || {};
  switch (n) {
    case 'user': return u.mention || (u.id ? `<@${u.id}>` : (u.name || ''));
    case 'user.name': case 'user.username': return u.name || '';
    case 'user.id': return u.id || '';
    case 'user.tag': return u.tag || u.name || '';
    case 'user.mention': return u.mention || (u.id ? `<@${u.id}>` : '');
    case 'user.displayname': return u.displayName || u.name || '';
    case 'server': case 'server.name': return sv.name || '';
    case 'server.id': return sv.id || '';
    case 'server.members': case 'server.membercount': return sv.members ?? sv.memberCount ?? '';
    case 'server.channels': return sv.channels ?? '';
    case 'server.roles': return sv.roles ?? '';
    case 'channel': case 'channel.mention': return ch.mention || (ch.id ? `<#${ch.id}>` : (ch.name || ''));
    case 'channel.name': return ch.name || '';
    case 'channel.id': return ch.id || '';
    case 'args': case 'argstext': return ctx.argstext || (ctx.args || []).join(' ');
    default: break;
  }
  const am = /^args\[(\d{1,2})\]$/i.exec(n);
  if (am) { const idx = Number(am[1]); return idx >= 1 ? ((ctx.args || [])[idx - 1] ?? '') : ''; }
  const vm = /^var:([\p{L}\p{N}_-]{1,40})$/u.exec(n);
  if (vm) { const v = state.store ? await state.store.get('user', vm[1]) : null; return v ?? ''; }
  return UNKNOWN;
}

function truthy(v) {
  const s = String(v ?? '').trim().toLowerCase();
  return s !== '' && s !== '0' && s !== 'false' && s !== 'null' && s !== 'undefined';
}
const isNum = (v) => /^-?\d+(\.\d+)?$/.test(String(v ?? '').trim());

async function resolveOperand(tok, ctx, state) {
  const t = String(tok || '').trim();
  if (t.length >= 2 && ((t[0] === '"' && t.endsWith('"')) || (t[0] === "'" && t.endsWith("'")))) return t.slice(1, -1);
  if (VAR_NAME_RE.test(t)) { const v = await resolveVar(t, ctx, state); if (v !== UNKNOWN) return v; }
  return t; // كلمة عادية = نص حرفي
}

function compare(left, op, right) {
  const bothNum = isNum(left) && isNum(right);
  const a = bothNum ? Number(left) : String(left ?? '');
  const b = bothNum ? Number(right) : String(right ?? '');
  switch (op) {
    case '=': case '==': return bothNum ? a === b : String(a) === String(b);
    case '!=': return bothNum ? a !== b : String(a) !== String(b);
    case '>': return a > b;
    case '<': return a < b;
    case '>=': return a >= b;
    case '<=': return a <= b;
    case 'contains': return String(left ?? '').toLowerCase().includes(String(right ?? '').toLowerCase());
    case 'notcontains': return !String(left ?? '').toLowerCase().includes(String(right ?? '').toLowerCase());
    default: return false;
  }
}

const OPS = [' notcontains ', ' contains ', '!=', '>=', '<=', '==', '=', '>', '<'];
function findOperator(s) {
  let quote = null;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (quote) { if (ch === quote) quote = null; continue; }
    if (ch === '"' || ch === "'") { quote = ch; continue; }
    for (const op of OPS) if (s.startsWith(op, i)) return { idx: i, op: op.trim(), len: op.length };
  }
  return null;
}

async function evalComparison(part, ctx, state) {
  const found = findOperator(part);
  if (!found) return truthy(await resolveOperand(part, ctx, state));
  const left = await resolveOperand(part.slice(0, found.idx), ctx, state);
  const right = await resolveOperand(part.slice(found.idx + found.len), ctx, state);
  return compare(left, found.op, right);
}

async function evalCondition(cond, ctx, state) {
  const s = String(cond || '').trim().slice(0, 300);
  if (!s) return false;
  for (const orPart of splitTopLevel(s, '||')) {
    let okAll = true;
    for (const andPart of splitTopLevel(orPart, '&&')) {
      if (!(await evalComparison(andPart.trim(), ctx, state))) { okAll = false; break; }
    }
    if (okAll) return true;
  }
  return false;
}

/* ================= محلّل الحساب الآمن (من غير eval) ================= */

function tokenizeMath(expr) {
  const tokens = [];
  let i = 0;
  while (i < expr.length) {
    const ch = expr[i];
    if (/\s/.test(ch)) { i++; continue; }
    if (/[0-9.]/.test(ch)) {
      let j = i; while (j < expr.length && /[0-9.]/.test(expr[j])) j++;
      const num = Number(expr.slice(i, j));
      if (!Number.isFinite(num)) throw new Error('bad number');
      tokens.push({ t: 'num', v: num }); i = j; continue;
    }
    if (/[\p{L}_]/u.test(ch)) {
      let j = i; while (j < expr.length && /[\p{L}\p{N}_.:\[\]-]/u.test(expr[j])) j++;
      tokens.push({ t: 'ident', v: expr.slice(i, j) }); i = j; continue;
    }
    if (expr.startsWith('**', i)) { tokens.push({ t: 'op', v: '**' }); i += 2; continue; }
    if ('+-*/%()'.includes(ch)) { tokens.push({ t: 'op', v: ch }); i++; continue; }
    throw new Error(`bad char ${ch}`); // أي حرف تاني (;, $, `, quotes...) = تعبير مرفوض
  }
  if (tokens.length > LIMITS.MAX_MATH_TOKENS) throw new Error('too many tokens');
  return tokens;
}

// recursive descent: expr → term → factor → power → unary → primary
async function evalMath(expr, ctx, state) {
  const tokens = tokenizeMath(String(expr || '').slice(0, LIMITS.MAX_MATH_LEN));
  let pos = 0, steps = 0;
  const peek = () => tokens[pos];
  const next = () => tokens[pos++];
  async function primary() {
    if (++steps > 200) throw new Error('math steps');
    const tk = next();
    if (!tk) throw new Error('unexpected end');
    if (tk.t === 'num') return tk.v;
    if (tk.t === 'ident') {
      const v = await resolveVar(tk.v, ctx, state);
      const num = v === UNKNOWN ? 0 : Number(v);
      return Number.isFinite(num) ? num : 0;
    }
    if (tk.t === 'op' && tk.v === '(') {
      const v = await parseExpr();
      const close = next();
      if (!close || close.v !== ')') throw new Error('missing )');
      return v;
    }
    throw new Error('unexpected token');
  }
  async function unary() {
    const tk = peek();
    if (tk && tk.t === 'op' && (tk.v === '-' || tk.v === '+')) { next(); const v = await unary(); return tk.v === '-' ? -v : v; }
    return power();
  }
  async function power() {
    const base = await primary();
    const tk = peek();
    if (tk && tk.t === 'op' && tk.v === '**') {
      next();
      const exp = await unary();
      const r = base ** exp;
      if (!Number.isFinite(r) || Math.abs(r) > 1e15) throw new Error('overflow');
      return r;
    }
    return base;
  }
  async function term() {
    let v = await unary();
    for (;;) {
      const tk = peek();
      if (!tk || tk.t !== 'op' || !['*', '/', '%'].includes(tk.v)) return v;
      next();
      const r = await unary();
      if ((tk.v === '/' || tk.v === '%') && r === 0) throw new Error('div0');
      v = tk.v === '*' ? v * r : tk.v === '/' ? v / r : v % r;
      if (!Number.isFinite(v)) throw new Error('overflow');
    }
  }
  async function parseExpr() {
    let v = await term();
    for (;;) {
      const tk = peek();
      if (!tk || tk.t !== 'op' || !['+', '-'].includes(tk.v)) return v;
      next();
      const r = await term();
      v = tk.v === '+' ? v + r : v - r;
      if (!Number.isFinite(v)) throw new Error('overflow');
    }
  }
  const result = await parseExpr();
  if (pos !== tokens.length) throw new Error('trailing tokens');
  if (!Number.isFinite(result)) throw new Error('not finite');
  return Math.round(result * 1e6) / 1e6;
}

/* ================= التنفيذ (Render) ================= */

async function renderNodes(nodes, ctx, state, depth) {
  let out = '';
  for (const node of nodes) {
    if (++state.steps > LIMITS.MAX_STEPS || out.length > LIMITS.MAX_OUTPUT) { state.truncated = true; break; }
    switch (node.type) {
      case 'text': out += node.value; break;
      case 'var_ref': {
        const v = await resolveVar(node.name, ctx, state);
        out += v === UNKNOWN ? `{${node.name}}` : String(v ?? '');
        break;
      }
      case 'stored_var': {
        const v = state.store ? await state.store.get(node.scope, node.name) : null;
        out += v ?? '';
        break;
      }
      case 'counter': {
        if (!state.store) { out += '0'; break; }
        const nextVal = await state.store.inc(node.scope, node.name, node.amount ?? 1);
        state.varWrites[`${node.scope}:${node.name}`] = nextVal;
        out += String(nextVal);
        break;
      }
      case 'setvar': {
        const val = await renderNodes(node.body, ctx, state, depth + 1);
        if (state.store) await state.store.set(node.scope, node.name, val);
        state.varWrites[`${node.scope}:${node.name}`] = val;
        break;
      }
      case 'if': {
        const branch = (await evalCondition(node.cond, ctx, state)) ? node.then : node.else;
        out += await renderNodes(branch, ctx, state, depth + 1);
        break;
      }
      case 'choose': {
        if (!node.options.length) break;
        const idx = Math.min(node.options.length - 1, Math.floor(state.rng() * node.options.length));
        out += await renderNodes(node.options[idx], ctx, state, depth + 1);
        break;
      }
      case 'rand': {
        const lo = Number(await resolveOperand(node.minRaw, ctx, state));
        const hi = Number(await resolveOperand(node.maxRaw, ctx, state));
        if (Number.isFinite(lo) && Number.isFinite(hi)) {
          const a = Math.min(lo, hi), b = Math.max(lo, hi);
          out += String(a + Math.floor(state.rng() * (b - a + 1)));
        }
        break;
      }
      case 'math': {
        try { out += String(await evalMath(node.expr, ctx, state)); }
        catch (e) { state.errors.push(`math: ${e.message}`); }
        break;
      }
      case 'transform': {
        const inner = await renderNodes(node.body, ctx, state, depth + 1);
        out += node.mode === 'upper' ? inner.toUpperCase() : inner.toLowerCase();
        break;
      }
      case 'repeat': {
        for (let k = 0; k < node.count; k++) {
          if (state.steps > LIMITS.MAX_STEPS) { state.truncated = true; break; }
          out += await renderNodes(node.body, ctx, state, depth + 1);
          if (out.length > LIMITS.MAX_OUTPUT) { state.truncated = true; break; }
        }
        break;
      }
      case 'cooldown': {
        const sec = Math.max(0, Math.min(Number(node.seconds) || 0, LIMITS.MAX_COOLDOWN));
        state.cooldownSeconds = Math.max(state.cooldownSeconds || 0, sec);
        break;
      }
      case 'action': {
        if (node.kind === 'send_redirect') state.redirectChannelId = node.channelId;
        else state.actions.push({ kind: node.kind, roleId: node.roleId });
        break;
      }
      case 'send_extra': {
        if (state.extraSends.length < LIMITS.MAX_SENDS) {
          const text = await renderNodes(node.body, ctx, state, depth + 1);
          if (text.trim()) state.extraSends.push({ channelId: node.channelId, text: text.slice(0, 2000) });
        }
        break;
      }
      default: break;
    }
    if (depth > LIMITS.MAX_DEPTH) { state.truncated = true; break; }
  }
  return out.slice(0, LIMITS.MAX_OUTPUT);
}

/*
 * render(template, ctx) → { text, actions, cooldownSeconds, redirectChannelId, extraSends, varWrites, errors, truncated }
 * ctx: { user, server, channel, args, argstext, legacy, store, rng }
 * الأكشنز بتترجع بس — تنفيذها مسؤولية المستدعي بعد فحوصات الصلاحيات.
 */
async function render(template, ctx = {}) {
  const state = {
    steps: 0, errors: [], actions: [], extraSends: [], varWrites: {},
    cooldownSeconds: 0, redirectChannelId: null, truncated: false,
    rng: typeof ctx.rng === 'function' ? ctx.rng : Math.random,
    store: ctx.store || null,
  };
  let text = '';
  try {
    const nodes = parseTemplate(template);
    text = await renderNodes(nodes, ctx, state, 0);
  } catch (e) {
    state.errors.push(`render: ${e.message}`);
    text = String(template ?? '').replace(/\{[^{}]*\}/g, '').slice(0, LIMITS.MAX_OUTPUT) || text;
  }
  return {
    text: text.slice(0, LIMITS.MAX_OUTPUT),
    actions: state.actions, cooldownSeconds: state.cooldownSeconds,
    redirectChannelId: state.redirectChannelId, extraSends: state.extraSends,
    varWrites: state.varWrites, errors: state.errors, truncated: state.truncated,
  };
}

const HELP_AR = [
  '📖 **صيغة قوالب الأوامر المخصصة**',
  '**متغيرات:** `{user}` منشن · `{user.name}` · `{user.id}` · `{server}` · `{server.members}` عدد الأعضاء · `{channel}` · `{args}` كل المدخلات · `{args[1]}` أول مدخل · `{argstext}`',
  '**شرط:** `{if args[1] = سلام}أهلاً{else}إزيك{/if}` — مقارنات: `=` `!=` `>` `<` `>=` `<=` `contains`، وتركيب بـ `&&` و `||`',
  '**عشوائي:** `{choose:أحمر|أخضر|أزرق}` · `{rand:1-100}`',
  '**حساب:** `{math:args[1] * 2 + 5}` (حساب آمن: + - * / % ** وأقواس بس)',
  '**نص:** `{upper:نص}` · `{lower:نص}` · `{repeat:3:⭐}`',
  '**متغيرات محفوظة (لكل مستخدم):** `{count}` عدّاد بيزيد كل استخدام · `{counter:نقاطي}` · `{var:نقاطي}` قراءة · `{setvar:نقاطي:10}` كتابة · `{incvar:نقاطي:5}` زيادة — و`{var:guild:المجموع}` على مستوى السيرفر',
  '**كولداون داخل القالب:** `{cooldown:60}` (ثواني)',
  '**أكشنز (لازم تفعيلها للأمر + صلاحية إدارة السيرفر عند المستخدم):** `{give_role:ID}` · `{remove_role:id}` بيدي/يشيل رتبة من اللي استخدم الأمر · `{send:channelId}` يبعت الرد في روم تانية · `{send:channelId:نص}` يبعت رسالة إضافية هناك',
  'هروب: `\\{` بتطبع قوس حرفي. أي وسم مش معروف بيطبع زي ما هو.',
].join('\n');

module.exports = {
  LIMITS, hasBlockSyntax, hasTemplateSyntax, parseTemplate, render,
  evalMath, evalCondition, createMemoryStore, createDbStore, HELP_AR,
};
