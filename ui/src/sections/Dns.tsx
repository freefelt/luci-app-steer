import { useEffect, useState } from 'preact/hooks'
import type { ComponentChildren } from 'preact'
import { Icon } from '../icons'
import { canWrite, edit, getStore, useStore } from '../store'
import { DnsBindings } from './DnsBindings'
import { arr, coreAtLeast, isConnection, isGenerated, outTitle, safeId, str, uniqueKey } from '../model'
import { hasMethod, rpc, type DnsUp, type Obj, type Spec } from '../rpc'
import { Block, Btn, Field, Group, IconBtn, ListText, Modal, Page, Seg, State, SvcIco, Switch } from '../ui/kit'
import { Select } from '../ui/Select'
import { Num } from '../ui/Num'

/* ── Протоколы и провайдеры ─────────────────────────────────────────────── */
const PROTO: [RegExp, string][] = [[/^https:/, 'DoH'], [/^h3:/, 'DoH3'], [/^tls:/, 'DoT'], [/^quic:/, 'DoQ'], [/^tcp:/, 'TCP'], [/^(udp:|\d)/, 'UDP']]
const protoOf = (url: string) => PROTO.find(([r]) => r.test(url))?.[1] ?? '?'
const PROVIDERS: { id: string; name: string; color: string; mark: string; host: RegExp; ips: string[]; urls: Record<string, string> }[] = [
  { id: 'cloudflare', name: 'Cloudflare', color: '#f38020', mark: 'CF', host: /cloudflare|one\.one|1\.1\.1\.1/, ips: ['1.1.1.1', '1.0.0.1'],
    urls: { DoH: 'https://cloudflare-dns.com/dns-query', DoT: 'tls://one.one.one.one', DoH3: 'h3://cloudflare-dns.com/dns-query' } },
  { id: 'adguard', name: 'AdGuard', color: '#68bc71', mark: 'AG', host: /adguard/, ips: ['94.140.14.14', '94.140.15.15'],
    urls: { DoH: 'https://dns.adguard-dns.com/dns-query', DoT: 'tls://dns.adguard-dns.com', DoQ: 'quic://dns.adguard-dns.com' } },
  { id: 'google', name: 'Google', color: '#4285f4', mark: 'G', host: /dns\.google|8\.8\.8\.8/, ips: ['8.8.8.8', '8.8.4.4'],
    urls: { DoH: 'https://dns.google/dns-query', DoT: 'tls://dns.google', DoH3: 'h3://dns.google/dns-query' } },
  { id: 'yandex', name: 'Яндекс', color: '#fc3f1d', mark: 'Я', host: /yandex/, ips: ['77.88.8.8', '77.88.8.1'],
    urls: { DoH: 'https://common.dot.dns.yandex.net/dns-query', DoT: 'tls://common.dot.dns.yandex.net' } },
  { id: 'quad9', name: 'Quad9', color: '#d6006e', mark: 'Q9', host: /quad9|9\.9\.9\.9/, ips: ['9.9.9.9', '149.112.112.112'],
    urls: { DoH: 'https://dns.quad9.net/dns-query', DoT: 'tls://dns.quad9.net' } },
]
const providerOf = (url: string) => PROVIDERS.find((p) => p.host.test(url))
const hostOf = (url: string) => url.replace(/^\w+:\/\//, '').replace(/\/.*$/, '')
/** Имя на карточке: у серверов из пресетов (ключ вида cloudflare_doh) — имя провайдера, у остальных — их ключ. */
const titleOf = (key: string, url: string) => { const p = providerOf(url); return p && (key === p.id || key.startsWith(p.id + '_')) ? p.name : key }
const NAME_RE = /^[A-Za-z0-9][A-Za-z0-9_-]{0,31}$/
/** Переименовать сервер: ключ в upstreams и все ссылки на него (upstream, other, группы, dns правил). */
function renameUp(d: Spec, from: string, to: string) {
  const dns = d.dns as Obj; const ups = dns.upstreams as Ups
  const next: Ups = {}
  for (const [k, v] of Object.entries(ups)) next[k === from ? to : k] = v
  dns.upstreams = next
  if (dns.upstream === from) dns.upstream = to
  if (dns.other === from) dns.other = to
  for (const g of Object.values(next)) if (isGroup(g)) g.servers = arr(g.servers).map((x) => (x === from ? to : x))
  for (const r of d.rules ?? []) if (r.dns === from) r.dns = to
}

/* ── Модель: основной набор серверов = dns.upstream (группа или один сервер) ── */
type Ups = Record<string, Obj>
const upsOf = (d: Spec | null): Ups => ((d?.dns as Obj | undefined)?.upstreams as Ups | undefined) ?? {}
const isGroup = (u: Obj | undefined) => !!u && Array.isArray(u.servers)
function mainSet(d: Spec | null): { group: string | null; servers: string[]; mode: string } {
  const dns = (d?.dns as Obj | undefined) ?? {}
  const main = str(dns.upstream)
  const u = upsOf(d)[main]
  if (isGroup(u)) return { group: main, servers: arr(u.servers), mode: str(u.mode) || 'failover' }
  return { group: null, servers: main ? [main] : [], mode: 'failover' }
}
/** Записать основной набор: один сервер — прямо в upstream, несколько — в группу (failover|race). */
function setMain(d: Spec, servers: string[], mode?: string) {
  d.dns ??= {}
  const dns = d.dns as Obj
  dns.upstreams ??= {}
  const ups = dns.upstreams as Ups
  const cur = mainSet(d)
  if (servers.length <= 1 && !cur.group) { if (servers[0]) dns.upstream = servers[0]; else delete dns.upstream; return }
  const g = cur.group ?? uniqueKey('main', ups)
  if (!servers.length) { delete ups[g]; delete dns.upstream; return }
  ups[g] = { ...(ups[g] ?? {}), servers, mode: mode ?? cur.mode }
  dns.upstream = g
}

export default function Dns() {
  const st = useStore()
  const w = canWrite()
  const d = st.draft
  const dns = (d?.dns as Obj | undefined) ?? {}
  const ups = upsOf(d)
  const servers = Object.entries(ups).filter(([, u]) => !isGroup(u))
  const main = mainSet(d)
  const ordered = [...main.servers.map((n) => [n, ups[n]] as [string, Obj]).filter(([, u]) => u && !isGroup(u)), ...servers.filter(([n]) => !main.servers.includes(n))]
  const [log, setLog] = useState<DnsUp[] | null>(null)
  const [cfg, setCfg] = useState<string | null>(null)
  const [add, setAdd] = useState(false)
  useEffect(() => {
    let stop = false, t = 0
    const tick = async () => { try { const r = await rpc.dnsLog(); if (!stop) setLog(r.upstreams ?? []) } catch { /* позже */ } if (!stop) t = window.setTimeout(tick, 5000) }
    void tick(); return () => { stop = true; clearTimeout(t) }
  }, [])
  const used = (n: string) => main.servers.includes(n)
  const toggle = (n: string) => edit((x) => { const m = mainSet(x); setMain(x, m.servers.includes(n) ? m.servers.filter((s) => s !== n) : [...m.servers, n]) })
  const up = (n: string) => edit((x) => { const m = mainSet(x).servers.slice(); const i = m.indexOf(n); if (i > 0) { [m[i - 1], m[i]] = [m[i], m[i - 1]]; setMain(x, m) } })
  const set = (k: string, v: unknown) => edit((x) => { x.dns ??= {}; const o = x.dns as Obj; if (v === undefined || v === '') delete o[k]; else o[k] = v as never })

  return (
    <Page title="DNS" sub="Через какие серверы роутер узнаёт адреса сайтов. Запросы шифруются — на устройствах ничего настраивать не нужно.">
      <Block title="Серверы" count={servers.length}
        note={main.servers.length > 1 ? (main.mode === 'race' ? 'Запрос уходит на все включённые серверы — берётся самый быстрый ответ.' : 'Сначала сервер №1; если он молчит — следующий по номеру.') : main.servers.length ? 'Включите несколько серверов — будет резерв.' : 'Ни один сервер не включён — сайты из правил спрашиваются у DNS провайдера.'}
        actions={<>
          {main.servers.length > 1 && <Seg value={main.mode === 'race' ? 'race' : 'failover'} disabled={!w} onChange={(v) => edit((x) => setMain(x, mainSet(x).servers, v))}
            options={[{ v: 'failover', label: 'По очереди' }, { v: 'race', label: 'Сразу все' }]} />}
          {w && <Btn sm icon="plus" aria-label="Добавить сервер DNS" onClick={() => setAdd(true)}>Добавить</Btn>}
        </>}>
        <div class="sr-grid sr-grid-3">
          {ordered.map(([n, u]) => {
            const url = str(u.url)
            const p = providerOf(url)
            const l = log?.find((x) => x.name === n)
            const tone = !l ? 'idle' : (l.fail ?? 0) > (l.ok ?? 0) ? 'bad' : (l.ok ?? 0) > 0 || l.state === 'ready' ? 'ok' : 'idle'
            const idx = main.servers.indexOf(n)
            return (
              <div key={n} class={`sr-tile sr-dns${used(n) ? ' on' : ''}`}>
                <button type="button" class="sr-open" aria-label={`Настроить: ${n}`} onClick={() => setCfg(n)} />
                <div class="sr-conn2-head">
                  <SvcIco color={p?.color ?? '#475569'} mark={p?.mark ?? hostOf(url).slice(0, 2).toUpperCase()} />
                  <div class="sr-conn2-id"><div class="sr-tile-name">{idx >= 0 && main.servers.length > 1 && <span class="sr-dns-num">{idx + 1}</span>}{titleOf(n, url)}</div><div class="sr-tile-sub">{hostOf(url)}</div></div>
                  <span class="sr-above"><Switch on={used(n)} label="Использовать" disabled={!w} onChange={() => toggle(n)} /></span>
                </div>
                <div class="sr-conn2-facts">
                  <span class="sr-proto">{protoOf(url)}</span>
                  <span>{u.out ? `через ${outTitle(str(u.out), d?.outputs?.[str(u.out)])}` : 'напрямую'}</span>
                  {u.fragment ? <span>фрагментация TLS</span> : null}
                  {arr(u.ips).length ? <span>{arr(u.ips).join(', ')}</span> : null}
                  {!/^(udp|tcp):|^\d/.test(url) && !arr(u.ips).length && !arr(u.bootstrap).length && !arr(dns.bootstrap).length && <span class="sr-warn-fact">нет IP и Bootstrap — ядро не примет</span>}
                </div>
                <div class="sr-tile-foot">
                  <State tone={tone} text={!l ? 'нет данных' : tone === 'bad' ? 'ошибки' : l.last_ms ? `отвечает · ${l.last_ms} мс` : 'готов'} />
                  <span class="sr-above" style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                    {l && <span>{l.ok ?? 0} отв.{l.fail ? ` · ${l.fail} ошиб.` : ''}</span>}
                    {w && idx > 0 && <IconBtn icon="up" label="Поставить раньше" onClick={() => up(n)} />}
                  </span>
                </div>
              </div>
            )
          })}
          {!servers.length && <div class="sr-muted sr-small">Своих серверов нет — роутер спрашивает DNS провайдера.{w && " Добавьте сервер, чтобы шифровать запросы."}</div>}
        </div>
      </Block>

      <div class="sr-cols">
        <Block title="Как отвечать устройствам">
          <Seg full value={str(dns.mode) === 'realip' ? 'realip' : 'fakeip'} disabled={!w} onChange={(v) => set('mode', v)}
            options={[{ v: 'fakeip', label: 'Точнее по доменам' }, { v: 'realip', label: 'Настоящие адреса сайтов' }]} />
          <p class="sr-small sr-muted" style={{ marginTop: 8 }}>
            {str(dns.mode) === 'realip'
              ? 'Устройства получают настоящие IP. Совместимо со всем, но сайты на общих адресах (CDN) могут попасть не в то правило.'
              : 'Устройства получают временный адрес, по которому роутер точно знает домен. Самая точная маршрутизация по сайтам.'}
          </p>
          <div class="sr-form" style={{ marginTop: 10 }}>
            <Row2 label="Кэш ответов" hint={Number(dns.cache ?? 0) > 0 ? `Повторные запросы — мгновенно · ${dns.cache} записей` : 'Повторные запросы — мгновенно'}>
              <Switch on={Number(dns.cache ?? 0) > 0} disabled={!w} label="Кэш" onChange={(v) => set('cache', v ? 2048 : undefined)} />
            </Row2>
            {Number(dns.cache ?? 0) > 0 && <CacheTtl dns={dns} disabled={!w} />}
            {str(dns.mode) !== 'realip' && <Row2 label="Трассировка видит настоящие узлы" hint="traceroute к сайту под правилом показывает путь, а не один временный адрес">
              <Switch on={dns.traceroute_hops === true} disabled={!w} label="Трассировка" onChange={(v) => set('traceroute_hops', v || undefined)} />
            </Row2>}
            <Row2 label="Клиенты Tailscale и ZeroTier" hint="Устройства в tailnet, в том числе телефон через exit-node, идут по правилам как домашние">
              <Switch on={!!dns.mesh_clients} disabled={!w} label="Клиенты Tailscale и ZeroTier" onChange={(v) => set('mesh_clients', v || undefined)} />
            </Row2>
          </div>
        </Block>
        <Block title="Дополнительно">
          <div class="sr-form">
            <Field label="Для сайтов вне правил" hint={str(dns.other) ? 'Если сервер молчит — запрос всё равно уйдёт DNS провайдера, интернет не пропадёт' : 'Как сейчас: DNS роутера, то есть провайдера'}>
              <Select disabled={!w} value={str(dns.other)} onChange={(e) => set('other', (e.target as HTMLSelectElement).value)}>
                <option value="">DNS провайдера</option>
                {main.group && <option value={main.group}>те же, что выше ({main.servers.length})</option>}
                {Object.keys(ups).filter((k) => k !== main.group).map((k) => <option key={k} value={k}>{titleOf(k, str(ups[k].url))}{ups[k].url ? ` · ${protoOf(str(ups[k].url))}` : ' (группа)'}</option>)}
              </Select>
            </Field>
            <Field label="Bootstrap DNS" hint="Обычный DNS, которым роутер узнаёт адреса самих DoH/DoT/DoQ-серверов (если у сервера не указан IP). Например 1.1.1.1, 77.88.8.8">
              <ListText disabled={!w} class="sr-mono" value={arr(dns.bootstrap)} placeholder="1.1.1.1, 77.88.8.8" onChange={(v) => set('bootstrap', v)} />
            </Field>
          </div>
        </Block>
      </div>

      <Guard />

      {coreAtLeast(st.state?.core.version, '2.7.0') && hasMethod('dns_map') && st.base?.dns?.export_map !== false && dns.export_map !== false &&
        <DnsBindings key={st.state?.rev} />}
      {add && <AddServer onClose={() => setAdd(false)} />}
      {cfg && <ServerCfg name={cfg} onClose={() => setCfg(null)} />}
    </Page>
  )
}

const Row2 = ({ label, hint, children }: { label: string; hint?: string; children: ComponentChildren }) => (
  <div class="sr-row"><div class="sr-row-label">{label}{hint && <small>{hint}</small>}</div><div>{children}</div></div>
)

function AddServer({ onClose }: { onClose: () => void }) {
  const st = useStore()
  const [own, setOwn] = useState('')
  const exists = (url: string) => Object.values(upsOf(st.draft)).some((u) => str(u.url) === url)
  const [nm, setNm] = useState('')
  const addUrl = (url: string, ips: string[] = [], id?: string) => edit((x) => {
    x.dns ??= {}; const o = x.dns as Obj; o.upstreams ??= {}
    const ups = o.upstreams as Ups
    const n = uniqueKey(id ?? (NAME_RE.test(nm.trim()) ? nm.trim() : safeId(hostOf(url).split('.').slice(-2, -1)[0] ?? 'dns', 'dns')), ups)
    ups[n] = { url, ...(ips.length ? { ips } : {}) }
    setMain(x, [...mainSet(x).servers, n])
  })
  const v = own.trim()
  const ownOk = /^(https|tls|quic|h3|tcp|udp):\/\/\S+$/.test(v) || /^\d+\.\d+\.\d+\.\d+$/.test(v)
  return (
    <Modal title="Добавить DNS-сервер" onClose={onClose} wide>
      <div class="sr-dns-presets">
        {PROVIDERS.map((p) => (
          <div key={p.id} class="sr-dns-preset">
            <SvcIco color={p.color} mark={p.mark} /><b>{p.name}</b><span class="sr-muted sr-small sr-mono">{p.ips[0]}</span>
            <span class="sr-chips" style={{ marginLeft: 'auto' }}>
              {Object.entries(p.urls).map(([proto, url]) => {
                const has = exists(url)
                return <button type="button" key={proto} class={`sr-chip sr-chip-btn${has ? ' on' : ''}`} disabled={has || !canWrite()} title={url} onClick={() => addUrl(url, p.ips, `${p.id}_${proto.toLowerCase()}`)}>{has && <Icon name="check" size={12} />}{proto}</button>
              })}
            </span>
          </div>
        ))}
      </div>
      <p class="sr-small sr-muted" style={{ margin: '10px 0 12px' }}>DoH — работает почти везде · DoT — чуть быстрее · DoQ и DoH3 — по QUIC, хороши на нестабильной связи</p>
      <Field label="Свой сервер" hint="https://…/dns-query, tls://хост, quic://хост, h3://… или IP обычного DNS">
        <div style={{ display: 'flex', gap: 8 }}>
          <input aria-label="Название сервера" style={{ width: 160, flex: 'none' }} value={nm} placeholder="Название" title="Латиница, цифры, _ и -" onInput={(e) => setNm((e.target as HTMLInputElement).value)} />
          <input aria-label="Адрес сервера" class="sr-mono" value={own} placeholder="https://dns.example.net/dns-query" onInput={(e) => setOwn((e.target as HTMLInputElement).value)} />
          <Btn kind="primary" disabled={!ownOk || !canWrite() || (!!nm.trim() && !NAME_RE.test(nm.trim()))} onClick={() => { addUrl(/^\d/.test(v) ? `udp://${v}` : v); setOwn(''); setNm('') }}>Добавить</Btn>
        </div>
      </Field>
      <div style={{ textAlign: 'right', marginTop: 14 }}><Btn onClick={onClose}>Готово</Btn></div>
    </Modal>
  )
}

function ServerCfg({ name: initial, onClose }: { name: string; onClose: () => void }) {
  const st = useStore()
  const [name, setName] = useState(initial)
  const [nm, setNm] = useState(initial)
  const w = canWrite()
  const u = upsOf(st.draft)[name]
  if (!u) return null
  const url = str(u.url)
  const p = providerOf(url)
  const set = (k: string, v: unknown) => edit((x) => { const o = upsOf(x)[name]; if (v === undefined || v === '' || v === false) delete o[k]; else o[k] = v as never })
  const conns = Object.entries(st.draft?.outputs ?? {}).filter(([n, o]) => isConnection(o) && !isGenerated(n))
  const usedBy = [...(st.draft?.rules ?? []).filter((r) => str(r.dns) === name).map((r) => `правило «${str(r.name)}»`), ...(str((st.draft?.dns as Obj | undefined)?.other) === name ? ['сайты вне правил'] : [])]
  const remove = () => {
    if (usedBy.length) return
    edit((x) => {
      setMain(x, mainSet(x).servers.filter((s) => s !== name))
      const ups = upsOf(x); delete ups[name]
      for (const g of Object.values(ups)) if (isGroup(g)) g.servers = arr(g.servers).filter((s) => s !== name)
    })
    onClose()
  }
  return (
    <Modal title={<span style={{ display: 'inline-flex', alignItems: 'center', gap: 10 }}><SvcIco color={p?.color ?? '#475569'} mark={p?.mark ?? 'DNS'} />{titleOf(name, url)}<span class="sr-badge">{protoOf(url)}</span></span>} onClose={onClose}>
      <div class="sr-form">
        <Field label="Название" hint={nm.trim() !== name && !NAME_RE.test(nm.trim()) ? 'Латиница, цифры, _ и -, до 32 знаков' : nm.trim() !== name && upsOf(st.draft)[nm.trim()] ? 'Такое имя уже есть' : 'Так сервер называется в настройках и в списках выбора'}>
          <input disabled={!w} value={nm} onInput={(e) => setNm((e.target as HTMLInputElement).value)}
            onBlur={() => { const t = nm.trim(); if (t !== name && NAME_RE.test(t) && !upsOf(getStore().draft)[t]) { edit((x) => renameUp(x, name, t)); setName(t) } else setNm(name) }} />
        </Field>
        <Field label="Адрес"><input class="sr-mono" disabled={!w} value={url} onInput={(e) => set('url', (e.target as HTMLInputElement).value.trim())} /></Field>
        <Field label="Каким путём ходить" hint="Через подключение — если провайдер блокирует DNS-серверы">
          <Select disabled={!w} value={str(u.out)} onChange={(e) => set('out', (e.target as HTMLSelectElement).value)}>
            <option value="">напрямую</option>{conns.map(([n, o]) => <option key={n} value={n}>через {outTitle(n, o)}</option>)}
          </Select>
        </Field>
        <Field label="IP сервера" hint="Если указан — Bootstrap DNS для этого сервера не нужен">
          <ListText class="sr-mono" disabled={!w} value={arr(u.ips)} placeholder="1.1.1.1, 1.0.0.1" onChange={(v) => set('ips', v)} />
        </Field>
        {!/^(udp|tcp):|^\d/.test(url) && !arr(u.ips).length && <Field label="Bootstrap для этого сервера" hint="Обычный DNS, которым узнать адрес сервера. Пусто — общий Bootstrap DNS">
          <ListText class="sr-mono" disabled={!w} value={arr(u.bootstrap)} placeholder="общий" onChange={(v) => set('bootstrap', v)} />
        </Field>}
        {/^(https|tls):/.test(url) && (
          <div class="sr-row"><div class="sr-row-label">Фрагментировать TLS<small>Помогает, если провайдер режет DoH/DoT по имени сервера</small></div>
            <Switch on={!!u.fragment} disabled={!w} label="Фрагментация" onChange={(v) => set('fragment', v || undefined)} /></div>
        )}
        {usedBy.length > 0 && <p class="sr-small sr-muted">Используется: {usedBy.join(', ')}</p>}
        <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: 4 }}>
          {w ? (usedBy.length
            ? <span class="sr-small sr-muted">Удалить нельзя — сервер используют: {usedBy.join(', ')}</span>
            : <Btn sm kind="danger" icon="trash" onClick={remove}>Удалить</Btn>) : <span />}
          <Btn kind="primary" onClick={onClose}>Готово</Btn>
        </div>
      </div>
    </Modal>
  )
}

/* Кэш: число записей и сроки жизни ответов. Умолчания ядра — 10…3600 с, отрицательный 30 с. */
function CacheTtl({ dns, disabled }: { dns: Obj; disabled: boolean }) {
  const ttl = (dns.cache_ttl && typeof dns.cache_ttl === 'object' ? dns.cache_ttl : {}) as Obj
  const setTtl = (k: 'min' | 'max' | 'negative', v: number | undefined) => edit((x) => {
    x.dns ??= {}; const t: Obj = { ...((x.dns.cache_ttl as Obj) ?? {}) }
    if (v === undefined) delete t[k]; else t[k] = v
    if (Object.keys(t).length) x.dns.cache_ttl = t; else delete x.dns.cache_ttl
  })
  const bad = typeof ttl.min === 'number' && typeof ttl.max === 'number' && ttl.min > ttl.max
  return (
    <details class="sr-details">
      <summary><Icon name="chevron" size={16} />Размер и сроки кэша</summary>
      <div class="sr-form" style={{ marginTop: 12 }}>
        <Num label="Записей" hint="Сколько ответов помнить, до 100000" min={1} max={100000} placeholder="2048" disabled={disabled} value={dns.cache}
          onChange={(v) => edit((x) => { x.dns ??= {}; x.dns.cache = v ?? 2048 })} />
        <div class="sr-form-2">
          <Num label="Не меньше, с" hint="Пусто — 10" min={0} max={86400} placeholder="10" disabled={disabled} value={ttl.min} onChange={(v) => setTtl('min', v)} />
          <Num label="Не больше, с" hint="Пусто — 3600" min={1} max={604800} placeholder="3600" disabled={disabled} value={ttl.max} onChange={(v) => setTtl('max', v)} />
          <Num label="«Нет такого имени», с" hint="Пусто — 30" min={0} max={86400} placeholder="30" disabled={disabled} value={ttl.negative} onChange={(v) => setTtl('negative', v)} />
        </div>
        {bad && <p role="alert" class="sr-small sr-callout bad">«Не меньше» больше, чем «не больше» — ядро такое не примет.</p>}
      </div>
    </details>
  )
}


/* ── DNS Guard: главный DNS, чужие DNS и исключения ───────────────────────────── */
function Guard() {
  const st = useStore(), w = canWrite()
  const dns = (st.draft?.dns as Obj | undefined) ?? {}
  const g = (dns.guard as Obj | undefined) ?? {}
  const on = g.enabled === true
  const mode = str(g.other) || 'block'
  const setG = (k: string, v: unknown) => edit((x) => {
    x.dns ??= {}
    const d = x.dns as Obj
    const q = (d.guard as Obj | undefined) ?? {}
    if (v === undefined || v === '') delete q[k]
    else q[k] = v as never
    if (Object.keys(q).length) d.guard = q
    else delete d.guard
  })
  return (
    <Block title="DNS Guard" note="Главный DNS разрешён всегда. Остальные DNS клиентов — по выбранному режиму; можно перечислить всегда разрешённые адреса. Пока только IPv4.">
      <div class="sr-form">
        <Row2 label="Перехватывать DNS клиентов" hint={on ? 'Главный DNS и разрешённые адреса пропускаются, остальные — по режиму' : 'Выключено — DNS клиентов обрабатывает обычный заворот Steer'}>
          <Switch on={on} disabled={!w} label="DNS Guard" onChange={(v) => setG('enabled', v || undefined)} />
        </Row2>
        {on && <>
          <Field label="Главный DNS" hint="IPv4-адрес обычного DNS-фильтра на порту 53: AdGuard Home, Pi-hole и другие">
            <input class="sr-mono" disabled={!w} value={str(g.main)} placeholder="192.168.1.2" onInput={(e) => setG('main', e.currentTarget.value.trim())} />
          </Field>
          <Group label="Остальные DNS">
            <Seg full value={mode} disabled={!w} onChange={(v) => setG('other', v)} options={[
              { v: 'block', label: 'Блокировать' },
              { v: 'redirect', label: 'На главный' },
              { v: 'allow', label: 'Разрешить' },
            ]} />
            <p class="sr-small sr-muted" style={{ marginTop: 6 }}>
              {mode === 'block' ? 'DNS, кроме главного и разрешённых, отклоняются.'
                : mode === 'redirect' ? 'DNS, кроме главного и разрешённых, перенаправляются на главный.'
                : 'DNS не перехватывается; дальше работают обычные правила Steer.'}
            </p>
          </Group>
          <Row2 label="Только внешние DNS" hint="DNS роутера и локальные адреса не трогать">
            <Switch on={!!g.only_external} disabled={!w} label="Только внешние DNS" onChange={(v) => setG('only_external', v || undefined)} />
          </Row2>
          <Row2 label="Блокировать DoT" hint="TCP 853; доступно только в режиме «Блокировать»">
            <Switch on={!!g.block_dot} disabled={!w || mode !== 'block'} label="Блокировать DoT" onChange={(v) => setG('block_dot', v || undefined)} />
          </Row2>
          <Field label="Всегда разрешённые DNS" hint="Адреса DNS-серверов через запятую; они не блокируются и не перенаправляются">
            <ListText disabled={!w} class="sr-mono" value={arr(g.allow)} placeholder="1.1.1.1, 8.8.8.8" onChange={(v) => setG('allow', v)} />
          </Field>
        </>}
        <details class="sr-details" style={{ marginTop: 10 }}>
          <summary>Как встроить DNS-фильтр: AdGuard Home, Pi-hole или другой</summary>
          <div class="sr-small" style={{ marginTop: 6 }}>
            <p>Цепочка: клиенты → главный DNS (фильтр) → его upstream-сервер → интернет. Если после фильтра нужны доменные правила и fake-IP Steer, укажите его upstream-сервером адрес роутера на порту 5300: для AdGuard Home — <span class="sr-mono">IP-роутера:5300</span>, для Pi-hole — <span class="sr-mono">IP-роутера#5300</span>. Тогда запросы идут через <span class="sr-mono">steer dnsd</span>, и доменные правила и fake-IP Steer работают.</p>
            <ol>
              <li>В поле «Главный DNS» укажите IPv4-адрес фильтра.</li>
              <li>Включите DNS Guard. Если DHCP раздаёт клиентам DNS роутера, выберите «На главный»: «Блокировать» отрежет запросы к DNS роутера, если только DHCP не раздаёт адрес самого фильтра.</li>
              <li>В фильтре задайте upstream-сервером Steer: <span class="sr-mono">IP-роутера:5300</span> (AdGuard Home) или <span class="sr-mono">IP-роутера#5300</span> (Pi-hole), а не внешний DNS.</li>
              <li>Убедитесь, что нет петли: dnsmasq и <span class="sr-mono">dns.other</span> не должны возвращать запросы обратно в фильтр или в <span class="sr-mono">steer dnsd</span>.</li>
            </ol>
            <p>AdGuard Home/Pi-hole при этом видит реальные IP клиентов: DNS Guard сохраняет исходный адрес. <span class="sr-mono">steer dnsd</span> видит запросы как запросы одного IP фильтра: его счётчики клиентов и журнал DNS будут считать всё одним клиентом. Но привязка правил Steer (<span class="sr-mono">for</span>) применяется в nftables по реальному IP устройства, поэтому доменные правила маршрутизации для конкретных клиентов продолжают различаться. Если upstream фильтра ведёт во внешний DNS напрямую, доменные правила и fake-IP Steer для этих запросов не работают.</p>
            <p>DNS Guard пока только IPv4. DoH/DoQ он не блокирует; DoT блокируется только в режиме «Блокировать» с включённой опцией.</p>
          </div>
        </details>
      </div>
    </Block>
  )
}
