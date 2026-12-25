import { useEffect, useRef, useState } from 'preact/hooks'
import { equal } from '../diff'
import { catalogServices, coreAtLeast, countryName, listNameFor, listObjFor, outTitle, str } from '../model'
import { flagOf } from '../nodes'
import { hasMethod, rpc, RpcError, type Obj, type XsNode, type XsRate, type XsStatus, type XsSub } from '../rpc'
import { addFile, apply, beginImport, cancelImport, canWrite, changes, edit, finishImport, load, setFlash, useStore } from '../store'
import { allowedSvc, rememberSub } from '../xsServices'
import { xsError, xsKeys, xsTrust, xsUpgrade } from '../xsteer'
import { Block, Btn, Field, FileTextBtn, Group, Row, SecretField, Seg, Spin, State, Switch, askConfirm } from '../ui/kit'
import { Num } from '../ui/Num'
import { Select } from '../ui/Select'

const reason = (e: unknown) => e instanceof RpcError ? e.message : 'Не удалось получить ответ от роутера.'
const update = (name: string, fn: (x: Obj) => void) => edit(d => fn(d.outputs![name]))

function useAccess(method: Parameters<typeof rpc.xsAccess>[0]) {
  const [allowed, setAllowed] = useState(false)
  useEffect(() => {
    let active = true
    if (hasMethod(method)) rpc.xsAccess(method).then(r => { if (active) setAllowed(r.access === true) }, () => {})
    return () => { active = false }
  }, [method])
  return allowed && canWrite()
}

export function XsImportForm({ name, onCreated }: { name: string; onCreated?: (name: string) => void }) {
  const st = useStore(), upgrade = xsUpgrade(st.state), w = canWrite()
  const [data, setData] = useState(''), [pin, setPin] = useState('')
  const [busy, setBusy] = useState(false), [error, setError] = useState('')
  const [pending, setPending] = useState<string[]>([]), [waiting, setWaiting] = useState('')
  const v2 = data.startsWith('xs2://2/'), old = /^xs:\/\//i.test(data)
  const sub = /^https:\/\/[^\s/]+\/sub\/[A-Za-z0-9_-]+\/[A-Za-z0-9_-]+$/.test(data)
  const config = /\[Interface\]/i.test(data) && /\[Peer\]/i.test(data)
  const requests = pending.filter(n => onCreated ? !(n in (st.draft?.outputs ?? {})) : n === name)
  const subscribe = useAccess('xsteer_sub_import')
  const begin = useAccess('xsteer_import'), resume = useAccess('xsteer_enroll'), cleanup = useAccess('xsteer_cleanup')
  const mayImport = cleanup && (waiting ? resume : sub ? subscribe : begin || subscribe) && !busy && !st.applying
  const mounted = useRef(true)
  useEffect(() => () => { mounted.current = false }, [])
  useEffect(() => {
    if (upgrade || !w || !hasMethod('xsteer_pending')) return
    let done = false
    rpc.xsPending().then(r => { if (!done) setPending(r.outputs) }).catch(e => { if (!done) setError(reason(e)) })
    return () => { done = true }
  }, [upgrade, w])
  const accept = (text: string) => {
    setData(text.trim()); setPin(''); setError('')
  }
  const run = async () => {
    if (!mayImport) return
    const out = waiting || name
    const id = beginImport(out)
    setBusy(true); setError('')
    try {
      const result = await (waiting ? rpc.xsEnroll(out, id) : sub ? rpc.xsSubImport(out, data, id) : rpc.xsImport(out, data, v2 ? pin : '', id))
      setData(''); setPin('')
      if (result.pending) {
        finishImport(id)
        if (waiting) setError('Заявка ещё не одобрена. Проверьте позже.')
        setWaiting(out); setPending(cur => [...new Set([...cur, out])]); return
      }
      if (!mounted.current || !result.conf || !finishImport(id, result.conf)) {
        await cancelImport(id)
        return
      }
      setWaiting(''); setPending(cur => cur.filter(n => n !== out))
      edit(d => {
        d.outputs ??= {}
        const o = d.outputs[out] ??= { kind: 'xsteer' }
        for (const k of xsKeys) {
          if (result.protocol === 1 && (k === 'stream' || k === 'stream_port')) continue
          delete o[k]
        }
        o.conf = result.conf
        if (result.protocol === 2) o.transport = 'auto'
      })
      onCreated?.(out)
    } catch (e) {
      await cancelImport(id)
      setError(reason(e))
      if (e instanceof RpcError && e.code === 'pending') { setWaiting(out); setData(''); setPin('') }
    } finally { setBusy(false) }
  }
  return <div class="sr-form">
    {waiting ? <>
      <State tone="warn" text={'Ждём одобрения · ' + waiting} />
      <p class="sr-small sr-sec">Заявка сохранена на роутере. После одобрения провайдером продолжите с тем же ключом.</p>
      <div class="sr-xs-actions">
        <Btn kind="primary" disabled={!mayImport} onClick={run}>{busy ? 'Проверяю…' : 'Проверить одобрение'}</Btn>
        <Btn disabled={busy} onClick={() => { setWaiting(''); setError('') }}>К импорту</Btn>
      </div>
    </> : <>
      {requests.map(n => <div key={n}><Btn sm disabled={!resume || busy} onClick={() => { accept(''); setWaiting(n) }}>Продолжить заявку · {n}</Btn></div>)}
      <SecretField label={upgrade ? 'Ссылка или профиль xsteer 1' : 'Подписка, приглашение или профиль'}
        hint={config ? 'Файл конфигурации загружен' : sub ? 'Подписка Steer · …' + data.slice(-4) : upgrade || 'Ссылка подписки https://…/sub/…, приглашение xs2:// или файл .conf'}
        placeholder={upgrade ? 'xs://…' : 'https://…/sub/… или xs2://2/…'} value={data} masked={!!config} disabled={!mayImport} onText={accept} />
      {sub && <p class="sr-small sr-sec">Роутер зарегистрируется в подписке как отдельное устройство. Ссылка хранится на роутере с правами 0600 и не показывается целиком.</p>}
      {v2 && !upgrade && <Field label="PIN" hint="Если указан в приглашении. Нужна libargon2 на роутере.">
        <input type="password" autoComplete="new-password" disabled={!mayImport} maxLength={128} value={pin} onInput={e => setPin(e.currentTarget.value)} />
      </Field>}
      <div class="sr-xs-actions">
        <FileTextBtn max={174856 + 2} disabled={!mayImport} onText={accept} onError={setError} />
        <Btn kind="primary" disabled={!mayImport || !(sub || v2 ? !upgrade : old || config)} onClick={run}>
          {busy ? 'Импортирую…' : 'Импортировать'}
        </Btn>
      </div>
      <p class="sr-small sr-muted">{begin && cleanup ? 'До применения профиль хранится на роутере как черновик. Отмена правок удалит его.' : 'Для импорта нужны права на запись.'}</p>
      {onCreated && <div><Btn sm disabled={!w || busy} onClick={() => {
        edit(d => { d.outputs ??= {}; d.outputs[name] = { kind: 'xsteer' } })
        onCreated(name)
      }}>Указать путь на роутере</Btn></div>}
    </>}
    {error && <p class="sr-small sr-callout" role="alert">{error}</p>}
  </div>
}

export function XsFields({ name, o }: { name: string; o: Obj }) {
  const st = useStore(), upgrade = xsUpgrade(st.state), w = canWrite() && !st.applying
  const error = xsError(o)
  const set = (key: string, val?: string | number | boolean) => update(name, x => {
    if (val === undefined || val === '' || val === false) delete x[key]
    else x[key] = val
    if (key === 'stream' && !val) delete x.stream_port
    if (key === 'tls_mode' && val === 'legacy') { delete x.tls_name; delete x.tls_ca_file }
  })
  const field = (key: string, title: string, hint: string, placeholder = '', maxLength = 4095) => {
    const secret = key === 'provider_root' || key === 'certificate'
    const value = str(o[key])
    return <Field label={title} hint={hint}>
      <input class="sr-mono" type={secret ? 'password' : 'text'} autoComplete={secret ? 'new-password' : 'off'}
        spellcheck={false} disabled={!w} value={value === '***' ? '' : value} maxLength={maxLength}
        placeholder={value === '***' ? 'Сохранено' : placeholder}
        onInput={e => set(key, e.currentTarget.value.trim())} />
    </Field>
  }
  return <>
    {field('conf', 'Файл профиля', 'Для управления из панели храните профиль в /etc/steer/xsteer.', 'xsteer/' + name + '.conf')}
    {w && <details class="sr-details sr-xs-details">
      <summary>Импортировать новый профиль</summary>
      <XsImportForm name={name} />
    </details>}
    {upgrade ? <p class="sr-small sr-muted">{upgrade}</p> : <>
      <Group label="Транспорт xsteer 2" hint="Авто — сначала QUIC, затем TCP. Для xsteer 1 оставьте «Из файла».">
        <Seg full disabled={!w} value={str(o.transport)} onChange={v => set('transport', v)}
          options={[{ v: '', label: 'Из файла' }, { v: 'auto', label: 'Авто' }, { v: 'quic', label: 'QUIC' }, { v: 'tcp', label: 'TCP' }]} />
      </Group>
      <XsLocation name={name} o={o} w={w} set={v => set('node', v)} fallback={() => field('node', 'Локация', 'Имя ноды из каталога или код страны. Пусто — авто.', 'DE', 253)} />
      <Row label="Закрепить ноду" hint="Отключить автоматическую смену ноды">
        <Switch label="Закрепить ноду" disabled={!w} on={o.fixed_endpoint === true} onChange={v => set('fixed_endpoint', v)} />
      </Row>
      <Num label="Приём, кбит/с" hint="0 — автооценка, пусто — из файла" min={0} max={10000000} disabled={!w}
        value={o.receive_kbps} onChange={v => set('receive_kbps', v)} />
      <details class="sr-details sr-xs-details">
        <summary>Приглашение и TLS</summary>
        <div class="sr-form">
          {field('bootstrap_file', 'Файл приглашения на роутере', 'Используется, если профиля ещё нет. Права 0600.')}
          <p class="sr-small sr-muted">Доверие задают только для старого профиля без ProviderRoot. В подписанном профиле оно уже задано.</p>
          {field('provider_root', 'Корневой ключ', 'Base64, 44 знака', '', 44)}
          {field('certificate', 'Сертификат устройства', 'Hex, 256–2286 знаков', '', 2286)}
          <Group label="Режим TLS">
            <Select aria-label="Режим TLS" value={str(o.tls_mode)} disabled={!w} onChange={e => set('tls_mode', e.target.value)}>
              <option value="">По умолчанию</option><option value="required">Обязательный TLS</option><option value="legacy">Legacy</option>
            </Select>
          </Group>
          {o.tls_mode !== 'legacy' && <>
            {field('tls_name', 'Имя TLS', 'Имя сервера из сертификата', '', 253)}
            {field('tls_ca_file', 'Файл CA', 'Путь к PEM на роутере', '', 511)}
          </>}
          {xsTrust.some(k => k in o) && <div><Btn sm disabled={!w} onClick={() => update(name, x => { for (const k of xsTrust) delete x[k] })}>Убрать ключ, сертификат и TLS</Btn></div>}
        </div>
      </details>
    </>}
    <Row label="Поток поверх TCP" hint="Для xsteer 1. Хаб должен поддерживать поток.">
      <Switch label="Поток поверх TCP" disabled={!w} on={o.stream === true} onChange={v => set('stream', v)} />
    </Row>
    {o.stream === true && <Num label="Порт потока" hint="Пусто — порт хаба из Endpoint" min={1} max={65535}
      placeholder="как в Endpoint" disabled={!w} value={o.stream_port} onChange={v => set('stream_port', v)} />}
    {field('device', 'Устройство', 'Пусто — по имени выхода', '', 15)}
    {error && <p role="alert" class="sr-small sr-callout bad">{error}</p>}
  </>
}

/** Локация выхода: сохраняется в спеке (node) и держится после перезапуска клиента. Страна — нода по
 * нагрузке и RTT внутри страны; ядро 2.7.6 не ставит два выхода одного устройства на одну ноду. */
export function XsLocation({ name, o, w, set, fallback }: { name: string; o: Obj; w: boolean; set: (v: string) => void; fallback: () => preact.JSX.Element }) {
  const st = useStore(), saved = !!st.base?.outputs?.[name]
  const [nodes, setNodes] = useState<XsNode[] | null>(null)
  useEffect(() => {
    if (!saved || !hasMethod('xsteer_nodes')) return
    let live = true
    rpc.xsNodes(name).then(r => { if (live) setNodes(r.nodes) }, () => { if (live) setNodes([]) })
    return () => { live = false }
  }, [name, saved])
  if (!nodes?.length) return fallback()
  const value = str(o.node)
  const countries = [...new Set(nodes.map(n => n.country).filter(Boolean))].sort((a, b) => countryName(a).localeCompare(countryName(b), 'ru'))
  const named = nodes.filter(n => n.name)
  const known = !value || countries.includes(value) || named.some(n => n.name === value)
  return <Group label="Локация" hint="Сохраняется и держится после перезапуска. Страна — лучшая нода в ней по нагрузке и задержке.">
    <Select aria-label="Локация" value={value} disabled={!w} onChange={e => set(e.target.value)}>
      <option value="">Авто</option>
      {countries.length > 0 && <optgroup label="Страна">
        {countries.map(c => <option key={c} value={c}>{flagOf(c)} {countryName(c)} · лучшая нода</option>)}
      </optgroup>}
      {named.length > 0 && <optgroup label="Нода">
        {named.map(n => <option key={n.name} value={n.name}>{[flagOf(n.country) + ' ' + (n.display || n.name), n.load + '%', n.rtt_us ? delay(n.rtt_us) : ''].filter(Boolean).join(' · ')}</option>)}
      </optgroup>}
      {!known && <option value={value}>{value}</option>}
    </Select>
  </Group>
}

const rate = (n: number) => (n / 1000).toLocaleString('ru-RU') + ' Мбит/с'
const delay = (n: number) => (n / 1000).toLocaleString('ru-RU') + ' мс'

const reasons = ['', 'Соединение закрыто', 'Ошибка записи', 'Тайм-аут', 'Ошибка записи протокола', 'Ошибка аутентификации',
  'Ошибка отчёта', 'Истёк срок канала', 'Сбой TUN', 'Ошибка опроса', 'Доступ отозван', 'Сбой QUIC', 'Ошибка маршрута']
const drops: Record<string, string> = { late: 'Опоздали', duplicate: 'Дубликаты', expired: 'Канал истёк', decrypt: 'Проверка данных',
  queue: 'Очереди', kernel: 'Сокет Linux', tun: 'Запись в TUN', other: 'Прочие' }

function PathStats({ status }: { status: XsStatus }) {
  const code = status.last_down_code
  return <>
    {status.resets !== undefined && <Row label="Обрывы соединений">{status.resets}</Row>}
    {!!code && <Row label="Последний обрыв" hint={status.last_down_conn !== undefined ? 'Соединение ' + status.last_down_conn : undefined}>
      {reasons[code] ?? 'Код ' + code}
    </Row>}
    {status.dropped !== undefined && <Row label="Потери пакетов">{status.dropped}</Row>}
    {status.drops && <details class="sr-details">
      <summary>Потери по причинам</summary>
      {Object.entries(drops).map(([key, label]) => status.drops?.[key] !== undefined && <Row key={key} label={label}>{status.drops[key]}</Row>)}
    </details>}
  </>
}

export function XsPanel({ name, o }: { name: string; o: Obj }) {
  const st = useStore(), saved = st.base?.outputs?.[name]
  if (!saved || !equal(saved, o)) return <Block title="Состояние xsteer"><p class="sr-small sr-muted">Примените настройки, чтобы проверить подключение.</p></Block>
  if (!hasMethod('xsteer_status')) return null
  return <>
    {hasMethod('xsteer_sub_status') && <XsSubBlock key={'sub' + name + st.state?.rev} name={name} o={o} />}
    <XsLive key={name + st.state?.rev} name={name} o={o} />
  </>
}

const subStates: Record<string, [string, 'ok' | 'warn' | 'bad']> = {
  active: ['Активна', 'ok'], throttled: ['Трафик исчерпан, скорость снижена', 'warn'], quota: ['Трафик исчерпан', 'bad'],
  expired: ['Срок истёк', 'bad'], blocked: ['Заблокирована', 'bad'], revoked: ['Отозвана', 'bad'], unknown: ['Неизвестно', 'warn'],
}
const gb = (n: number) => (n / 1e9).toLocaleString('ru-RU', { maximumFractionDigits: n < 1e10 ? 1 : 0 })
const day = (t: number) => new Date(t * 1000).toLocaleDateString('ru-RU')
const resets: Record<string, string> = { day: 'ежедневно', week: 'еженедельно', month: 'ежемесячно' }

function XsSubBlock({ name, o }: { name: string; o: Obj }) {
  const st = useStore(), w = canWrite() && !st.applying
  const reenroll = useAccess('xsteer_sub_reenroll')
  const [sub, setSub] = useState<XsSub>(), [busy, setBusy] = useState('read'), [error, setError] = useState('')
  const [nodes, setNodes] = useState<XsNode[]>([])
  const read = async (refresh?: boolean) => {
    setBusy('read'); setError('')
    try { const s = await rpc.xsSubStatus(name, refresh); rememberSub(name, s); setSub(s) } catch (e) { setError(reason(e)) } finally { setBusy('') }
  }
  useEffect(() => {
    void read()
    if (hasMethod('xsteer_nodes') && !xsUpgrade(st.state)) rpc.xsNodes(name).then(r => setNodes(r.nodes), () => setNodes([]))
  }, [name])
  /* Выход подписки: нода из каталога закрепляется, страна и «Авто» оставляют выбор клиенту. Применяется сразу. */
  const exit = str(o.node) || 'auto'
  const countries = [...new Set(nodes.map(n => n.country).filter(Boolean))].sort()
  const pickExit = async (v: string) => {
    if (!w || changes() > 0 || v === exit) return
    edit(d => {
      const x = d.outputs![name]
      if (v === 'auto') { delete x.node; delete x.fixed_endpoint } else { x.node = v; if (countries.includes(v)) delete x.fixed_endpoint; else x.fixed_endpoint = true }
    })
    await apply()
  }
  /* Правило «сервисы подписки → это подключение» из каталога SteerKA. */
  const svcRule = () => {
    if (!sub?.services?.length) return
    const ok = allowedSvc(sub.services, st.catalog), pick = catalogServices(st.catalog).filter(ok)
    if (!pick.length) { setError(st.catalog ? 'Этих сервисов нет в каталоге списков SteerKA. Обновите списки.' : 'Каталог списков ещё не загружен.'); return }
    edit(d => {
      d.lists ??= {}
      const to: string[] = []
      for (const s of pick) { const n = listNameFor(s); if (!d.lists![n]) d.lists![n] = listObjFor(s.entry!); if (!to.includes(n)) to.push(n) }
      d.rules ??= []
      d.rules.push({ name: 'Сервисы подписки · ' + (sub.title || name), to, out: name })
    })
    for (const s of pick) if (!s.entry!.present && s.entry!.url) addFile({ path: 'lists/' + s.entry!.file, url: s.entry!.url })
    setFlash('Правило добавлено. Примените изменения')
  }
  const again = async () => {
    if (!st.state || changes() > 0) return
    if (!(await askConfirm('Зарегистрировать роутер в подписке заново? Прежнее устройство будет отозвано, соединение через «' + outTitle(name, o) + '» ненадолго прервётся.', { title: 'Зарегистрировать заново?', ok: 'Зарегистрировать' }))) return
    setBusy('reenroll'); setError('')
    try {
      const r = await rpc.xsSubReenroll(name, st.state.rev)
      await load(false)
      setFlash(r.warn || 'Устройство зарегистрировано заново', r.warn ? 'warn' : 'ok')
    } catch (e) { setError(reason(e)) } finally { setBusy('') }
  }
  if (sub?.none) return null
  const now = Date.now() / 1000
  const [label, tone] = subStates[sub?.status ?? ''] ?? ['', 'warn']
  const t = sub?.traffic, d = sub?.devices, sp = sub?.speed
  const wait = sub?.retry_at && sub.retry_at > now ? Math.ceil((sub.retry_at - now) / 60) : 0
  const reWait = sub?.reenroll_at && sub.reenroll_at > now ? Math.ceil((sub.reenroll_at - now) / 60) : 0
  return <Block title={sub?.title ? 'Подписка · ' + sub.title : 'Подписка'} class="sr-xs-sub"
    actions={<Btn sm disabled={!!busy || wait > 0} onClick={() => read(true)}>{wait ? 'Через ' + wait + ' мин' : 'Обновить'}</Btn>}>
    {busy === 'read' && !sub && <Spin />}
    {sub && <>
      {label && <State text={label + (sub.reason ? ' · ' + sub.reason : '')} tone={tone} />}
      {sub.outdated && <p role="alert" class="sr-small sr-callout">Подписке нужен Steer {sub.min_steer} или новее. Обновите ядро в «Настройках».</p>}
      {sub.profile === false && <p role="alert" class="sr-small sr-callout">Профиль подключения на роутере не найден. Зарегистрируйте роутер заново.</p>}
      <Row label="Ссылка"><span class="sr-mono">…{sub.tail}</span></Row>
      <Row label="Срок">{sub.expire ? 'до ' + day(sub.expire) : 'бессрочно'}</Row>
      {t && <Row label="Трафик" hint={t.limit && t.reset_at ? 'Сброс ' + (resets[t.reset] ?? '') + ', ' + day(t.reset_at) : undefined}>
        {gb(t.used) + (t.limit ? ' из ' + gb(t.limit) + ' ГБ' : ' ГБ, без лимита')}
      </Row>}
      {sp && (sp.down_mbps > 0 || sp.up_mbps > 0) && <Row label="Скорость">↓ {sp.down_mbps || '∞'} · ↑ {sp.up_mbps || '∞'} Мбит/с</Row>}
      {d && d.limit > 0 && <Row label="Устройства">{d.used} из {d.limit}</Row>}
      {sub.services && <Row label="Сервисы" hint={sub.services.length ? 'Нода пропускает только их' : undefined}>
        {sub.services.length ? sub.services.map(s => s.name).join(', ') : 'Весь интернет'}
      </Row>}
      {nodes.length > 0 ? <Group label="Выход" hint={changes() > 0 ? 'Сначала примените или отмените правки.' : 'Нода закрепляется. Страна и «Авто» — выбор по нагрузке и задержке.'}>
        <Select aria-label="Выход" value={exit} disabled={!w || !!busy || changes() > 0} onChange={e => void pickExit(e.target.value)}>
          <option value="auto">Авто</option>
          {countries.map(c => <option key={c} value={c}>Страна · {c}</option>)}
          {nodes.filter(n => n.name).map(n => <option key={n.name} value={n.name}>{[n.display || n.name, n.country, n.load ? n.load + '%' : ''].filter(Boolean).join(' · ')}</option>)}
          {exit !== 'auto' && !countries.includes(exit) && !nodes.some(n => n.name === exit) && <option value={exit} disabled>{exit}</option>}
        </Select>
      </Group> : !!sub.nodes?.length && <Row label="Ноды">{sub.nodes.map(n => n.name || [n.country, n.city].filter(Boolean).join(' · ')).join(', ')}</Row>}
      {!!sub.checked && <p class="sr-small sr-muted">Проверено {new Date(sub.checked * 1000).toLocaleString('ru-RU')}</p>}
      <div class="sr-xs-actions">
        {sub.support && <a class="sr-btn sm" href={sub.support} target="_blank" rel="noopener noreferrer">Поддержка</a>}
        {w && !!sub.services?.length && <Btn sm disabled={!!busy} onClick={svcRule}>Правило для сервисов</Btn>}
        {w && reenroll && <Btn sm disabled={!!busy || reWait > 0 || changes() > 0} onClick={again}>
          {busy === 'reenroll' ? 'Регистрирую…' : reWait ? 'Заново через ' + reWait + ' мин' : 'Зарегистрировать заново'}
        </Btn>}
      </div>
    </>}
    {(error || sub?.error) && <p role="alert" class="sr-small sr-callout bad">{error || sub?.error}</p>}
  </Block>
}

function XsLive({ name, o }: { name: string; o: Obj }) {
  const st = useStore(), modern = !xsUpgrade(st.state), w = canWrite() && !st.applying
  const livePath = coreAtLeast(st.state?.core.version, '2.7.0')
  const select = useAccess('xsteer_select'), probe = useAccess('xsteer_probe'), rebuild = useAccess('xsteer_rebuild')
  const [status, setStatus] = useState<XsStatus>(), [nodes, setNodes] = useState<XsNode[]>([])
  const [busy, setBusy] = useState('read'), [error, setError] = useState(''), [catalogError, setCatalogError] = useState('')
  const [probes, setProbes] = useState<XsRate[]>([])
  const [choice, setChoice] = useState(str(o.node) || 'auto')
  const refresh = async () => {
    setBusy('read'); setError(''); setCatalogError(''); setNodes([]); setStatus(undefined); setProbes([])
    try {
      const current = await rpc.xsStatus(name)
      setStatus(current)
      if (current.protocol === 2 && modern) {
        try { setNodes((await rpc.xsNodes(name)).nodes) } catch (e) { setCatalogError(reason(e)) }
      }
    } catch (e) { setError(reason(e)) } finally { setBusy('') }
  }
  useEffect(() => { void refresh() }, [name, modern])
  const action = async (what: 'select' | 'probe' | 'rebuild') => {
    if (busy || !w || !st.state) return
    if (what !== 'probe' && changes()) return
    if (!livePath && what === 'rebuild' && !(await askConfirm(`Перезапустить выход «${outTitle(name, o)}»? Соединения через него ненадолго прервутся. Панель изменит запись пути к тому же файлу профиля.`, { title: 'Перезапустить выход?', ok: 'Перезапустить' }))) return
    setBusy(what); setError(''); setProbes([])
    try {
      if (what === 'probe') setProbes((await rpc.xsProbe(name)).results)
      else {
        const r = what === 'select' ? await rpc.xsSelect(name, choice, st.state.rev) : await rpc.xsRebuild(name, st.state.rev)
        if (r.accepted) {
          setStatus(prev => ({ ...prev, protocol: 2, up: true, warning: undefined, node: r.node, active_node: r.node,
            country: r.country, active_transport: r.transport, rtt_us: r.rtt_us, entry: undefined, path_summary: undefined,
            rate_kbps: undefined, delivered_kbps: undefined }))
          setFlash('Подключено · ' + [r.node, r.country, r.transport.toUpperCase(), delay(r.rtt_us)].filter(Boolean).join(' · '))
        } else {
          await load(changes() > 0)
          setFlash(r.warn || (what === 'select' ? 'Выбор применён' : 'Выход «' + name + '» перезапускается'), r.warn ? 'warn' : 'ok')
        }
      }
    } catch (e) { setError(reason(e)) } finally { setBusy('') }
  }
  const countries = [...new Set(nodes.map(n => n.country).filter(Boolean))].sort()
  const node = nodes.find(n => n.name && n.name === status?.node)
  const country = status?.country ?? node?.country
  const pinned = !!o.node || !!o.fixed_endpoint
  const selected = livePath ? !st.state?.core.running : choice === 'auto' ? !pinned : o.fixed_endpoint && choice === o.node
  const transport = status?.protocol === 2 && (status.active_transport || str(o.transport) || status.transport)
  const valid = choice === 'auto' || countries.includes(choice) || nodes.some(n => n.name === choice)
  return <Block title="Состояние xsteer" class="sr-xs-status" actions={<Btn sm disabled={!!busy} onClick={refresh}>Обновить</Btn>}>
    {busy && <Spin />}
    {status && <>
      {status.up === undefined ? <p class="sr-small sr-muted">Нет данных о соединении.</p> :
        <State text={status.up ? 'Подключено' : 'Нет связи'} tone={status.up ? 'ok' : 'bad'} />}
      {status.warning && <p role="alert" class="sr-callout sr-small">{status.warning}</p>}
      {status.hub && <Row label="Хаб"><span class="sr-mono">{status.hub}</span></Row>}
      {status.stream !== undefined && <Row label="Транспорт">{status.stream ? 'Поток TCP' : 'Поддельный TCP'}</Row>}
      {status.node && <Row label={status.active_node ? 'Нода' : 'Начальная нода'}>{[node?.display, status.node, country].filter(Boolean).join(' · ')}</Row>}
      {status.token_label && <Row label="Метка">{status.token_label}</Row>}
      {transport && <Row label={status.active_transport ? 'Транспорт' : 'Настройка транспорта'}>{transport === 'auto' ? 'Авто' : transport.toUpperCase()}</Row>}
      {status.device_until !== undefined && <Row label="Сертификат до">{new Date(status.device_until * 1000).toLocaleString('ru-RU')}</Row>}
      {status.path_summary && <Row label="Путь">{status.path_summary}</Row>}
      {status.rtt_us !== undefined && <Row label="RTT">{delay(status.rtt_us)}</Row>}
      {status.rate_kbps !== undefined && <Row label="Скорость пути">{rate(status.rate_kbps)}</Row>}
      {status.delivered_kbps !== undefined && <Row label="Доставлено">{rate(status.delivered_kbps)}</Row>}
      {livePath && status.protocol === 2 && <PathStats status={status} />}
      {modern && status.protocol === 2 && <div class="sr-form">
        {catalogError && <p class="sr-small sr-muted">{catalogError}</p>}
        {livePath && <p class="sr-small sr-muted">Смена пути действует до перезапуска клиента. Сохранённая начальная нода останется прежней. Во время подключения возможна пауза.</p>}
        {(livePath || nodes.length > 0 || pinned) && <>
          <Group label="Каталог нод" hint="Звёздочка — выбор в файле. Страна выбирает ноду по нагрузке и RTT.">
            <Select aria-label="Каталог нод" value={choice} disabled={!!busy} onChange={e => setChoice(e.target.value)}>
              <option value="auto">Авто</option>
              {countries.map(c => <option key={c} value={c}>Страна · {c}</option>)}
              {nodes.filter(n => n.name).map(n => <option key={n.name} value={n.name}>{[
                (n.selected ? '★ ' : '') + (n.display || n.name), n.country, n.transports.join('/').toUpperCase(),
                n.load + '%', n.rtt_us ? delay(n.rtt_us) : '',
              ].filter(Boolean).join(' · ')}</option>)}
              {!valid && <option value={choice} disabled>{choice}</option>}
            </Select>
          </Group>
          {w && select && <div class="sr-xs-actions">
            <Btn sm disabled={!!busy || !!selected || !valid || changes() > 0} onClick={() => action('select')}>
              {choice === 'auto' ? 'Вернуть авто' : livePath ? 'Выбрать ноду' : 'Закрепить и применить'}
            </Btn>
          </div>}
        </>}
        {w && <div class="sr-xs-actions">
          {probe && <Btn sm disabled={!!busy} onClick={() => action('probe')}>Измерить путь</Btn>}
          {rebuild && <Btn sm disabled={!!busy || !st.state?.core.running || changes() > 0} onClick={() => action('rebuild')}>Перестроить путь</Btn>}
        </div>}
        {w && (select || rebuild) && changes() > 0 && <span class="sr-small sr-muted">Сначала примените или отмените правки.</span>}
        {probes.length > 0 && <div>
          <p class="sr-small sr-muted">Замер по файлу профиля</p>
          {probes.map(r => <Row key={r.transport} label={r.transport.toUpperCase()}>{delay(r.rtt_us)} · {rate(r.rate_kbps)}</Row>)}
        </div>}
      </div>}
    </>}
    {error && <p role="alert" class="sr-small sr-callout bad">{error}</p>}
  </Block>
}
