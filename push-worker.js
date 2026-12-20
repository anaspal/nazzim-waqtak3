// Cloudflare Worker — تذكيرات Web Push بدون تشفير حمولة (الإشعار فارغ، والـ Service Worker يجلب النص من /pending).
// Bindings: KV namespace PUSH. Vars: ALLOWED_ORIGIN. Secrets: VAPID_PUBLIC_KEY, VAPID_PRIVATE_JWK, VAPID_SUBJECT (mailto:you@mail.com)
// Cron Trigger: * * * * *   (كل دقيقة؛ قراءة KV واحدة فقط إذا لم يحن أي تذكير)
const enc = new TextEncoder();
const b64u = b => btoa(String.fromCharCode(...new Uint8Array(b))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const hashEp = async ep => [...new Uint8Array(await crypto.subtle.digest('SHA-256', enc.encode(ep)))].map(x => x.toString(16).padStart(2, '0')).join('').slice(0, 32);
const cors = env => ({ 'access-control-allow-origin': env.ALLOWED_ORIGIN || '*', 'access-control-allow-methods': 'GET, POST, OPTIONS', 'access-control-allow-headers': 'content-type', vary: 'origin' });
const out = (d, s, env) => new Response(JSON.stringify(d), { status: s, headers: { 'content-type': 'application/json', ...cors(env) } });

async function vapid(endpoint, env) {
  const h = b64u(enc.encode(JSON.stringify({ typ: 'JWT', alg: 'ES256' })));
  const p = b64u(enc.encode(JSON.stringify({ aud: new URL(endpoint).origin, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: env.VAPID_SUBJECT || 'mailto:admin@example.com' })));
  const key = await crypto.subtle.importKey('jwk', JSON.parse(env.VAPID_PRIVATE_JWK), { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, enc.encode(h + '.' + p));
  return `vapid t=${h}.${p}.${b64u(sig)}, k=${env.VAPID_PUBLIC_KEY}`;
}

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors(env) });
    if (env.ALLOWED_ORIGIN && req.headers.get('origin') !== env.ALLOWED_ORIGIN) return out({ error: 'origin' }, 403, env);
    if (req.method === 'GET' && url.pathname === '/pending') {
      const k = 'q:' + (url.searchParams.get('e') || '');
      const list = JSON.parse((await env.PUSH.get(k)) || '[]');
      if (list.length) await env.PUSH.delete(k);
      return out(list, 200, env);
    }
    if (req.method !== 'POST') return out({ error: 'method' }, 405, env);
    let body; try { body = await req.json(); } catch { return out({ error: 'json' }, 400, env); }
    if (url.pathname === '/sync') {
      const sub = body.sub, ep = sub && sub.endpoint;
      if (!ep || !/^https:\/\//.test(ep) || !Array.isArray(body.reminders)) return out({ error: 'bad' }, 400, env);
      const k = 's:' + await hashEp(ep);
      const old = JSON.parse((await env.PUSH.get(k)) || '{}');
      const reminders = body.reminders.slice(0, 400).map(r => ({ id: String(r.id), at: +r.at, title: String(r.title).slice(0, 80), body: String(r.body).slice(0, 160) }));
      const ids = new Set(reminders.map(r => r.id));
      await env.PUSH.put(k, JSON.stringify({ sub, reminders, sent: (old.sent || []).filter(i => ids.has(i)) }), { expirationTtl: 40 * 86400 });
      const sent = new Set((old.sent || []).filter(i => ids.has(i)));
      const mine = Math.min(...reminders.filter(r => r.at > Date.now() - 6 * 3600e3 && !sent.has(r.id)).map(r => r.at));
      const nx = Number(await env.PUSH.get('next') || 0);
      if (isFinite(mine) && (!nx || mine < nx)) await env.PUSH.put('next', String(mine));
      return out({ ok: true, count: reminders.length }, 200, env);
    }
    if (url.pathname === '/unsync' && body.endpoint) {
      const h = await hashEp(body.endpoint);
      await env.PUSH.delete('s:' + h); await env.PUSH.delete('q:' + h);
      return out({ ok: true }, 200, env);
    }
    return out({ error: 'not found' }, 404, env);
  },
  async scheduled(_e, env) {
    const now = Date.now();
    const nx = Number(await env.PUSH.get('next') || 0);
    if (nx && nx > now) return; // لا شيء مستحق بعد
    let next = Infinity, cursor;
    do {
      const page = await env.PUSH.list({ prefix: 's:', cursor });
      for (const { name } of page.keys) {
        const rec = JSON.parse((await env.PUSH.get(name)) || 'null'); if (!rec) continue;
        const due = rec.reminders.filter(r => r.at <= now && r.at > now - 6 * 3600e3 && !rec.sent.includes(r.id));
        for (const r of rec.reminders) if (r.at > now && !rec.sent.includes(r.id)) next = Math.min(next, r.at);
        if (!due.length) continue;
        const h = name.slice(2), qk = 'q:' + h;
        const q = JSON.parse((await env.PUSH.get(qk)) || '[]').concat(due.map(({ id, title, body }) => ({ id, title, body })));
        await env.PUSH.put(qk, JSON.stringify(q), { expirationTtl: 3600 });
        rec.sent.push(...due.map(r => r.id));
        await env.PUSH.put(name, JSON.stringify(rec), { expirationTtl: 40 * 86400 });
        try {
          const r = await fetch(rec.sub.endpoint, { method: 'POST', headers: { TTL: '3600', Urgency: 'high', Authorization: await vapid(rec.sub.endpoint, env) } });
          if (r.status === 404 || r.status === 410) { await env.PUSH.delete(name); await env.PUSH.delete(qk); }
        } catch {}
      }
      cursor = page.list_complete ? undefined : page.cursor;
    } while (cursor);
    await env.PUSH.put('next', String(isFinite(next) ? next : 9007199254740991));
  }
};
