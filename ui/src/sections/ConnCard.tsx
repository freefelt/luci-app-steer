import { useEffect, useRef, useState } from 'preact/hooks'
import { Icon } from '../icons'
import { arr, bytes, kindLabel, outState, outTitle, pingHow, plural, str, sumBytes } from '../model'
import type { Live, NodePingResult, Obj } from '../rpc'
import { useStore } from '../store'
import { useNodes, variantCount, variantsText } from '../nodes'
import { SvcIco, State } from '../ui/kit'

/* Иконка подключения по типу/протоколу — как плитки сервисов ZM. */
const ICON: Record<string, [string, string]> = {
  vless: ['#5e72e4', 'VL'], hysteria2: ['#8b5cf6', 'HY'], trojan: ['#be123c', 'TJ'], shadowsocks: ['#0ea5e9', 'SS'], vmess: ['#6366f1', 'VM'],
  socks: ['#64748b', 'SO'], http: ['#64748b', 'HT'], awg: ['#88171a', 'WG'], interface: ['#475569', 'IF'],
  group: ['#0f766e', 'GR'], xsteer: ['#334155', 'XS'],
}
export function connIcon(o: Obj): [string, string] {
  const k = str(o.kind)
  return ICON[k === 'tunnel' ? str(o.protocol) : k] ?? ['#475569', k.slice(0, 2).toUpperCase()]
}

/* История скорости по выходам: берётся из накопленного роутером live.traffic.series (tmpfs,
 * живёт до перезагрузки) и дублируется в sessionStorage как запасной кэш, чтобы графики
 * не начинались с нуля при открытии страницы. */
type Sample = { at: number; down: number; up: number }
const SPARK_KEY = 'steer-ui:spark-v1'
const hist = new Map<string, Sample[]>()
const acc = new Map<string, { down: number; up: number }>()
const prevCh = new Map<string, { down: number; up: number }>()
let lastAt = 0
let restored = false
function restoreHist() {
  if (restored) return
  restored = true
  try {
    const raw = JSON.parse(sessionStorage.getItem(SPARK_KEY) || '{}') as Record<string, Sample[]>
    if (raw && typeof raw === 'object') {
      for (const [k, list] of Object.entries(raw)) {
        if (Array.isArray(list) && list.length) hist.set(k, list.slice(-40))
      }
    }
  } catch { /* приватный режим */ }
}
function saveHist() {
  try {
    const obj: Record<string, Sample[]> = {}
    for (const [k, list] of hist.entries()) if (list.length) obj[k] = list.slice(-40)
    sessionStorage.setItem(SPARK_KEY, JSON.stringify(obj))
  } catch { /* квота или приватный режим */ }
}
export function chain(out: string, live: Live | null): string[] {
  const outs = live?.status?.outputs ?? {}
  const seen: string[] = []
  let cur: string | undefined = out
  while (cur && !seen.includes(cur) && seen.length < 8) {
    seen.push(cur)
    const g: { selected?: string; active?: string; current?: string } | undefined = (outs[cur] as any)?.group
    cur = g ? (g.selected ?? g.active ?? g.current) : undefined
  }
  return seen
}
/** Байты выхода: сперва накопленные роутером до перезагрузки (live.traffic.outputs), иначе live.status. */
export function viaBytes(name: string, live: Live | null) {
  const persisted = live?.traffic?.outputs?.[name]
  if (persisted && typeof persisted.d === 'number' && typeof persisted.u === 'number') {
    return { down: persisted.d, up: persisted.u }
  }
  return sumBytes(live, (c) => c.out === name || !!c.out?.startsWith(name + '.') || chain(c.out, live).slice(1).includes(name)) ?? { down: 0, up: 0 }
}
function record(live: Live | null, names: string[]) {
  restoreHist()
  if (!live?.status || live.at === lastAt) return
  lastAt = live.at
  const serverSeries = live.traffic?.series
  if (serverSeries && typeof serverSeries === 'object') {
    for (const [k, rows] of Object.entries(serverSeries)) {
      if (!Array.isArray(rows) || !rows.length) continue
      const parsed = rows
        .filter((x): x is [number, number, number] => Array.isArray(x) && x.length >= 3)
        .map(([at, down, up]) => ({ at: Number(at), down: Math.max(0, Number(down)), up: Math.max(0, Number(up)) }))
        .slice(-40)
      if (parsed.length) hist.set(k, parsed)
    }
    saveHist()
    return
  }
  for (const c of live.status.channels ?? []) {
    const cur = { down: c.down_bytes ?? 0, up: c.bytes ?? 0 }
    const was = prevCh.get(c.name)
    prevCh.set(c.name, cur)
    if (!was) continue
    const d = { down: Math.max(0, cur.down - was.down), up: Math.max(0, cur.up - was.up) }
    const hit = new Set(chain(c.out, live))
    for (const n of names) if (!hit.has(n) && c.out?.startsWith(n + '.')) hit.add(n)
    for (const n of hit) { const a = acc.get(n) ?? { down: 0, up: 0 }; a.down += d.down; a.up += d.up; acc.set(n, a) }
  }
  for (const n of names) {
    const b = acc.get(n) ?? { down: 0, up: 0 }
    const h = hist.get(n) ?? []
    h.push({ at: live.at, ...b })
    if (h.length > 41) h.shift()
    hist.set(n, h)
  }
  saveHist()
}
function rates(name: string, live: Live | null) {
  restoreHist()
  const serverSeries = live?.traffic?.series?.[name]
  if (serverSeries && serverSeries.length) {
    const h = serverSeries.slice(-40)
    return h.map(([, down, up]) => ({ down: Math.max(0, down), up: Math.max(0, up) }))
  }
  const h = hist.get(name) ?? []
  if (!h.length) return []
  // Если в h уже записаны скорости (а не накопительные суммы), отдаём напрямую.
  if (h.length > 1 && h[h.length - 1].down < h[0].down) return h.map((p) => ({ down: p.down, up: p.up }))
  const r: { down: number; up: number }[] = []
  for (let i = 1; i < h.length; i++) {
    const dt = Math.max(1, h[i].at - h[i - 1].at)
    r.push({ down: Math.max(0, (h[i].down - h[i - 1].down) / dt), up: Math.max(0, (h[i].up - h[i - 1].up) / dt) })
  }
  return r
}
const rate = (n: number) => (n < 1 ? '0' : bytes(n)) + '/с'

/** Монотонный кубический сплайн (Fritsch–Carlson): плавная кривая без «звона» и уходов ниже нуля. */
export function smoothPath(pts: { x: number; y: number }[], baselineY?: number): string {
  const n = pts.length
  if (!n) return ''
  if (n === 1) return `M${pts[0].x.toFixed(1)},${pts[0].y.toFixed(1)}`
  const dx: number[] = []
  const m: number[] = []
  for (let i = 0; i < n - 1; i++) {
    const d = Math.max(1e-3, pts[i + 1].x - pts[i].x)
    dx.push(d)
    m.push((pts[i + 1].y - pts[i].y) / d)
  }
  const t: number[] = new Array(n).fill(0)
  t[0] = m[0]
  t[n - 1] = m[n - 2]
  for (let i = 1; i < n - 1; i++) {
    t[i] = m[i - 1] * m[i] <= 0 ? 0 : (m[i - 1] + m[i]) / 2
  }
  for (let i = 0; i < n - 1; i++) {
    if (Math.abs(m[i]) < 1e-6) { t[i] = 0; t[i + 1] = 0; continue }
    const a = t[i] / m[i], b = t[i + 1] / m[i], s = a * a + b * b
    if (s > 9) { const k = 3 / Math.sqrt(s); t[i] = k * a * m[i]; t[i + 1] = k * b * m[i] }
  }
  let d = `M${pts[0].x.toFixed(1)},${pts[0].y.toFixed(1)}`
  for (let i = 0; i < n - 1; i++) {
    const h = dx[i] / 3
    const c1x = pts[i].x + h
    const c2x = pts[i + 1].x - h
    let c1y = pts[i].y + t[i] * h
    let c2y = pts[i + 1].y - t[i + 1] * h
    if (baselineY !== undefined) {
      c1y = Math.min(baselineY, Math.max(1, c1y))
      c2y = Math.min(baselineY, Math.max(1, c2y))
    }
    d += ` C${c1x.toFixed(1)},${c1y.toFixed(1)} ${c2x.toFixed(1)},${c2y.toFixed(1)} ${pts[i + 1].x.toFixed(1)},${pts[i + 1].y.toFixed(1)}`
  }
  return d
}

const peakMap = new Map<string, number>()
type Pt = { down: number; up: number }
const SPARK_N = 40, SPARK_MS = 900
const sameRates = (a: Pt[], b: Pt[]) => a.length === b.length && a.every((p, i) => p.down === b[i].down && p.up === b[i].up)
const ease = (t: number) => (t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2)
const reduced = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches
/** Ряд ровно из SPARK_N точек: недостающие слева — нули. */
const padRates = (data: Pt[]) => { const s = data.slice(-SPARK_N); return [...Array(Math.max(0, SPARK_N - s.length)).fill({ down: 0, up: 0 }), ...s] as Pt[] }

/* Новая точка приходит раз в 10 с. Без анимации кривая перескакивала на шаг влево, а масштаб — на новую высоту.
 * Теперь при новой точке график за SPARK_MS плавно съезжает на шаг (рисуется ряд с ушедшей точкой слева),
 * а масштаб по высоте и значения при полной замене ряда переходят от старых к новым. */
function useSparkTween(id: string, data: Pt[]) {
  const target = padRates(data)
  const st = useRef<{ from: Pt[]; to: Pt[]; fromMax: number; toMax: number; shift: boolean; t0: number } | null>(null)
  const [, tick] = useState(0)
  const cur = st.current
  // Всё пересчитываем только на новом ряде, не на каждом кадре: иначе затухание масштаба шло покадрово
  // и само перезапускало анимацию без конца.
  if (!cur || !sameRates(cur.to, target)) {
    const rawMax = Math.max(1, ...target.map((p) => p.down), ...target.map((p) => p.up))
    const prevPeak = peakMap.get(id) ?? rawMax
    const max = rawMax >= prevPeak ? rawMax : Math.max(rawMax, prevPeak * 0.85)
    peakMap.set(id, max)
    if (!cur || reduced()) st.current = { from: target, to: target, fromMax: max, toMax: max, shift: false, t0: 0 }
    else {
      const p = cur.t0 ? Math.min(1, (performance.now() - cur.t0) / SPARK_MS) : 1
      const shown = cur.shift && p < 1 ? cur.to : cur.from.map((a, i) => ({ down: a.down + (cur.to[i].down - a.down) * ease(p), up: a.up + (cur.to[i].up - a.up) * ease(p) }))
      const shownMax = cur.fromMax + (cur.toMax - cur.fromMax) * ease(p)
      // Сдвиг на точку ищем по настоящим точкам ряда, без нулей слева: окно роутера бывает короче SPARK_N.
      const real = Math.min(data.length, SPARK_N) - 1
      const shift = real >= 2 && sameRates(shown.slice(1).slice(-real), target.slice(0, -1).slice(-real)) && !sameRates(shown, target)
      st.current = { from: shown, to: target, fromMax: shownMax, toMax: max, shift, t0: performance.now() }
    }
  }
  const now = st.current!
  const running = now.t0 > 0 && performance.now() - now.t0 < SPARK_MS
  useEffect(() => {
    if (!running) return
    let raf = requestAnimationFrame(function step() {
      tick((x) => x + 1)
      if (st.current && performance.now() - st.current.t0 < SPARK_MS) raf = requestAnimationFrame(step)
    })
    return () => cancelAnimationFrame(raf)
  }, [now.t0, running])
  const p = now.t0 ? ease(Math.min(1, (performance.now() - now.t0) / SPARK_MS)) : 1
  const scale = now.fromMax + (now.toMax - now.fromMax) * p
  // Сдвиг: ряд из ушедшей слева точки и нового ряда, смещённый на долю шага; иначе — переход значений.
  if (now.shift && p < 1) return { pts: [now.from[0], ...now.to], offset: p, max: scale, last: now.to[now.to.length - 1] }
  const pts = now.from.map((a, i) => ({ down: a.down + (now.to[i].down - a.down) * p, up: a.up + (now.to[i].up - a.up) * p }))
  return { pts, offset: 0, max: scale, last: now.to[now.to.length - 1] }
}

function Spark({ id, data, tone }: { id: string; data: Pt[]; tone: string }) {
  const W = 200, H = 32, n = SPARK_N, base = H - 2
  const { pts, offset, max, last: lastRate } = useSparkTween(id, data)
  const step = W / (n - 1)
  // При сдвиге в ряду n+1 точка: при offset=0 картинка совпадает со старым рядом, новая точка — за правым краем;
  // к offset=1 всё уезжает на шаг влево, ушедшая точка — за левый край.
  const shifting = pts.length > n
  const mapPts = (k: 'down' | 'up') => pts.map((p, i) => ({
    x: (i - (shifting ? offset : 0)) * step,
    y: base - (Math.max(0, p[k]) / max) * (H - 6),
  }))
  const downPts = mapPts('down')
  const upPts = mapPts('up')
  const downPath = smoothPath(downPts, base)
  const upPath = smoothPath(upPts, base)
  const end = downPts[downPts.length - 1]
  const areaPath = `${downPath} L${end.x.toFixed(1)},${base} L${downPts[0].x.toFixed(1)},${base} Z`
  // Точка «сейчас» — на кривой у правого края: при сдвиге между последней видимой и входящей точкой.
  const prev = downPts[downPts.length - 2]
  const last = shifting && prev ? { x: W, y: prev.y + (end.y - prev.y) * offset } : end
  const hasNow = (lastRate?.down ?? 0) >= 1
  const color = tone === 'bad' ? 'var(--an-danger)' : 'var(--an-accent)'
  const gid = `sr-sp-${id.replace(/[^a-zA-Z0-9_-]/g, '_')}`
  return (
    <svg class="sr-spark" viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" aria-hidden="true">
      <defs>
        <linearGradient id={gid} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color={color} stop-opacity="0.28" />
          <stop offset="100%" stop-color={color} stop-opacity="0.01" />
        </linearGradient>
      </defs>
      <path d={areaPath} fill={`url(#${gid})`} />
      <path d={upPath} fill="none" stroke="var(--an-text-muted)" stroke-width="1" stroke-linecap="round" stroke-linejoin="round" opacity=".45" vector-effect="non-scaling-stroke" />
      <path d={downPath} fill="none" stroke={color} stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" vector-effect="non-scaling-stroke" />
      {hasNow && last && <circle cx={last.x.toFixed(1)} cy={last.y.toFixed(1)} r="2.2" fill={color} />}
    </svg>
  )
}

/* IP выхода — что видят сайты. Ядро (work/231-steerui) отдаёт: exit_ip (interface/awg/xsteer), geo_ip (узел подписки),
   exits[] (пул подписки: по IP на задействованный узел), у WARP — geo.ip членов; у группы — IP выбранного члена. */
type Exit = { ip: string; cc?: string; node?: string | number }
export function exitsOf(name: string, live: Live | null, seen = new Set<string>()): Exit[] {
  if (seen.has(name)) return []
  seen.add(name)
  const s = (live?.status?.outputs?.[name] ?? {}) as Record<string, any>
  const out: Exit[] = []
  for (const e of (Array.isArray(s.exits) ? s.exits : [])) if (e?.ip) out.push({ ip: String(e.ip), cc: e.cc, node: e.node })
  if (!out.length) {
    const ip = s.exit_ip ?? s.geo_ip ?? s.geo?.ip
    if (ip) out.push({ ip: String(ip), cc: s.exit_cc ?? s.geo_cc ?? s.geo?.seen_country })
  }
  if (!out.length && Array.isArray(s.plugin?.state?.members))
    for (const m of s.plugin.state.members) if (m?.geo?.ip) out.push({ ip: String(m.geo.ip), cc: m.geo.seen_country, node: m.member })
  if (!out.length && s.group?.selected) out.push(...exitsOf(String(s.group.selected), live, seen))
  return out
}

const EYE_KEY = 'steer-ui:show-ip'
function ExitIp({ name, live }: { name: string; live: Live | null }) {
  const [show, setShow] = useState(() => { try { return sessionStorage.getItem(EYE_KEY) === '1' } catch { return false } })
  useEffect(() => { const f = () => { try { setShow(sessionStorage.getItem(EYE_KEY) === '1') } catch { setShow(false) } }; window.addEventListener(EYE_KEY, f); return () => window.removeEventListener(EYE_KEY, f) }, [])
  const ex = exitsOf(name, live)
  if (!ex.length) return null
  const toggle = (e: Event) => { e.stopPropagation(); const v = !show; setShow(v); try { sessionStorage.setItem(EYE_KEY, v ? '1' : '0') } catch { /* приватный режим */ } window.dispatchEvent(new Event(EYE_KEY)) }
  const all = ex.map((x) => `${x.ip}${x.cc ? ` (${x.cc})` : ''}`).join('\n')
  return (
    <span class="sr-exit-ip sr-above" title={show ? `IP выхода:\n${all}` : 'Показать IP выхода'}>
      <span class="sr-mono">{show ? ex[0].ip : '•••.•••.•••.•••'}</span>
      {ex.length > 1 && <span class="sr-muted">+{ex.length - 1}</span>}
      <button type="button" class="sr-eye" aria-label={show ? 'Скрыть IP выхода' : 'Показать IP выхода'} aria-pressed={show} onClick={toggle}>
        <Icon name={show ? 'eyeOff' : 'eye'} size={13} />
      </button>
    </span>
  )
}

/** Строка «что внутри»: короткие факты из спеки по типу. */
function facts(name: string, o: Obj, live: Live | null): string[] {
  const k = str(o.kind)
  const s = live?.status?.outputs?.[name] ?? {}
  const f: string[] = []
  if (k === 'tunnel') {
    const act = Number(o.active ?? 1)
    if (!str(o.subscription)) f.push('узел')
    if (act > 1) f.push(`пул из ${act} ${plural(act, 'узла', 'узлов', 'узлов')}`)
    if (o.by) f.push(({ site: 'по сайтам', site_client: 'по сайту и устройству' } as Record<string, string>)[str(o.by)] ?? str(o.by))
  }
  if (k === 'xsteer') {
    if (o.transport) f.push(str(o.transport) === 'auto' ? 'Авто' : str(o.transport).toUpperCase())
    else if (o.stream) f.push('Поток TCP')
    if (o.fixed_endpoint) f.push('Узел закреплён')
  }
  if (k === 'group') f.push(({ order: 'резерв', latency: 'быстрейший', balance: 'баланс', manual: 'вручную' } as Record<string, string>)[str(o.pick) || 'order'] ?? '', arr(o.members).join(' → '))
  if (k === 'interface') f.push(str(o.device))
  if (k === 'awg') {
    const file = str(o.conf).replace(/^awg\//, '')
    if (!/^az-[a-f0-9]{32}\.conf$/.test(file)) f.push(file)
  }
  if (o.over) f.push(`через ${str(o.over)}`)
  if (s.node) f.push(String(s.node))
  return f.filter(Boolean)
}

/** Бейдж «N вариантов» у подписки: сколько узлов из неё можно выбрать в правилах. */
export function VariantsBadge({ name, o }: { name: string; o: Obj }) {
  const st = useStore()
  const pending = !!st.files[str(o.subscription) || `sub/${name}`]
  const n = variantCount(useNodes(name, !!str(o.subscription) && !pending))
  return n === null ? null : <span class="sr-badge sr-variants-badge" title="Узлы подписки — их выбирают в правилах, в «Куда»">{variantsText(n)}</span>
}

export const rttTone = (rtt: number | null | undefined, ok?: boolean) =>
  ok === false || rtt == null ? 'bad' : rtt < 100 ? 'ok' : rtt <= 250 ? 'warn' : 'bad'

export function ConnCard({ name, o, live, used, names, ping, onOpen }: { name: string; o: Obj; live: Live | null; used: number; names: string[]; ping?: NodePingResult; onOpen: () => void }) {
  record(live, names)
  const s = outState(name, o, live)
  const b = viaBytes(name, live)
  const r = rates(name, live)
  const now = r[r.length - 1] ?? { down: 0, up: 0 }
  const st = live?.status?.outputs?.[name] ?? {}
  const rtt = (ping ? ping.rtt_ms : (st.rtt_ms ?? st.latency_ms)) as number | null | undefined
  const showGraph = r.some((x) => x.down >= 1 || x.up >= 1) || (b.down + b.up) > 0
  const endpoint = str(st.endpoint as string) || (o.kind === 'xsteer' && str(o.node)) || str(o.device) || (str(o.subscription) ? str(o.subscription).replace(/^sub\//, '').replace(/^az-[a-f0-9]{32}\.sub$/, 'AmneziaVPN') : '')
  const [color, mark] = connIcon(o)
  return (
    <div class={`sr-tile sr-conn2${s.tone === 'bad' ? ' is-bad' : ''}`}>
      <button type="button" class="sr-open" aria-label={`Настроить: ${name}`} onClick={onOpen} />
      <div class="sr-conn2-head">
        <SvcIco color={color} mark={mark} />
        <div class="sr-conn2-id">
          <div class="sr-tile-name">{outTitle(name, o)}</div>
          <div class="sr-tile-sub">{endpoint || ' '}</div>
        </div>
        <div class="sr-conn2-side">
          <span class="sr-badge">{kindLabel(o)}</span>
          <ExitIp name={name} live={live} />
        </div>
      </div>
      <div class="sr-conn2-facts">{str(o.kind) === 'tunnel' && <VariantsBadge name={name} o={o} />}{facts(name, o, live).map((x) => <span key={x}>{x}</span>)}</div>
      <div class="sr-conn2-traffic">
        {showGraph ? <>
          <Spark id={name} data={r} tone={s.tone} />
          <div class="sr-conn2-rate">
            <span>↓ <b>{rate(now.down)}</b></span>
            <span class="sr-muted">↑ {rate(now.up)}</span>
          </div>
        </> : <span class="sr-conn2-idle">нет трафика</span>}
      </div>
      <div class="sr-tile-foot">
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
          <State tone={s.tone} text={rtt ? `${s.text} · ${rtt} мс` : s.text} />
          {ping && (
            <span class={`sr-rtt ${rttTone(ping.rtt_ms, ping.ok)}`} title={pingHow(ping.method)}>
              {ping.ok && ping.rtt_ms != null ? `${ping.method === 'server' ? 'сервер ' : ''}${ping.rtt_ms} мс` : ping.method === 'down' ? 'не поднят' : 'таймаут'}
            </span>
          )}
        </span>
        <span>{bytes(b.down + b.up)} · {used ? `правил: ${used}` : 'не используется'}</span>
      </div>
    </div>
  )
}
