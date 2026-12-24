'use strict';
const assert = require('assert');
const core = require('../src/aichatCore');
(async () => {
  const c = core.normCfg({});
  const hist = [{ role: 'user', content: 'انت مين' }];
  // primary empty (thinking ate budget) -> fallback flash answers
  let calls = [];
  const fetchImpl = async (url, o) => {
    const b = JSON.parse(o.body); calls.push(b);
    if (b.model === 'gemini-4-hydrogen') return { ok: true, status: 200, json: async () => ({ choices: [{ message: { content: '' }, finish_reason: 'length' }] }) };
    return { ok: true, status: 200, json: async () => ({ choices: [{ message: { content: 'أنا MeGz' } }] }) };
  };
  let r = await core.complete(c, hist, { fetchImpl, apiKey: 'k', model: 'gemini-4-hydrogen' });
  assert.equal(r.text, 'أنا MeGz'); assert.equal(r.model, 'gemini-2.5-flash');
  assert.equal(calls[0].reasoning_effort, 'low'); assert.ok(calls[0].max_tokens >= 8192);
  // http on primary -> retry without reasoning, then fallback
  calls = [];
  const fetch2 = async (url, o) => { const b = JSON.parse(o.body); calls.push(b);
    if (b.model === 'gemini-4-hydrogen') return { ok: false, status: 400, text: async () => 'bad' };
    return { ok: true, status: 200, json: async () => ({ choices: [{ message: { content: [{ text: 'تمام' }] } }] }) }; };
  r = await core.complete(c, hist, { fetchImpl: fetch2, apiKey: 'k', model: 'gemini-4-hydrogen' });
  assert.equal(r.text, 'تمام'); assert.equal(calls.length, 3); assert.equal(calls[1].reasoning_effort, undefined);
  // auth stops chain
  calls = [];
  const fetch3 = async (url, o) => { calls.push(1); return { ok: false, status: 401, text: async () => '' }; };
  r = await core.complete(c, hist, { fetchImpl: fetch3, apiKey: 'k' });
  assert.equal(r.err, 'auth'); assert.equal(calls.length, 1);
  console.log('aichat-fallback ok');
})().catch((e) => { console.error(e); process.exit(1); });
