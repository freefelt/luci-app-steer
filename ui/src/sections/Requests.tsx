import { useEffect, useState } from 'preact/hooks'
import { ago, bytes, str } from '../model'
import { hasMethod, rpc, type ConnRow, type DnsName } from '../rpc'
import { useStore } from '../store'
import { Block, Btn, Empty, Page, Seg, Spin } from '../ui/kit'

type Tab = 'names' | 'conns' | 'traffic'

/** «Запросы»: имена из DNS-журнала, живые соединения через выходы и накопленный трафик. */
export default function Requests() {
  const st = useStore()
  const [tab, setTab] = useState<Tab>('names')
  const [names, setNames] = useState<DnsName[] | null>(null)
  const [conns, setConns] = useState<ConnRow[] | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [paused, setPaused] = useState(false)
  const [q, setQ] = useState('')

  const refresh = async (quiet = false) => {
    if (!quiet) setBusy(true)
    const errs: string[] = []
    const [n, c] = await Promise.all([
      hasMethod('dns_log') ? rpc.dnsLog().catch((e) => { errs.push(e instanceof Error ? e.message : String(e)); return null }) : Promise.resolve(null),
      hasMethod('conns') ? rpc.conns().catch((e) => { errs.push(e instanceof Error ? e.message : String(e)); return null }) : Promise.resolve(null),
    ])
    if (n?.names) setNames(n.names)
    if (c?.conns) setConns(c.conns)
    setError(errs[0] ?? '')
    if (!quiet) setBusy(false)
  }

  useEffect(() => { void refresh() }, [])
  useEffect(() => {
    if (paused) return
    const t = window.setInterval(() => void refresh(true), 5000)
    return () => clearInterval(t)
  }, [paused])

  const filter = (s: string) => !q.trim() || s.toLowerCase().includes(q.trim().toLowerCase())
  const namesView = (names ?? []).filter((n) => filter(`${n.name} ${n.channel ?? ''} ${n.out ?? ''}`))
  const connsView = (conns ?? []).filter((c) => filter(`${c.src ?? ''} ${c.dst ?? ''} ${c.out ?? ''} ${c.proto ?? ''}`))
  const traffic = st.live?.traffic
  const outs = Object.entries(traffic?.outputs ?? {}).map(([name, b]) => {
    const s = traffic?.series?.[name] ?? []
    const last = s[s.length - 1]
    return { name, d: last?.[1] ?? 0, u: last?.[2] ?? 0, totalD: b.d, totalU: b.u }
  }).sort((a, b) => b.d + b.u - (a.d + a.u))

  return (
    <Page title="Запросы" sub="Что резолвит роутер, какие соединения ведёт steer и сколько трафика прошло через выходы"
      actions={<>
        <Btn sm kind="ghost" disabled={busy} onClick={() => void refresh()}>{busy ? <Spin size={13} decorative /> : null}Обновить</Btn>
        <Btn sm kind="ghost" onClick={() => setPaused((v) => !v)}>{paused ? 'Продолжить' : 'Пауза'}</Btn>
      </>}>
      <Seg full value={tab} onChange={(v) => setTab(v)} options={[
        { v: 'names', label: 'Имена' },
        { v: 'conns', label: 'Соединения' },
        { v: 'traffic', label: 'Трафик' },
      ]} />
      {error && <div class="sr-callout bad" style={{ marginTop: 12 }}>{error}</div>}
      {tab !== 'traffic' && <div class="sr-search" style={{ marginTop: 12 }}>
        <input value={q} onInput={(e) => setQ(e.currentTarget.value)} placeholder={tab === 'names' ? 'Имя, правило или выход…' : 'Устройство, адрес, выход или правило…'} aria-label="Поиск" />
      </div>}
      {tab === 'names' && (
        <Block title="Недавние имена" count={names ? names.length : undefined} note={paused ? 'Пауза: обновление приостановлено' : undefined} actions={<Btn sm icon="refresh" disabled={busy} onClick={() => void refresh()}>{busy ? <Spin size={13} decorative /> : null}Обновить</Btn>}>
          {names === null ? <div class="sr-empty">{busy ? <Spin /> : 'Журнал DNS недоступен'}</div>
            : !namesView.length ? <Empty>Имён пока нет.</Empty>
            : <div class="sr-list">{namesView.map((n) => (
              <div class="sr-row" key={n.name}>
                <div class="sr-row-label"><span class="sr-mono">{n.name}</span><small>{n.count ? `${n.count} раз` : ''}{n.ago !== undefined ? ` · ${ago(n.ago)}` : ''}</small></div>
                <div class="sr-req-side">{n.channel && <span class="sr-badge">{n.channel}</span>}{n.out && <span class="sr-req-out">{n.out}</span>}{!n.out && <span class="sr-muted sr-small">мимо правил</span>}</div>
              </div>
            ))}</div>}
        </Block>
      )}
      {tab === 'conns' && (
        <Block title="Соединения через выходы" count={conns ? conns.length : undefined} note="Соединения с меткой steer; счётчики есть, только если ядро ведёт учёт conntrack" actions={<Btn sm icon="refresh" disabled={busy} onClick={() => void refresh()}>{busy ? <Spin size={13} decorative /> : null}Обновить</Btn>}>
          {conns === null ? <div class="sr-empty">{busy ? <Spin /> : 'Список соединений недоступен'}</div>
            : !connsView.length ? <Empty>Соединений через выходы сейчас нет.</Empty>
            : <div class="sr-list">{connsView.map((c, i) => (
              <div class="sr-row" key={`${c.src}:${c.sport}:${c.dst}:${c.dport}:${i}`}>
                <div class="sr-row-label"><span class="sr-mono">{c.src}{c.sport ? ':' + c.sport : ''} → {c.dst}{c.dport ? ':' + c.dport : ''}</span>
                  <small>{str(c.proto).toUpperCase()}{c.state ? ` · ${c.state}` : ''}{c.bytes !== undefined ? ` · ↓ ${bytes(c.bytes)} ↑ ${bytes(c.reply_bytes ?? 0)}` : ''}</small></div>
                <div class="sr-req-side">{c.out ? <span class="sr-req-out">{c.out}</span> : <span class="sr-muted sr-small">выход убран</span>}</div>
              </div>
            ))}</div>}
        </Block>
      )}
      {tab === 'traffic' && (
        <Block title="Трафик" count={outs.length || undefined} note="С начала работы панели; история — до 40 точек по 3 секунды">
          {!traffic || !outs.length ? <Empty>Данных о трафике пока нет.</Empty>
            : <div class="sr-list">{outs.map((o) => (
              <div class="sr-row" key={o.name}>
                <div class="sr-row-label"><b>{o.name}</b><small>всего ↓ {bytes(o.totalD)} ↑ {bytes(o.totalU)}</small></div>
                <div class="sr-req-side"><span class="sr-mono">↓ {bytes(o.d)}/с</span> <span class="sr-mono sr-muted">↑ {bytes(o.u)}/с</span></div>
              </div>
            ))}</div>}
        </Block>
      )}
    </Page>
  )
}
