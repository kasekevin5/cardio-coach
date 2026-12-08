// Cardio Coach alert server.
// The app sends the workout's upcoming warnings here when you leave it; this server pushes each one
// to the phone at the right second. When you come back to the app it cancels the rest.
// GET  /key       -> this server's public push key (made on first use, kept in storage)
// POST /schedule  {sub, alerts:[{at, title, body}]}   (replaces anything already scheduled)
// POST /cancel    {sub}
// POST /test      {sub}  -> one alert in 8 seconds
import { DurableObject } from 'cloudflare:workers';

const CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'GET, POST, OPTIONS', 'Access-Control-Allow-Headers': 'Content-Type' };
const json = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { 'Content-Type': 'application/json', ...CORS } });

export default {
  async fetch(req, env) {
    if (req.method === 'OPTIONS') return new Response(null, { headers: CORS });
    const path = new URL(req.url).pathname.replace(/\/+$/, '') || '/';
    const keys = env.ALERTS.get(env.ALERTS.idFromName('vapid'));
    if (path === '/' ) return json({ ok: true, app: 'cardio-coach-alerts' });
    if (path === '/key' && req.method === 'GET') return json({ ok: true, key: await keys.publicKey() });
    if (req.method !== 'POST' || !['/schedule', '/cancel', '/test'].includes(path)) return json({ ok: false, error: 'not found' }, 404);
    let body;
    try { body = JSON.parse(await req.text()); } catch { return json({ ok: false, error: 'bad request' }, 400); }
    const sub = body && body.sub;
    if (!validSub(sub)) return json({ ok: false, error: 'bad subscription' }, 400);
    const stub = env.ALERTS.get(env.ALERTS.idFromName('sub:' + sub.endpoint));
    if (path === '/cancel') { await stub.cancel(); return json({ ok: true }); }
    const now = Date.now();
    const alerts = path === '/test'
      ? [{ at: now + 8000, title: 'Cardio Coach test', body: 'Alerts work. This is how a 30-second heads-up will look.' }]
      : (Array.isArray(body.alerts) ? body.alerts : []).slice(0, 200)
          .filter(a => a && Number.isFinite(a.at) && a.at > now - 5000 && a.at < now + 3 * 3600e3)
          .map(a => ({ at: a.at, title: String(a.title || 'Cardio Coach').slice(0, 80), body: String(a.body || '').slice(0, 200) }));
    await stub.schedule(sub, alerts);
    return json({ ok: true, count: alerts.length });
  },
};

function validSub(s) {
  try {
    const u = new URL(s.endpoint);
    return u.protocol === 'https:' && typeof s.keys.p256dh === 'string' && typeof s.keys.auth === 'string';
  } catch { return false; }
}

export class Alerts extends DurableObject {
  // --- the one "vapid" instance keeps the server's key pair ---
  async vapid() {
    let v = await this.ctx.storage.get('vapid');
    if (!v) {
      const kp = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
      v = { jwk: await crypto.subtle.exportKey('jwk', kp.privateKey), pub: b64u(await crypto.subtle.exportKey('raw', kp.publicKey)) };
      await this.ctx.storage.put('vapid', v);
    }
    return v;
  }
  async publicKey() { return (await this.vapid()).pub; }

  // --- one instance per phone subscription keeps its alert list ---
  async schedule(sub, alerts) {
    alerts.sort((a, b) => a.at - b.at);
    await this.ctx.storage.put({ sub, alerts });
    if (alerts.length) await this.ctx.storage.setAlarm(Math.max(Date.now(), alerts[0].at));
    else await this.ctx.storage.deleteAlarm();
  }
  async cancel() { await this.ctx.storage.put('alerts', []); await this.ctx.storage.deleteAlarm(); }
  async alarm() {
    const sub = await this.ctx.storage.get('sub');
    let alerts = (await this.ctx.storage.get('alerts')) || [];
    const now = Date.now();
    const due = alerts.filter(a => a.at <= now + 300);
    alerts = alerts.filter(a => a.at > now + 300);
    await this.ctx.storage.put('alerts', alerts);
    if (alerts.length) await this.ctx.storage.setAlarm(alerts[0].at);
    // only the newest due alert matters; anything over 20 s late is stale
    const send = due.filter(a => now - a.at < 20000).pop();
    if (send && sub) {
      const v = await this.env.ALERTS.get(this.env.ALERTS.idFromName('vapid')).vapid();
      const r = await sendPush(sub, JSON.stringify({ title: send.title, body: send.body }), v);
      if (r.status === 404 || r.status === 410) await this.cancel(); // phone unsubscribed
    }
  }
}

// ---------- Web Push (RFC 8291 encryption + RFC 8292 VAPID) ----------
const enc = new TextEncoder();
const b64u = buf => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const unb64u = s => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4)), c => c.charCodeAt(0));
const cat = (...a) => { const o = new Uint8Array(a.reduce((n, x) => n + x.length, 0)); let i = 0; a.forEach(x => { o.set(x, i); i += x.length; }); return o; };
async function hmac(key, data) {
  const k = await crypto.subtle.importKey('raw', key, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return new Uint8Array(await crypto.subtle.sign('HMAC', k, data));
}

export async function encrypt(payload, p256dh, auth) {
  const ua = unb64u(p256dh), secret = unb64u(auth);
  const as = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
  const asPub = new Uint8Array(await crypto.subtle.exportKey('raw', as.publicKey));
  const uaKey = await crypto.subtle.importKey('raw', ua, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  const ecdh = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: uaKey }, as.privateKey, 256));
  const ikm = await hmac(await hmac(secret, ecdh), cat(enc.encode('WebPush: info\0'), ua, asPub, new Uint8Array([1])));
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const prk = await hmac(salt, ikm);
  const cek = (await hmac(prk, cat(enc.encode('Content-Encoding: aes128gcm\0'), new Uint8Array([1])))).slice(0, 16);
  const nonce = (await hmac(prk, cat(enc.encode('Content-Encoding: nonce\0'), new Uint8Array([1])))).slice(0, 12);
  const key = await crypto.subtle.importKey('raw', cek, 'AES-GCM', false, ['encrypt']);
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce }, key, cat(enc.encode(payload), new Uint8Array([2]))));
  return cat(salt, new Uint8Array([0, 0, 16, 0]), new Uint8Array([65]), asPub, ct);
}

export async function vapidHeader(endpoint, v) {
  const aud = new URL(endpoint).origin;
  const head = b64u(enc.encode(JSON.stringify({ typ: 'JWT', alg: 'ES256' })));
  const claims = b64u(enc.encode(JSON.stringify({ aud, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: 'https://kasekevin5.github.io/cardio-coach/' })));
  const key = await crypto.subtle.importKey('jwk', v.jwk, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, enc.encode(`${head}.${claims}`));
  return `vapid t=${head}.${claims}.${b64u(sig)}, k=${v.pub}`;
}

export async function sendPush(sub, payload, v) {
  const body = await encrypt(payload, sub.keys.p256dh, sub.keys.auth);
  return fetch(sub.endpoint, { method: 'POST', body, headers: {
    Authorization: await vapidHeader(sub.endpoint, v), TTL: '30', Urgency: 'high',
    'Content-Encoding': 'aes128gcm', 'Content-Type': 'application/octet-stream' } });
}
