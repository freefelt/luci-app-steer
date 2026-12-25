// Ретранслятор удалённого доступа SteerKA на Vercel: браузер знает только имя входа
// (remote.steerui.click), а с нодами xsteer говорит эта функция. Через неё идут только
// зашифрованные кадры Noise между телефоном и роутером — ключей здесь нет.
// Адреса нод и общий секрет — в скрытых переменных проекта:
//   STEER_NODES        — адреса нод через запятую (IP или имя, можно с :порт)
//   STEER_RELAY_SECRET — секрет XNODE_REMOTE_RELAY_SECRET нод
//   STEER_NODE_HOST    — имя входа, которое ждёт нода (по умолчанию remote.steerui.click)
// Функция живёт ограниченное время: браузер переподключается сам.
import http from 'node:http'
import { WebSocket, WebSocketServer } from 'ws'

const NODES = (process.env.STEER_NODES || '').split(/[\s,]+/).filter(Boolean)
const SECRET = process.env.STEER_RELAY_SECRET || ''
const HOST = process.env.STEER_NODE_HOST || 'remote.steerui.click'
const PATH = '/r/ws'
const PAYLOAD = 1 << 20
const QUEUE = 1 << 20
const BUFFERED = 8 << 20
const DIAL_MS = 5000

const server = http.createServer((req, res) => {
  res.writeHead(426, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' })
  res.end('WebSocket only\n')
})
const wss = new WebSocketServer({ server, maxPayload: PAYLOAD, perMessageDeflate: false })

function clientIP(req) {
  const real = String(req.headers['x-real-ip'] || '').trim()
  if (real) return real
  const fwd = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim()
  return fwd || req.socket.remoteAddress || ''
}

function shuffled(a) {
  const b = a.slice()
  for (let i = b.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1))
    ;[b[i], b[j]] = [b[j], b[i]]
  }
  return b
}

// Код закрытия, который можно переслать дальше: служебные 1005/1006/1015 так не передаются.
function closeCode(code) {
  return (code >= 3000 && code <= 4999) || [1000, 1001, 1008, 1009, 1011, 1013].includes(code) ? code : 1011
}

function dial(node, ip) {
  return new Promise((resolve, reject) => {
    const url = /^wss?:\/\//.test(node) ? node : `wss://${node}${PATH}`
    const up = new WebSocket(url, {
      headers: { Host: HOST, 'X-Steer-Relay': SECRET, 'X-Steer-Client': ip },
      maxPayload: PAYLOAD,
      perMessageDeflate: false,
      handshakeTimeout: DIAL_MS,
    })
    const fail = (e) => { up.terminate(); reject(e) }
    up.once('open', () => { up.off('error', fail); resolve(up) })
    up.once('error', fail)
    up.once('unexpected-response', (_req, res) => fail(new Error(`HTTP ${res.statusCode}`)))
  })
}

async function upstream(ip) {
  let last
  for (const node of shuffled(NODES)) {
    try { return await dial(node, ip) } catch (e) { last = e }
  }
  throw last || new Error('нет нод')
}

wss.on('connection', (down, req) => {
  const url = new URL(req.url || '/', 'http://x')
  if (!SECRET || !NODES.length || (url.pathname !== PATH && url.pathname !== '/api/ws')) {
    down.close(1011)
    return
  }
  let up = null, queued = [], size = 0, done = false
  const finish = (code) => {
    if (done) return
    done = true
    queued = []
    if (down.readyState === WebSocket.OPEN) down.close(closeCode(code))
    else down.terminate()
    if (up) {
      if (up.readyState === WebSocket.OPEN) up.close(closeCode(code))
      else up.terminate()
    }
  }
  const send = (to, data, binary) => {
    if (to.bufferedAmount > BUFFERED) return finish(1013)
    to.send(data, { binary })
  }
  down.on('message', (data, binary) => {
    if (up) return send(up, data, binary)
    size += data.length
    if (size > QUEUE) return finish(1009)
    queued.push([data, binary])
  })
  down.on('close', (code) => finish(code))
  down.on('error', () => finish(1011))
  upstream(clientIP(req)).then((u) => {
    if (done) { u.terminate(); return }
    up = u
    for (const [data, binary] of queued) send(up, data, binary)
    queued = []
    up.on('message', (data, binary) => send(down, data, binary))
    up.on('close', (code) => finish(code))
    up.on('error', () => finish(1011))
  }, () => finish(1013))
})

export default server
