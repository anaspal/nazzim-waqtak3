// Cloudflare Worker — username reservation.
// Bindings: KV namespace USERNAMES. Optional vars: ALLOWED_ORIGIN (e.g. https://anaspal.github.io),
// TELEGRAM_BOT_TOKEN, TELEGRAM_CHAT_ID (set as Secrets, never in code).
// Note: KV is eventually consistent, so two simultaneous requests for the same name could both pass.
// For strict uniqueness use a Durable Object instead.
const json = (data, status, origin) => new Response(JSON.stringify(data), {
  status,
  headers: {
    'content-type': 'application/json; charset=utf-8',
    'access-control-allow-origin': origin || '*',
    'access-control-allow-methods': 'POST, OPTIONS',
    'access-control-allow-headers': 'content-type',
    'vary': 'origin'
  }
});

export default {
  async fetch(request, env) {
    const reqOrigin = request.headers.get('origin') || '';
    const allowed = env.ALLOWED_ORIGIN || '';
    const origin = !allowed ? '*' : (reqOrigin === allowed ? allowed : 'null');
    if (request.method === 'OPTIONS') return json({}, 204, origin);
    if (request.method !== 'POST') return json({ available: false, message: 'POST only' }, 405, origin);
    if (allowed && reqOrigin !== allowed) return json({ available: false, message: 'غير مسموح' }, 403, origin);
    try {
      // simple rate limit: 10 requests / minute / IP
      const ip = request.headers.get('cf-connecting-ip') || 'unknown';
      const rlKey = `rl:${ip}:${Math.floor(Date.now() / 60000)}`;
      const count = parseInt((await env.USERNAMES.get(rlKey)) || '0', 10);
      if (count >= 10) return json({ available: false, message: 'محاولات كثيرة، حاول بعد دقيقة' }, 429, origin);
      await env.USERNAMES.put(rlKey, String(count + 1), { expirationTtl: 120 });

      const text = await request.text();
      if (text.length > 512) return json({ available: false, message: 'طلب كبير' }, 413, origin);
      const { username } = JSON.parse(text || '{}');
      const u = String(username || '').trim().toLowerCase();
      if (!/^[a-z0-9_.-]{3,20}$/.test(u)) return json({ available: false, message: 'اسم مستخدم غير صالح' }, 400, origin);

      const key = `username:${u}`;
      if (await env.USERNAMES.get(key)) return json({ available: false, message: 'اسم المستخدم مستخدم، اختر اسمًا آخر' }, 409, origin);
      await env.USERNAMES.put(key, JSON.stringify({ username: u, createdAt: new Date().toISOString() }));

      if (env.TELEGRAM_BOT_TOKEN && env.TELEGRAM_CHAT_ID) {
        await fetch(`https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/sendMessage`, {
          method: 'POST', headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ chat_id: env.TELEGRAM_CHAT_ID, text: `Username reserved: ${u}` })
        }).catch(() => {});
      }
      return json({ available: true }, 201, origin);
    } catch (e) {
      return json({ available: false, message: 'تعذر التحقق من الحجز' }, 500, origin);
    }
  }
};
