// Отправка push-уведомлений роутеров SteerKA на телефоны. Роутер шлёт подписку устройства и событие
// (вид и число), функция шифрует его для службы push и подписывает ключом VAPID проекта.
// Ключи — в скрытых переменных: VAPID_PUBLIC, VAPID_PRIVATE. GET отдаёт публичный ключ приложению.
// Открытый вход: отправить можно только на подписку, которую знаешь (её знает лишь роутер), и только
// в службы push браузеров; частота ограничена.
import { timingSafeEqual } from 'node:crypto'
import * as webpush from 'web-push'

const PUBLIC = process.env.VAPID_PUBLIC || ''
const PRIVATE = process.env.VAPID_PRIVATE || ''
const SUBJECT = process.env.VAPID_SUBJECT || 'https://remote.steerui.click'
const PUSH_SECRET = process.env.PUSH_SECRET || ''
const HOSTS = /^(fcm\.googleapis\.com|updates\.push\.services\.mozilla\.com|web\.push\.apple\.com|[a-z0-9-]+\.push\.apple\.com|[a-z0-9-]+\.notify\.windows\.com)$/
const KINDS = new Set(['core', 'core_up', 'down', 'up', 'update', 'test'])
const B64U = /^[A-Za-z0-9_-]+$/
const PER_HOUR = 30
const PER_IP_HOUR = 120
const seen = new Map()
const seenIp = new Map()

if (PUBLIC && PRIVATE) webpush.setVapidDetails(SUBJECT, PUBLIC, PRIVATE)

function json(res, code, body) {
  res.statusCode = code
  res.setHeader('Content-Type', 'application/json; charset=utf-8')
  res.setHeader('Cache-Control', code === 200 && body.key ? 'public, max-age=3600' : 'no-store')
  res.end(JSON.stringify(body))
}

export function check(b) {
  const s = b?.sub, m = b?.msg
  if (typeof s?.endpoint !== 'string' || s.endpoint.length > 1024) return 'endpoint'
  let u
  try { u = new URL(s.endpoint) } catch { return 'endpoint' }
  if (u.protocol !== 'https:' || u.port || !HOSTS.test(u.hostname)) return 'endpoint'
  if (typeof s.keys?.p256dh !== 'string' || !B64U.test(s.keys.p256dh) || s.keys.p256dh.length !== 87) return 'keys'
  if (typeof s.keys?.auth !== 'string' || !B64U.test(s.keys.auth) || s.keys.auth.length !== 22) return 'keys'
  if (typeof m?.d !== 'string' || !/^[0-9a-f]{16}$/.test(m.d) || !KINDS.has(m.k)) return 'msg'
  if (m.n !== undefined && !(Number.isInteger(m.n) && m.n >= 0 && m.n <= 1000)) return 'msg'
  return ''
}

function clientIP(req) {
  const real = String(req.headers['x-real-ip'] || '').trim()
  if (real) return real
  const fwd = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim()
  return fwd || req.socket?.remoteAddress || ''
}

function authOk(req) {
  if (!PUSH_SECRET) return true
  const got = Buffer.from(String(req.headers['x-steer-push'] || ''))
  const want = Buffer.from(PUSH_SECRET)
  return got.length === want.length && timingSafeEqual(got, want)
}

function allowKey(map, key, limit, now = Date.now()) {
  const hour = Math.floor(now / 3600000)
  const r = map.get(key)
  if (!r || r.hour !== hour) { if (map.size > 10000) map.clear(); map.set(key, { hour, n: 1 }); return true }
  return ++r.n <= limit
}

export function allow(endpoint, now = Date.now()) {
  return allowKey(seen, endpoint, PER_HOUR, now)
}

function allowIp(ip, now = Date.now()) {
  return !ip || allowKey(seenIp, ip, PER_IP_HOUR, now)
}

async function body(req) {
  let size = 0
  const parts = []
  for await (const c of req) { size += c.length; if (size > 8192) throw new Error('size'); parts.push(c) }
  return JSON.parse(Buffer.concat(parts).toString('utf8'))
}

export default async function handler(req, res) {
  if (!PUBLIC || !PRIVATE) return json(res, 503, { ok: false, error: 'vapid' })
  if (req.method === 'GET') return json(res, 200, { ok: true, key: PUBLIC })
  if (req.method !== 'POST') return json(res, 405, { ok: false })
  if (!authOk(req)) return json(res, 403, { ok: false, error: 'auth' })
  if (!allowIp(clientIP(req))) return json(res, 429, { ok: false, error: 'rate' })
  let b
  try { b = await body(req) } catch { return json(res, 400, { ok: false, error: 'json' }) }
  const bad = check(b)
  if (bad) return json(res, 400, { ok: false, error: bad })
  if (!allow(b.sub.endpoint)) return json(res, 429, { ok: false, error: 'rate' })
  const msg = { d: b.msg.d, k: b.msg.k, ...(b.msg.n !== undefined ? { n: b.msg.n } : {}) }
  try {
    await webpush.sendNotification({ endpoint: b.sub.endpoint, keys: b.sub.keys }, JSON.stringify(msg),
      { TTL: 6 * 3600, urgency: b.msg.k === 'update' ? 'low' : 'normal', topic: `${b.msg.k === 'up' ? 'down' : b.msg.k === 'core_up' ? 'core' : b.msg.k}` })
    return json(res, 200, { ok: true })
  } catch (e) {
    const code = e?.statusCode
    if (code === 404 || code === 410) return json(res, 200, { ok: false, gone: true })
    return json(res, 502, { ok: false, error: 'push', status: code || 0 })
  }
}
