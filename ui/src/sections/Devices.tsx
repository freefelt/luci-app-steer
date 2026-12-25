import { useState } from 'preact/hooks'
import { arr, clientLabel, safeId, str, uniqueKey } from '../model'
import type { Obj, Spec } from '../rpc'
import { canWrite, edit, useStore } from '../store'
import { Block, Btn, Empty, Field, Group, IconBtn, Modal, Page, Row, Seg, Switch, askConfirm } from '../ui/kit'
import { Select } from '../ui/Select'

/* «Клиенты»: именованные устройства и их адреса. Один клиент — это устройство (PS5, камера),
   у которого может быть несколько MAC/IP: провод, Wi-Fi, несколько интерфейсов. Исходные интерфейсы
   перенесены в настройки, как в Andromeda, и здесь больше не показываются. */

const MAC = /^([0-9a-f]{2}:){5}[0-9a-f]{2}$/i
const V4 = /^(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)(\.(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)){3}$/
/** Адрес, подсеть или диапазон IPv4/IPv6 в той форме, что принимает ядро (без ведущих нулей в октетах). */
export function addrOk(s: string): boolean {
  const one = (a: string) => V4.test(a) || (/^[0-9a-f:]+$/i.test(a) && a.includes(':') && a.split('::').length <= 2)
  const [range, ...rest] = s.split('-')
  if (rest.length === 1) return one(range) && one(rest[0]) && range.includes(':') === rest[0].includes(':')
  if (rest.length) return false
  const [a, len, ...more] = s.split('/')
  if (more.length || !one(a)) return false
  if (len === undefined) return true
  const n = Number(len); return /^\d+$/.test(len) && n <= (a.includes(':') ? 128 : 32)
}
const split = (t: string) => t.split(/[\s,]+/).map((x) => x.trim()).filter(Boolean)
const usedBy = (d: Spec | null, id: string) => (d?.rules ?? []).filter((r) => arr(r.for).includes(id)).map((r) => str(r.name) || 'без имени')

export default function Devices() {
  return (
    <Page title="Клиенты" sub="Устройства для правил; один клиент может иметь несколько MAC, адресов и интерфейсов">
      <Clients />
    </Page>
  )
}

export function Lan() {
  const st = useStore(), w = canWrite()
  const lan = st.draft?.lan ?? {}
  const devices = arr(lan.devices).length ? arr(lan.devices) : ['br-lan']
  const oldAddr = arr(lan.addr)
  const outs = st.draft?.outputs ?? {}
  const wan = new Set([...Object.keys(outs), ...Object.values(outs).map((o) => str(o.device)).filter(Boolean)])
  /* Сети клиентов — мосты, порты, VLAN, Wi-Fi; туннели и WAN сюда не годятся (ядро отвергнет петлю). */
  const live = (st.live?.ifaces ?? []).filter((i) => !/wireguard|tun|tap|ppp|gre|vti|ipip|sit|amnezia/i.test(i.kind ?? ''))
  /* Порт ethernet при живом мосте почти всегда — его участник: отдельной сетью клиентов он не бывает. */
  const bridged = live.some((i) => i.kind === 'bridge')
  const ifaces = live.filter((i) => !(bridged && i.kind === 'ethernet' && !i.name.includes('.'))).map((i) => i.name).filter((n) => n !== 'lo' && !wan.has(n) && !wan.has(n.split('.')[0]))
  const all = [...new Set([...devices, ...ifaces])]
  const setDevices = (v: string[]) => edit((d) => {
    d.lan ??= {}
    if (v.length === 1 && v[0] === 'br-lan') delete d.lan.devices; else d.lan.devices = v
    delete d.lan.addr
    if (!Object.keys(d.lan).length) delete d.lan
  })
  const clearOldAddr = () => edit((d) => { delete d.lan?.addr })
  return (
    <Block title="Кого маршрутизируем" note="Правила «все устройства» действуют на устройства из этих сетей. Как в Andromeda: только интерфейсы, без фильтра по адресам.">
      <div class="sr-form">
        <div>
          {all.map((n) => {
            const on = devices.includes(n)
            const ifc = st.live?.ifaces.find((i) => i.name === n)
            const hint = n === 'br-lan' ? 'Основная домашняя сеть' : st.live && !ifc ? 'нет на роутере' : ifc?.kind === 'bridge' ? 'Мост' : ifc?.kind === 'ethernet' ? 'Порт' : ifc?.kind || ''
            return <Row key={n} label={<span class="sr-mono">{n}</span>} hint={hint}>
              <Switch label={n} on={on} disabled={!w || (on && devices.length === 1)} onChange={(v) => setDevices(v ? [...devices, n] : devices.filter((x) => x !== n))} />
            </Row>
          })}
        </div>
        {oldAddr.length > 0 && <div class="sr-callout" style={{ marginTop: 10 }}>
          <b>Старый фильтр адресов больше не используется.</b> Он ограничивал обработку «Только эти адреса». Уберите его, чтобы правила работали для всех клиентов из выбранных интерфейсов.
          <div style={{ marginTop: 8 }}><Btn sm kind="ghost" onClick={clearOldAddr} disabled={!w}>Убрать фильтр адресов</Btn></div>
        </div>}
      </div>
    </Block>
  )
}

function Clients() {
  const st = useStore(), w = canWrite()
  const clients = st.draft?.clients ?? {}
  const [open, setOpen] = useState<string | null>(null)
  const ids = Object.keys(clients)
  return (
    <Block title="Клиенты" count={ids.length || undefined} actions={<Btn sm icon="plus" aria-label="Добавить клиента" disabled={!w} onClick={() => setOpen('')}>Добавить</Btn>}>
      {ids.length ? <div>{ids.map((id) => {
        const c = clients[id], users = usedBy(st.draft, id)
        const what = arr(c.mac).length ? `${arr(c.mac).length} по MAC` : arr(c.addr).length ? arr(c.addr).join(', ') : 'пусто'
        return <Row key={id} label={clientLabel(id, st.draft, st.live)} hint={[what, users.length ? `правила: ${users.join(', ')}` : 'не в правилах'].join(' · ')}>
          <IconBtn icon="pencil" label={`Изменить ${id}`} onClick={() => setOpen(id)} />
        </Row>
      })}</div>
        : <Empty>Клиентов нет. Клиент нужен, чтобы правило действовало только на выбранное устройство — по MAC или по адресам.</Empty>}
      {open !== null && (open === '' || clients[open]) && <ClientEdit id={open} c={open ? clients[open] : {}} onClose={() => setOpen(null)} />}
    </Block>
  )
}

function ClientEdit({ id, c, onClose }: { id: string; c: Obj; onClose: () => void }) {
  const st = useStore(), w = canWrite()
  const [by, setBy] = useState<'mac' | 'addr'>(arr(c.addr).length ? 'addr' : 'mac')
  const [text, setText] = useState((by === 'mac' ? arr(c.mac) : arr(c.addr)).join('\n'))
  const [dnsText, setDnsText] = useState(arr(c.dns).join('\n'))
  const [title, setTitle] = useState(id)
  const isNew = !id
  const key = title.trim() === id ? id : safeId(title.trim() || 'group', 'g')
  const taken = key !== id && !!st.draft?.clients?.[key]
  const items = split(text)
  const bad = items.filter((x) => by === 'mac' ? !MAC.test(x) : !addrOk(x))
  const dnsItems = split(dnsText)
  const badDns = dnsItems.filter((x) => !addrOk(x) || x.includes('/') || x.includes('-'))
  const users = usedBy(st.draft, id)
  const hosts = (st.live?.hosts ?? []).filter((h) => h.mac && !items.some((x) => x.toLowerCase() === h.mac.toLowerCase()))
  const save = () => edit((d) => {
    d.clients ??= {}
    const to = key === id ? id : uniqueKey(key, d.clients)
    const x: Obj = { ...(id ? d.clients[id] : {}) }
    delete x.mac; delete x.addr
    x[by] = by === 'mac' ? items.map((m) => m.toLowerCase()) : items
    if (dnsItems.length) x.dns = dnsItems; else delete x.dns
    if (id && to !== id) {
      // Переименование: ключ группы — её имя в спеке, на него ссылаются правила.
      delete d.clients[id]
      for (const r of d.rules ?? []) if (arr(r.for).includes(id)) r.for = arr(r.for).map((f) => f === id ? to : f)
    }
    d.clients[to] = x
  })
  const remove = () => edit((d) => {
    delete d.clients![id]
    if (!Object.keys(d.clients!).length) delete d.clients
  })
  return (
    <Modal title={isNew ? 'Новый клиент' : id} onClose={onClose}>
      <div class="sr-form">
        <Field label="Название" hint={title.trim() && key !== title.trim() ? `В настройках steer — латиницей: ${key}` : 'Латиница, цифры, «_-.» — так клиента видят правила'}>
          <input disabled={!w} value={title} placeholder="Например, deti" onInput={(e) => setTitle(e.currentTarget.value)} />
        </Field>
        {taken && <p role="alert" class="sr-small sr-callout bad">Клиент «{key}» уже есть</p>}
        <Group label="Как узнавать клиента">
          <Seg full disabled={!w} value={by} onChange={(v) => { setBy(v); setText('') }}
            options={[{ v: 'mac', label: 'По MAC' }, { v: 'addr', label: 'По адресам' }]} />
        </Group>
        <Field label={by === 'mac' ? 'MAC-адреса' : 'Адреса и подсети'}
          hint={by === 'mac' ? 'По одному в строке. MAC узнаёт устройство и по IPv4, и по IPv6' : 'IPv4 и IPv6: адрес, подсеть 192.168.1.64/26 или диапазон. Устройство из одних IPv4 по IPv6 не узнаётся'}>
          <textarea rows={4} class="sr-mono" disabled={!w} value={text} placeholder={by === 'mac' ? 'aa:bb:cc:dd:ee:ff' : '192.168.1.64/26'} onInput={(e) => setText(e.currentTarget.value)} />
        </Field>
        {by === 'mac' && hosts.length > 0 && w && <Group label="Добавить из сети">
          <Select aria-label="Добавить из сети" value="" onChange={(e) => { const m = e.currentTarget.value; if (m) setText([...items, m].join('\n')) }}>
            <option value="">выберите устройство…</option>
            {hosts.map((h) => <option key={h.mac} value={h.mac}>{h.name || h.ip} · {h.mac}</option>)}
          </Select>
        </Group>}
        {bad.length > 0 && <p role="alert" class="sr-small sr-callout bad">{by === 'mac' ? 'Не MAC' : 'Не адрес'}: {bad.join(', ')}</p>}
        <Field label="DNS этого клиента" hint="Эти DNS-адреса разрешены клиенту всегда: DNS Guard их не блокирует и не перенаправляет. По одному в строке.">
          <textarea rows={3} class="sr-mono" disabled={!w} value={dnsText} placeholder="192.168.13.2" onInput={(e) => setDnsText(e.currentTarget.value)} />
        </Field>
        {badDns.length > 0 && <p role="alert" class="sr-small sr-callout bad">Не адрес DNS: {badDns.join(', ')}</p>}
        <div class="sr-modal-actions">
          {!isNew && <Btn kind="danger" disabled={!w || users.length > 0} title={users.length ? `Используют правила: ${users.join(', ')}` : undefined} onClick={() => { void askConfirm(`Удалить клиента «${id}»?`, { title: 'Удалить клиента?', ok: 'Удалить', danger: true }).then((ok) => { if (ok) { remove(); onClose() } }) }}>Удалить</Btn>}
          <span style={{ flex: 1 }} />
          <Btn onClick={onClose}>Отмена</Btn>
          <Btn kind="primary" disabled={!w || !items.length || bad.length > 0 || badDns.length > 0 || taken || (isNew && !title.trim())} onClick={() => { save(); onClose() }}>Готово</Btn>
        </div>
        {users.length > 0 && <p class="sr-small sr-muted">Удалить нельзя, пока клиента используют правила: {users.join(', ')}.</p>}
      </div>
    </Modal>
  )
}
