import { useEffect, useRef, useState } from 'preact/hooks'
import { Icon } from '../icons'
import { addFile, canWrite, edit, useStore } from '../store'
import { ago, arr, bytes, str } from '../model'
import { rpc, type Obj, errText } from '../rpc'
import { Block, Btn, Dot, Field, Group, Row, Seg, Switch, askConfirm } from '../ui/kit'
import { rulesUsing } from '../route'
import { useJobPoll } from '../ui/tasks'
import { generateQuicI1, MASK_DOMAINS } from '../quicI1'
import { AWG30_PARAMETERS, AWG_JUNK_PRESETS, randomAwg30Ranges } from '../warpGen'

/* Туннели WARP (suwarpN) — AmneziaWG через netifd.
   Роутер сам получает ключи и разведывает точки входа; панель объединяет все туннели WARP,
   свой конфиг и сгенерированный профиль в одну группу «WARP». */
export const ZM_GROUP = 'WARP'
export const LEGACY_ZM_GROUP = 'warp-zm'
export const ZM_OWN = 'suwarp-own'
export const LEGACY_ZM_OWN = 'warp-zm-own'
export const WARP_GEN_OUT = 'warp-gen'
const zmOut = (n: number) => `suwarp${n}`
const ownConf = `awg/${ZM_OWN}.conf`

export type ZmI1Mode = 'auto' | 'quic' | 'quic2' | 'dns' | 'stun' | 'sip' | 'sip_call' | 'icloud' | 'custom' | 'none'
export type ZmScanMode = 'fast' | 'normal' | 'deep'

export interface ZmConfig {
  mtu: number
  keepalive: number
  ipv6: boolean
  jc: number
  jmin: number
  jmax: number
  s1: number
  s2: number
  s3: number
  s4: number
  h1: number
  h2: number
  h3: number
  h4: number
  i1_mode: ZmI1Mode
  i1_host: string
  i1_custom: string
  no_santa: boolean
  scan_mode: ZmScanMode
  ping_count: number
  port: number
  targets: string
  include_colos: string
  exclude_colos: string
  include_countries: string
  exclude_countries: string
  auto_junk: boolean
  random_trailers: boolean
  disable_cookies: boolean
  sweep_ports: boolean
  ping_target: string
  max_rtt: number
  max_loss: number
  awg30: boolean
  cpa: string
  rekey_after: string
  rekey_timeout: string
  reject_after: string
  keepalive_timeout: string
  max_handshake: string
}

export interface ZmScanItem {
  endpoint: string
  colo: string
  city?: string
  country?: string
  seen?: string
  rtt_ms: number | null
  loss: number | null
  jitter_ms?: number | null
  status: 'ok' | 'slow' | 'high_loss' | 'same' | 'notls' | 'ping_only' | 'excluded' | 'torn' | string
}

type Tunnel = {
  n: number
  device: string
  endpoint?: string
  colo?: string
  city?: string
  country?: string
  seen_country?: string
  rtt_ms?: number | null
  loss?: number | null
  jitter_ms?: number | null
  up?: boolean
  handshake_age_s?: number | null
  rx_bytes?: number
  tx_bytes?: number
}

export type ZmDead = {
  n: number
  device: string
  since: number
  tries: number
  last: number
  why: string
}

export type ZmStatus = {
  keys?: number
  awg_v3?: boolean
  awg_v30?: boolean
  tunnels?: Tunnel[]
  job?: string | null
  config?: Partial<ZmConfig>
  scan?: { at: number; items: ZmScanItem[] } | null
  autofix?: {
    minutes: number
    max?: number
    last_check?: number
    nonet?: boolean
    dead?: ZmDead[]
    log: { at: number; text: string }[]
  }
}

const DEFAULT_CFG: ZmConfig = {
  mtu: 1280, keepalive: 25, ipv6: false, jc: 16, jmin: 40, jmax: 70, s1: 0, s2: 0, s3: 0, s4: 0, h1: 1, h2: 2, h3: 3, h4: 4,
  i1_mode: 'auto', i1_host: '', i1_custom: '', no_santa: false, scan_mode: 'normal', ping_count: 10, port: 0,
  targets: '', include_colos: '', exclude_colos: '', include_countries: '', exclude_countries: 'RU', auto_junk: true,
  random_trailers: false, disable_cookies: false,
  sweep_ports: false, ping_target: '1.1.1.1', max_rtt: 0, max_loss: 20,
  awg30: false, cpa: '27-97', rekey_after: '116-131', rekey_timeout: '6-9', reject_after: '171-196', keepalive_timeout: '9-16', max_handshake: '18-26',
}

const AWG30_CFG_KEYS: Record<string, keyof ZmConfig> = {
  contentPaddingAddition: 'cpa',
  rekeyAfterTime: 'rekey_after',
  rekeyTimeout: 'rekey_timeout',
  rejectAfterTime: 'reject_after',
  keepaliveTimeout: 'keepalive_timeout',
  maxHandshakeAttempts: 'max_handshake',
}

const SCAN_STATUS: Record<string, [string, 'ok' | 'warn' | 'bad' | 'idle']> = {
  ok: ['ok', 'ok'],
  slow: ['медленный', 'warn'],
  high_loss: ['потери', 'warn'],
  same: ['та же нода', 'idle'],
  notls: ['нет HTTPS', 'warn'],
  ping_only: ['только пинг', 'warn'],
  excluded: ['исключён', 'idle'],
  torn: ['обрыв DPI', 'bad'],
}

function renameOut(d: { outputs?: Record<string, Obj>; rules?: Obj[] }, from: string, to: string) {
  const outs = d.outputs
  if (!outs || !outs[from]) return
  if (!outs[to]) outs[to] = outs[from]
  for (const r of d.rules ?? []) if (str(r.out) === from) r.out = to
  for (const [n, o] of Object.entries(outs)) {
    if (str(o.kind) !== 'group' || n === from) continue
    const m = arr(o.members)
    if (m.includes(from)) o.members = [...new Set(m.map((x) => x === from ? to : x))]
  }
  delete outs[from]
}

/* Объединение всех выходов WARP (свой конфиг, сгенерированный профиль и suwarp1..3) в одну группу «WARP».
 * Старые выходы «warp-zm», «warp-zm1..3» и «warp-zm-own» прозрачно переносятся в «WARP», «suwarp1..3» и «suwarp-own». */
export function syncWarpGroup(d: { outputs?: Record<string, Obj>; rules?: Obj[] }, devices?: string[]) {
  d.outputs ??= {}
  const outs = d.outputs
  if (outs[LEGACY_ZM_GROUP] && str(outs[LEGACY_ZM_GROUP].kind) === 'group') renameOut(d, LEGACY_ZM_GROUP, ZM_GROUP)
  if (outs[LEGACY_ZM_OWN]) renameOut(d, LEGACY_ZM_OWN, ZM_OWN)
  for (const n of [1, 2, 3]) {
    const oldKey = `warp-zm${n}`
    if (outs[oldKey] && str(outs[oldKey].kind) === 'interface') renameOut(d, oldKey, zmOut(n))
  }
  if (devices !== undefined) {
    for (const [n, o] of Object.entries(outs)) if (/^(suwarp|warp-zm)[1-3]$/.test(n) && str(o.kind) === 'interface' && !devices.includes(str(o.device))) delete outs[n]
    for (const dev of devices) {
      const n = Number(dev.replace('suwarp', ''))
      outs[zmOut(n)] = { kind: 'interface', device: dev }
    }
  }
  const g = outs[ZM_GROUP]
  const raw: string[] = []
  if (outs[ZM_OWN]) raw.push(ZM_OWN)
  if (outs[WARP_GEN_OUT]) raw.push(WARP_GEN_OUT)
  const suMembers = devices !== undefined
    ? devices.map((dev) => zmOut(Number(dev.replace('suwarp', ''))))
    : Object.keys(outs).filter((n) => /^suwarp[1-3]$/.test(n)).sort()
  raw.push(...suMembers)
  if (g && str(g.kind) === 'group') {
    for (const m of arr(g.members)) {
      if (m !== ZM_GROUP && m !== LEGACY_ZM_GROUP && m !== LEGACY_ZM_OWN && !/^warp-zm[1-3]$/.test(m) && outs[m]) raw.push(m)
    }
  }
  const members = [...new Set(raw.filter((m) => !!outs[m]))]
  if (!members.length) return
  outs[ZM_GROUP] = g && str(g.kind) === 'group' ? { ...g, members } : { kind: 'group', pick: 'order', members }
}
export function zmOutputs(d: { outputs?: Record<string, Obj>; rules?: Obj[] }, devices: string[]) {
  syncWarpGroup(d, devices)
}
/* Правила с устаревших выходов kind: warp — на группу «WARP»; сами выходы warp убираются. */
export function zmTakeover(d: { outputs?: Record<string, Obj>; rules?: Obj[] }): number {
  const outs = d.outputs ?? {}
  const warps = Object.entries(outs).filter(([, o]) => str(o.kind) === 'warp').map(([n]) => n)
  if (!warps.length || !outs[ZM_GROUP]) return 0
  let moved = 0
  for (const r of d.rules ?? []) if (warps.includes(str(r.out))) { r.out = ZM_GROUP; moved++ }
  for (const [n, o] of Object.entries(outs)) {
    if (str(o.kind) !== 'group' || n === ZM_GROUP) continue
    const m = arr(o.members)
    if (m.some((x) => warps.includes(x))) o.members = [...new Set(m.map((x) => warps.includes(x) ? ZM_GROUP : x))]
  }
  for (const n of warps) delete outs[n]
  return moved
}

const shake = (s?: number | null) => s == null ? 'рукопожатия не было' : `рукопожатие ${ago(s)}`

const I1_OPTS: { v: ZmI1Mode; label: string }[] = [
  { v: 'auto', label: 'Авто' }, { v: 'quic', label: 'QUIC' }, { v: 'quic2', label: 'QUIC v2' },
  { v: 'dns', label: 'DNS' }, { v: 'stun', label: 'STUN' }, { v: 'sip', label: 'SIP' },
  { v: 'sip_call', label: 'SIP INVITE (3.1)' }, { v: 'icloud', label: 'iCloud' },
  { v: 'custom', label: 'QUIC SNI' }, { v: 'none', label: 'Нет' },
]

export function WarpZm({ onBestEndpoint, onPickEndpoint, mode = 'full' }: {
  onBestEndpoint?: (ep: string | undefined) => void
  onPickEndpoint?: (ep: string) => void
  mode?: 'list' | 'full'
} = {}) {
  const st = useStore()
  const w = canWrite()
  const [s, setS] = useState<ZmStatus | null>(null)
  const [err, setErr] = useState('')
  const [count, setCount] = useState<'1' | '2' | '3'>('2')
  const [job, setJob] = useState<string | null>(null)
  const [log, setLog] = useState('')
  const [note, setNote] = useState('')
  const [own, setOwn] = useState('')
  const [nonce, setNonce] = useState(0)
  const [cfg, setCfg] = useState<ZmConfig>(DEFAULT_CFG)
  const [cfgLoaded, setCfgLoaded] = useState(false)
  const [cfgDirty, setCfgDirty] = useState(false)
  const [sending, setSending] = useState(false)
  const doneJobs = useRef<Set<string>>(new Set())
  const pendingCmd = useRef<'up' | 'fix' | 'down' | 'forget' | null>(null)
  const autoSync = useRef(false)

  useEffect(() => {
    let stop = false
    rpc.warpZmStatus().then((r) => {
      if (stop) return
      setS(r); setErr('')
      if (r.job && !job && !doneJobs.current.has(r.job)) setJob(r.job)
      if (autoSync.current) {
        autoSync.current = false
        const nextDevices = (r.tunnels ?? []).filter((t) => t.up).map((t) => t.device)
        if (w && nextDevices.length > 0) {
          edit((d) => zmOutputs(d, nextDevices))
          setNote('Туннели WARP объединены в группу «WARP». Нажмите «Сохранить и применить».')
        }
      }
      if (r.config && (!cfgLoaded || !cfgDirty)) {
        setCfg({ ...DEFAULT_CFG, ...r.config })
        setCfgLoaded(true)
      }
      const best = r.scan?.items?.find((x) => x.status === 'ok')?.endpoint ?? r.tunnels?.find((t) => t.up && t.endpoint)?.endpoint
      onBestEndpoint?.(best)
    }, (e) => { if (!stop) setErr(errText(e)) })
    return () => { stop = true }
  }, [nonce])

  useJobPoll(job, 2000, (r) => {
    if (r.state === 'running') { setLog(r.log_tail ?? ''); return }
    if (job) doneJobs.current.add(job)
    const cmd = pendingCmd.current
    pendingCmd.current = null
    setJob(null); setLog(''); setNonce((x) => x + 1)
    if (r.state === 'failed') setErr([r.message, r.detail].filter(Boolean).join(': ') || 'Не удалось поднять WARP.')
    else if (cmd === 'down') setNote('Туннели WARP убраны.')
    else if (cmd === 'forget') setNote('Туннели и ключи WARP удалены.')
    else { autoSync.current = true; setNote('Туннели WARP готовы.') }
  }, (e) => {
    if (job) doneJobs.current.add(job)
    pendingCmd.current = null
    setJob(null); setLog(''); setErr(errText(e)); setNonce((x) => x + 1)
  })

  const patchCfg = (p: Partial<ZmConfig>) => { setCfg((c) => ({ ...c, ...p })); setCfgDirty(true) }

  const run = async (cmd: 'up' | 'down' | 'forget', repick?: boolean) => {
    if (sending || job) return
    setErr(''); setNote('')
    if (cmd !== 'up' && !(await askConfirm(
      cmd === 'forget' ? 'Убрать туннели WARP и удалить их ключи с роутера?' : 'Убрать интерфейсы WARP? Ключи останутся, поднять можно снова.',
      { title: cmd === 'forget' ? 'Удалить ключи WARP?' : 'Убрать туннели WARP?', ok: cmd === 'forget' ? 'Удалить' : 'Убрать', danger: true },
    ))) return
    setSending(true)
    try {
      const r = await rpc.warpZm(cmd, Number(count), repick)
      if ('job' in r && r.job) { pendingCmd.current = cmd; doneJobs.current.delete(r.job); setJob(r.job) }
    } catch (e) { setErr(errText(e)) }
    setSending(false)
  }

  const saveCfg = async (repick = false) => {
    if (sending || job) return
    setErr(''); setNote(''); setSending(true)
    try {
      const next: ZmConfig = { ...cfg }
      if (next.i1_mode === 'custom' && next.i1_host.trim() && !next.i1_custom.trim()) {
        next.i1_custom = await generateQuicI1(next.i1_host)
      } else if (next.i1_mode === 'custom' && next.i1_host.trim()) {
        next.i1_custom = await generateQuicI1(next.i1_host)
      }
      await rpc.warpZmConfig(next)
      setCfg(next); setCfgDirty(false)
      setNote(repick ? 'Параметры сохранены — запускаем переподбор…' : 'Параметры WARP сохранены. Они применятся при следующем подъёме или переподборе.')
      setNonce((x) => x + 1)
      if (repick) {
        const r = await rpc.warpZm('up', Number(count), true)
        if ('job' in r && r.job) { pendingCmd.current = 'up'; doneJobs.current.delete(r.job); setJob(r.job) }
      }
    } catch (e) { setErr(errText(e)) }
    setSending(false)
  }

  const pin = async (item: ZmScanItem, n: number) => {
    if (sending || job) return
    setErr(''); setNote(''); setSending(true)
    try {
      await rpc.warpZmPin(n, item.endpoint, item.colo)
      setNote(`Точка ${item.endpoint}${item.colo ? ` (${item.colo})` : ''} закреплена на WARP ${n}.`)
      setNonce((x) => x + 1)
    } catch (e) { setErr(errText(e)) }
    setSending(false)
  }

  const setAutofix = async (v: string) => {
    if (sending) return
    setErr(''); setSending(true)
    try { await rpc.warpZmAutofix(Number(v) as 0 | 5 | 15 | 30); setNonce((x) => x + 1) } catch (e) { setErr(errText(e)) }
    setSending(false)
  }

  const fixTunnel = async (n: number, keys: boolean) => {
    if (sending || job) return
    setErr(''); setNote('')
    if (keys && !(await askConfirm(
      `Получить новые ключи для WARP ${n} и подобрать новую точку входа? При неудаче прежние настройки и ключи вернутся.`,
      { title: `Новые ключи для WARP ${n}?`, ok: 'Перевыпустить' },
    ))) return
    setSending(true)
    try {
      const r = await rpc.warpZmFix(n, keys)
      if ('job' in r && r.job) { pendingCmd.current = 'fix'; doneJobs.current.delete(r.job); setJob(r.job) }
    } catch (e) { setErr(errText(e)) }
    setSending(false)
  }

  const resetAutofix = async () => {
    if (sending) return
    setErr(''); setNote(''); setSending(true)
    try {
      await rpc.warpZmAutofixReset()
      setNote('Счётчики автопочинки сброшены.')
      setNonce((x) => x + 1)
    } catch (e) { setErr(errText(e)) }
    setSending(false)
  }

  const tunnels = s?.tunnels ?? []
  const scanItems = s?.scan?.items ?? []
  const af = s?.autofix
  const afDead = af?.dead ?? []
  const afMax = af?.max ?? 4
  const outs = st.draft?.outputs ?? {}
  const devices = tunnels.filter((t) => t.up).map((t) => t.device)
  const hasLegacy = !!outs[LEGACY_ZM_GROUP] || !!outs[LEGACY_ZM_OWN] || Object.keys(outs).some((k) => /^warp-zm[1-3]$/.test(k))
  const inGroup = !!outs[ZM_GROUP] && !hasLegacy
  const groupMembers = arr(outs[ZM_GROUP]?.members)
  const groupOk = inGroup && devices.every((dev) => groupMembers.includes(zmOut(Number(dev.replace('suwarp', ''))))) && (!outs[ZM_OWN] || groupMembers.includes(ZM_OWN)) && (!outs[WARP_GEN_OUT] || groupMembers.includes(WARP_GEN_OUT))
  const coreWarps = Object.entries(outs).filter(([, o]) => str(o.kind) === 'warp').map(([n]) => n)
  const coreRules = coreWarps.reduce((k, n) => k + rulesUsing(st.draft, n).length, 0)
  const ownOk = /\[Interface\]/i.test(own) && /\[Peer\]/i.test(own) && /PrivateKey/i.test(own)

  return (
    <Block title="Туннели WARP" note="AmneziaWG на роутере: подбор точек, гибкие параметры и автопочинка">
      {mode !== 'list' && <p class="sr-small sr-sec" style={{ marginBottom: 12 }}>
        Роутер получает ключи WARP, поднимает интерфейсы <span class="sr-mono">suwarp1…3</span> и подбирает точки входа Cloudflare:
        рукопожатие, RTT, джиттер, потери, HTTPS и регион выхода (<span class="sr-mono">SEEN AS</span>).
        {!cfg.no_santa && <> Если API Cloudflare недоступен напрямую, может использоваться внешний генератор (<span class="sr-mono">santa-atmo.ru</span>).</>}
      </p>}

      {tunnels.length > 0 && (
        <div class="sr-list" style={{ marginBottom: 12 }}>
          {tunnels.map((t) => {
            const loc = [t.colo, t.city, t.country].filter(Boolean).join(' · ')
            const rttText = t.rtt_ms != null ? `${t.rtt_ms} мс${t.jitter_ms != null ? ` ±${t.jitter_ms} мс` : ''}` : ''
            const metrics = [rttText, t.loss != null ? `потери ${t.loss}%` : '', t.seen_country ? `выход ${t.seen_country}` : ''].filter(Boolean).join(' · ')
            const d = afDead.find((x) => x.device === t.device || x.n === t.n)
            const deadLabel = d
              ? [d.why.startsWith('ru:') ? `RU-узел ${d.why.slice(3)}` : 'не отвечает', d.tries >= afMax ? `остановлена (${d.tries}/${afMax})` : `попытка ${d.tries}/${afMax}`].join(' · ')
              : ''
            return (
              <div class="sr-row sr-warp-row" key={t.device}>
                <div class="sr-row-label">
                  <div class="sr-warp-title">
                    <Dot tone={t.up && t.handshake_age_s != null && t.handshake_age_s < 180 ? 'ok' : 'bad'} label={t.up && t.handshake_age_s != null && t.handshake_age_s < 180 ? 'работает' : 'нет рукопожатия'} />
                    <b>WARP {t.n}</b>
                    <span class="sr-mono sr-small sr-muted">{t.device}</span>
                    {deadLabel && <span class="sr-state warn" style={{ fontSize: 12 }}>{deadLabel}</span>}
                  </div>
                  <small>{t.endpoint || '—'}{loc ? ` · ${loc}` : ''}{metrics ? ` · ${metrics}` : ''}</small>
                </div>
                <div class="sr-warp-meta sr-small sr-muted" style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center', justifyContent: 'flex-end' }}>
                  <span>{shake(t.handshake_age_s)} · ↓{bytes(t.rx_bytes ?? 0)} ↑{bytes(t.tx_bytes ?? 0)}</span>
                  <Btn sm kind="ghost" disabled={!w || !!job || sending} onClick={() => void fixTunnel(t.n, false)}>Подобрать точку</Btn>
                  <Btn sm kind="ghost" disabled={!w || !!job || sending} onClick={() => void fixTunnel(t.n, true)}>Новые ключи</Btn>
                </div>
              </div>
            )
          })}
        </div>
      )}

      {job && <div class="sr-callout" style={{ marginBottom: 12 }}><b>Идёт подбор…</b> Разведка точек может занять несколько минут.<pre class="sr-mono sr-small" style={{ whiteSpace: 'pre-wrap', margin: '8px 0 0' }}>{log || 'Запуск'}</pre></div>}
      {err && <div class="sr-callout bad" style={{ marginBottom: 12 }} role="alert">{err}</div>}
      {note && <div class="sr-callout" style={{ marginBottom: 12 }}>{note}</div>}

      {mode !== 'list' && <>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
        <span class="sr-small sr-sec">Туннелей</span>
        <Seg value={count} disabled={!w || !!job || sending} options={[{ v: '1', label: '1' }, { v: '2', label: '2' }, { v: '3', label: '3' }]} onChange={setCount} />
        <Btn kind="primary" disabled={!w || !!job || sending} onClick={() => void run('up')}>{tunnels.length ? 'Проверить и поднять' : 'Поднять WARP'}</Btn>
        {tunnels.length > 0 && <Btn disabled={!w || !!job || sending} onClick={() => void run('up', true)}>Подобрать точки заново</Btn>}
        {tunnels.length > 0 && <Btn kind="ghost" disabled={!w || !!job || sending} onClick={() => void run('down')}>Убрать</Btn>}
        {!tunnels.length && (s?.keys ?? 0) > 0 && <Btn kind="ghost" disabled={!w || !!job || sending} onClick={() => void run('forget')}>Удалить ключи</Btn>}
      </div>

      </>}

      {devices.length > 0 && !groupOk && (
        <div class="sr-callout" style={{ marginTop: 12, display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between' }}>
          <span>{inGroup ? 'Не все поднятые туннели входят в группу «WARP».' : 'Туннели подняты, но ещё не объединены в группу «WARP» в подключениях Steer.'}</span>
          <Btn sm kind="primary" disabled={!w} onClick={() => edit((d) => zmOutputs(d, devices))}>{inGroup ? 'Обновить группу «WARP»' : 'Объединить в группу «WARP»'}</Btn>
        </div>
      )}

      {mode !== 'list' && <>
      <details class="sr-details" style={{ marginTop: 14 }}>
        <summary><Icon name="chevron" size={14} />Параметры подбора и AmneziaWG</summary>
        <div class="sr-form" style={{ marginTop: 10 }}>
          <Group label="Глубина разведки" hint="Быстрый — 10 адресов, обычный — 18, глубокий — 32 адреса и все 50 запасных портов">
            <Seg full value={cfg.scan_mode} disabled={!w || sending} onChange={(v) => patchCfg({ scan_mode: v })} options={[
              { v: 'fast', label: 'Быстрый' },
              { v: 'normal', label: 'Обычный' },
              { v: 'deep', label: 'Глубокий' },
            ]} />
          </Group>
          <div class="sr-grid-2">
            <Field label="Порт" hint="0 — авто (фаза 1)">
              <input class="sr-mono" inputMode="numeric" disabled={!w || sending} value={String(cfg.port)}
                onInput={(e) => patchCfg({ port: Number(e.currentTarget.value.replace(/\D/g, '')) || 0 })} />
            </Field>
            <Field label="Серия проверки DPI" hint="Эхо-пакетов (5–25); больше — точнее ловит поздние обрывы">
              <Seg full value={String(cfg.ping_count)} disabled={!w || sending} onChange={(v) => patchCfg({ ping_count: Number(v) })} options={[
                { v: '10', label: '10' }, { v: '15', label: '15' }, { v: '20', label: '20' },
              ]} />
            </Field>
            <Field label="Свои адреса / CIDR" hint="Через запятую, например 188.114.97.0/24, 162.159.192.1">
              <input class="sr-mono" disabled={!w || sending} value={cfg.targets} placeholder="встроенные пулы Cloudflare"
                onInput={(e) => patchCfg({ targets: e.currentTarget.value })} />
            </Field>
            <Field label="Предпочитать колонии" hint="IATA через пробел: FRA AMS ARN">
              <input class="sr-mono" disabled={!w || sending} value={cfg.include_colos} placeholder="любые"
                onInput={(e) => patchCfg({ include_colos: e.currentTarget.value.toUpperCase() })} />
            </Field>
            <Field label="Исключать колонии" hint="Например: DME LED">
              <input class="sr-mono" disabled={!w || sending} value={cfg.exclude_colos} placeholder="нет"
                onInput={(e) => patchCfg({ exclude_colos: e.currentTarget.value.toUpperCase() })} />
            </Field>
            <Field label="Предпочитать страны" hint="ISO через пробел: DE NL SE">
              <input class="sr-mono" disabled={!w || sending} value={cfg.include_countries} placeholder="любые"
                onInput={(e) => patchCfg({ include_countries: e.currentTarget.value.toUpperCase() })} />
            </Field>
            <Field label="Исключать страны" hint="По умолчанию: RU">
              <input class="sr-mono" disabled={!w || sending} value={cfg.exclude_countries} placeholder="RU"
                onInput={(e) => patchCfg({ exclude_countries: e.currentTarget.value.toUpperCase() })} />
            </Field>
            <Field label="MTU" hint={cfg.ipv6 ? '1280–9000' : '576–9000'}>
              <input class="sr-mono" inputMode="numeric" disabled={!w || sending} value={String(cfg.mtu)}
                onInput={(e) => patchCfg({ mtu: Number(e.currentTarget.value.replace(/\D/g, '')) || 1280 })} />
            </Field>
            <Field label="Цель пинга внутри туннеля" hint="IPv4 для проверки RTT и джиттера">
              <input class="sr-mono" disabled={!w || sending} value={cfg.ping_target} placeholder="1.1.1.1"
                onInput={(e) => patchCfg({ ping_target: e.currentTarget.value.trim() })} />
            </Field>
            <Field label="Порог RTT, мс" hint="0 — без ограничения">
              <input class="sr-mono" inputMode="numeric" disabled={!w || sending} value={String(cfg.max_rtt)}
                onInput={(e) => patchCfg({ max_rtt: Number(e.currentTarget.value.replace(/\D/g, '')) || 0 })} />
            </Field>
            <Field label="Порог потерь, %" hint="0–50; выше — точка помечается">
              <input class="sr-mono" inputMode="numeric" disabled={!w || sending} value={String(cfg.max_loss)}
                onInput={(e) => patchCfg({ max_loss: Math.min(50, Number(e.currentTarget.value.replace(/\D/g, '')) || 0) })} />
            </Field>
          </div>
          <Row label="Перебор нескольких портов на IP" hint="Проверяет до 3 открытых портов на каждом адресе (дольше, но точнее находит зарубежный узел)">
            <Switch label="Перебор портов на IP" on={cfg.sweep_ports} disabled={!w || sending} onChange={(v) => patchCfg({ sweep_ports: v })} />
          </Row>

          <Group label="Шумовые пакеты (Jc / Jmin / Jmax)">
            <div class="sr-warp-layers" style={{ marginBottom: 6 }}>
              {(Object.keys(AWG_JUNK_PRESETS) as (keyof typeof AWG_JUNK_PRESETS)[]).map((k) => {
                const pr = AWG_JUNK_PRESETS[k]
                return <Btn key={k} sm disabled={!w || sending} onClick={() => patchCfg({ jc: pr.jc, jmin: pr.jmin, jmax: pr.jmax })}>{pr.label}</Btn>
              })}
            </div>
            <div class="sr-grid-2" style={{ gridTemplateColumns: 'repeat(3, minmax(0, 1fr))' }}>
              <input class="sr-mono" aria-label="Jc" placeholder="Jc" inputMode="numeric" disabled={!w || sending} value={String(cfg.jc)}
                onInput={(e) => patchCfg({ jc: Number(e.currentTarget.value.replace(/\D/g, '')) || 0 })} />
              <input class="sr-mono" aria-label="Jmin" placeholder="Jmin" inputMode="numeric" disabled={!w || sending} value={String(cfg.jmin)}
                onInput={(e) => patchCfg({ jmin: Number(e.currentTarget.value.replace(/\D/g, '')) || 0 })} />
              <input class="sr-mono" aria-label="Jmax" placeholder="Jmax" inputMode="numeric" disabled={!w || sending} value={String(cfg.jmax)}
                onInput={(e) => patchCfg({ jmax: Number(e.currentTarget.value.replace(/\D/g, '')) || 0 })} />
            </div>
          </Group>

          <Group label="Padding и заголовки (S1–S4 / H1–H4)">
            <div class="sr-grid-2" style={{ gridTemplateColumns: 'repeat(4, minmax(0, 1fr))', gap: 6 }}>
              <input class="sr-mono" aria-label="S1" placeholder="S1" inputMode="numeric" disabled={!w || sending} value={String(cfg.s1)}
                onInput={(e) => patchCfg({ s1: Number(e.currentTarget.value.replace(/\D/g, '')) || 0 })} />
              <input class="sr-mono" aria-label="S2" placeholder="S2" inputMode="numeric" disabled={!w || sending} value={String(cfg.s2)}
                onInput={(e) => patchCfg({ s2: Number(e.currentTarget.value.replace(/\D/g, '')) || 0 })} />
              <input class="sr-mono" aria-label="S3" placeholder="S3" inputMode="numeric" disabled={!w || sending} value={String(cfg.s3)}
                onInput={(e) => patchCfg({ s3: Number(e.currentTarget.value.replace(/\D/g, '')) || 0 })} />
              <input class="sr-mono" aria-label="S4" placeholder="S4" inputMode="numeric" disabled={!w || sending} value={String(cfg.s4)}
                onInput={(e) => patchCfg({ s4: Number(e.currentTarget.value.replace(/\D/g, '')) || 0 })} />
              <input class="sr-mono" aria-label="H1" placeholder="H1" inputMode="numeric" disabled={!w || sending} value={String(cfg.h1)}
                onInput={(e) => patchCfg({ h1: Number(e.currentTarget.value.replace(/\D/g, '')) || 1 })} />
              <input class="sr-mono" aria-label="H2" placeholder="H2" inputMode="numeric" disabled={!w || sending} value={String(cfg.h2)}
                onInput={(e) => patchCfg({ h2: Number(e.currentTarget.value.replace(/\D/g, '')) || 2 })} />
              <input class="sr-mono" aria-label="H3" placeholder="H3" inputMode="numeric" disabled={!w || sending} value={String(cfg.h3)}
                onInput={(e) => patchCfg({ h3: Number(e.currentTarget.value.replace(/\D/g, '')) || 3 })} />
              <input class="sr-mono" aria-label="H4" placeholder="H4" inputMode="numeric" disabled={!w || sending} value={String(cfg.h4)}
                onInput={(e) => patchCfg({ h4: Number(e.currentTarget.value.replace(/\D/g, '')) || 4 })} />
            </div>
          </Group>

          <Group label="Маска первого пакета (I1)">
            <div class="sr-warp-layers">
              {I1_OPTS.map((m) => (
                <button key={m.v} type="button" aria-pressed={cfg.i1_mode === m.v} disabled={!w || sending}
                  onClick={() => patchCfg({ i1_mode: m.v })}>
                  {m.label}
                </button>
              ))}
            </div>
            {(cfg.i1_mode === 'custom' || cfg.i1_mode === 'dns' || cfg.i1_mode === 'sip') && (
              <>
                <input class="sr-mono" style={{ marginTop: 6 }} disabled={!w || sending} value={cfg.i1_host} placeholder="www.apple.com"
                  onInput={(e) => patchCfg({ i1_host: e.currentTarget.value })} />
                <div class="sr-warp-layers" style={{ marginTop: 6 }}>
                  {MASK_DOMAINS.map((d) => (
                    <button key={d} type="button" aria-pressed={cfg.i1_host === d} disabled={!w || sending}
                      onClick={() => patchCfg({ i1_host: d })}>
                      {d}
                    </button>
                  ))}
                </div>
              </>
            )}
          </Group>

          <Row label="AWG 3.0 — padding и таймеры" hint={s?.awg_v30 === false ? 'AmneziaWG на роутере старше 3.0 — опции будут пропущены' : 'Рандомизация ContentPaddingAddition и таймеров рукопожатия'}>
            <Switch label="AWG 3.0" on={cfg.awg30} disabled={!w || sending} onChange={(v) => patchCfg({ awg30: v })} />
          </Row>
          {cfg.awg30 && (
            <Group label="Диапазоны AWG 3.0 (min-max)">
              <div class="sr-grid-2">
                {AWG30_PARAMETERS.map((p) => {
                  const ck = AWG30_CFG_KEYS[p.key]
                  return (
                    <Field key={p.key} label={p.name}>
                      <input class="sr-mono" disabled={!w || sending} value={String(cfg[ck])} placeholder={p.def}
                        onInput={(e) => patchCfg({ [ck]: e.currentTarget.value.trim() } as Partial<ZmConfig>)} />
                    </Field>
                  )
                })}
              </div>
              <div style={{ marginTop: 6 }}>
                <Btn sm disabled={!w || sending} onClick={() => {
                  const r = randomAwg30Ranges()
                  patchCfg({
                    cpa: r.contentPaddingAddition,
                    rekey_after: r.rekeyAfterTime,
                    rekey_timeout: r.rekeyTimeout,
                    reject_after: r.rejectAfterTime,
                    keepalive_timeout: r.keepaliveTimeout,
                    max_handshake: r.maxHandshakeAttempts,
                  })
                }}>Случайно</Btn>
              </div>
            </Group>
          )}

          <div class="sr-grid-2">
            <Field label="PersistentKeepalive, сек" hint="0 — выключен">
              <input class="sr-mono" inputMode="numeric" disabled={!w || sending} value={String(cfg.keepalive)}
                onInput={(e) => patchCfg({ keepalive: Number(e.currentTarget.value.replace(/\D/g, '')) || 0 })} />
            </Field>
          </div>
          <Row label="IPv6 внутри туннеля"><Switch label="IPv6" on={cfg.ipv6} disabled={!w || sending} onChange={(v) => patchCfg({ ipv6: v })} /></Row>
          <Row label="Автоподбор Jc / Jmin / Jmax при обрывах DPI"><Switch label="Автоподбор шумовых пакетов" on={cfg.auto_junk} disabled={!w || sending} onChange={(v) => patchCfg({ auto_junk: v })} /></Row>
          <Row label="RandomTrailers (AWG 3.1)" hint={s?.awg_v3 === false ? 'AmneziaWG на роутере старше 3.1 — опция будет пропущена' : 'Случайные хвосты пакетов AmneziaWG 3.1'}>
            <Switch label="RandomTrailers" on={cfg.random_trailers} disabled={!w || sending} onChange={(v) => patchCfg({ random_trailers: v })} />
          </Row>
          <Row label="DisableCookies (AWG 3.1)" hint={s?.awg_v3 === false ? 'AmneziaWG на роутере старше 3.1 — опция будет пропущена' : 'Отключает cookie-ответы WireGuard'}>
            <Switch label="DisableCookies" on={cfg.disable_cookies} disabled={!w || sending} onChange={(v) => patchCfg({ disable_cookies: v })} />
          </Row>
          <Row label="Только локальная генерация ключей" hint="Не обращаться к стороннему генератору santa-atmo.ru">
            <Switch label="Не использовать santa-atmo.ru" on={cfg.no_santa} disabled={!w || sending} onChange={(v) => patchCfg({ no_santa: v })} />
          </Row>

          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <Btn kind="primary" sm disabled={!w || sending || !!job} onClick={() => void saveCfg(false)}>Сохранить параметры</Btn>
            <Btn sm disabled={!w || sending || !!job} onClick={() => void saveCfg(true)}>Сохранить и переподобрать</Btn>
          </div>
        </div>
      </details>

      </>}

      {mode !== 'list' && <>
      {scanItems.length > 0 && (
        <details class="sr-details" style={{ marginTop: 12 }}>
          <summary><Icon name="chevron" size={14} />Результаты последнего подбора ({scanItems.length})</summary>
          <div class="sr-warp-scan-wrap">
            <table class="sr-warp-scan-table">
              <thead>
                <tr><th>Точка</th><th>Нода</th><th>Выход</th><th>RTT</th><th>Потери</th><th>Статус</th><th /></tr>
              </thead>
              <tbody>
                {scanItems.map((it) => {
                  const [stLabel, stTone] = SCAN_STATUS[it.status] ?? [it.status, 'idle']
                  const ok = it.status === 'ok' || it.status === 'slow' || it.status === 'high_loss' || it.status === 'same'
                  return (
                    <tr key={it.endpoint}>
                      <td class="sr-mono">{it.endpoint}</td>
                      <td>{[it.colo, it.city].filter(Boolean).join(' · ') || '—'}</td>
                      <td>{it.seen || '—'}</td>
                      <td class="sr-mono">{it.rtt_ms != null ? `${it.rtt_ms} мс${it.jitter_ms != null ? ` ±${it.jitter_ms}` : ''}` : '—'}</td>
                      <td class="sr-mono">{it.loss != null ? `${it.loss}%` : '—'}</td>
                      <td><span class={`sr-state ${stTone === 'idle' ? 'sr-muted' : stTone}`} style={{ fontSize: 12 }}>{stLabel}</span></td>
                      <td>
                        <div class="sr-warp-scan-actions">
                          {onPickEndpoint && <Btn sm kind="ghost" onClick={() => onPickEndpoint(it.endpoint)}>В генератор</Btn>}
                          {w && ok && tunnels.length === 1 && (
                            <Btn sm kind="ghost" disabled={sending || !!job} onClick={() => void pin(it, tunnels[0].n)}>На WARP {tunnels[0].n}</Btn>
                          )}
                          {w && ok && tunnels.length > 1 && tunnels.map((t) => (
                            <Btn key={t.n} sm kind="ghost" disabled={sending || !!job} title={`Закрепить на WARP ${t.n}`} onClick={() => void pin(it, t.n)}>W{t.n}</Btn>
                          ))}
                        </div>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        </details>
      )}

      </>}

      {mode !== 'list' && <>
      {tunnels.length > 0 && af && (
        <div style={{ marginTop: 16, display: 'grid', gap: 8 }}>
          <Group label="Автопочинка" hint={`До ${afMax} попыток на туннель: точечно чинит проблемный туннель (с откатом при неудаче), проверяет WAN и RU-узлы; на 3–4-й попытке перевыпускает ключи.`}>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
              <Seg value={String(af.minutes)} disabled={!w || sending} onChange={(v) => void setAutofix(v)}
                options={[{ v: '0', label: 'Выкл' }, { v: '5', label: '5 мин' }, { v: '15', label: '15 мин' }, { v: '30', label: '30 мин' }]} />
              {afDead.length > 0 && <Btn sm kind="ghost" disabled={!w || sending} onClick={() => void resetAutofix()}>Сбросить счётчик</Btn>}
            </div>
          </Group>
          {af.nonet && <div class="sr-callout">Нет интернета у роутера — автопочинка отложена, попытки не расходуются.</div>}
          {af.log.length > 0 && <ul class="sr-small sr-muted" style={{ margin: 0, paddingLeft: 18 }}>
            {af.log.slice(-5).reverse().map((x) => <li key={x.at + x.text}>{ago(Date.now() / 1000 - x.at)}: {x.text}</li>)}
          </ul>}
        </div>
      )}

      </>}

      {mode !== 'list' && <>
      {devices.length > 0 && (groupOk || (inGroup && coreWarps.length > 0)) && (
        <div style={{ marginTop: 16, display: 'grid', gap: 10 }}>
          {groupOk && <p class="sr-small sr-muted">Группа «WARP» в подключениях — выберите «WARP» в правилах на вкладке «Правила и VPN» и нажмите «Сохранить и применить».</p>}
          {inGroup && coreWarps.length > 0 && (
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
              <Btn disabled={!w} onClick={() => { void askConfirm(`Правила с «${coreWarps.join('», «')}» (${coreRules}) перейдут на «WARP», а прежний WARP будет убран из подключений. Продолжить?`, { title: 'Перевести правила на WARP?', ok: 'Перевести' }).then((ok) => { if (ok) edit((d) => { zmTakeover(d) }) }) }}>
                Перевести правила с WARP ядра
              </Btn>
            </div>
          )}
        </div>
      )}

      </>}

      {mode !== 'list' && <>
      <div style={{ marginTop: 16 }}>
        <Field label={outs[ZM_OWN] ? 'Свой конфиг в группе «WARP» — заменить' : 'Свой конфиг AmneziaWG или WireGuard в группу «WARP»'} hint="Встанет первым в группе: пока он работает, трафик идёт через него, иначе — через WARP">
          <textarea rows={6} class="sr-mono" disabled={!w} value={own} placeholder={'[Interface]\nPrivateKey = …\nAddress = …\nJc = …\n\n[Peer]\nPublicKey = …\nEndpoint = …'} onInput={(e) => setOwn((e.target as HTMLTextAreaElement).value)} />
        </Field>
        <div style={{ display: 'flex', gap: 8, marginTop: 8 }}>
          <Btn disabled={!w || !ownOk} onClick={() => {
            addFile({ path: ownConf, text: own.trim() + '\n' })
            edit((d) => { d.outputs ??= {}; d.outputs[ZM_OWN] = { kind: 'awg', conf: ownConf }; zmOutputs(d, devices) })
            setOwn(''); setNote('Свой конфиг добавлен в группу «WARP». Нажмите «Сохранить и применить».')
          }}>{outs[ZM_OWN] ? 'Заменить конфиг' : 'Добавить в группу'}</Btn>
        </div>
      </div>
      </>}
    </Block>
  )
}
