import { useEffect, useRef, useState } from 'preact/hooks'
import { rpc, RpcError, isRemote, type RemoteJournalRow, type RemotePairStart, type RemoteRole, type RemoteStatus, errText } from '../rpc'
import { Block, Btn, Field, Group, Page, Seg, Spin, State, Switch, askConfirm } from '../ui/kit'
import { Select } from '../ui/Select'
import { startTask, type TaskHandle } from '../ui/tasks'
import { qrSvg } from '../ui/qr'
import { setFlash, useStore } from '../store'
import { coreAtLeast } from '../model'

/* Удалённый доступ: панель роутера с телефона вне дома. Браузер держит WebSocket с нодой xsteer,
 * нода пересылает шифр в служебную сессию роутера; ключи — только у устройства и роутера.
 * Привязать, отозвать и включить можно лишь отсюда — из домашней сети. */

const ROLE: Record<RemoteRole, string> = { view: 'Только смотреть', full: 'Полный доступ' }
const LINK: Record<string, [string, 'ok' | 'warn' | 'bad' | 'idle']> = {
  up: ['Роутер на связи с нодой', 'ok'], connecting: ['Подключение к ноде…', 'warn'], down: ['Нет связи с нодой', 'bad'],
  unsupported: ['Нода не поддерживает удалённый доступ', 'bad'], disabled: ['Выключено', 'idle'],
}
const EVENT: Record<string, string> = {
  link_up: 'Связь с нодой', link_down: 'Связь потеряна', pair_wait: 'Заявка устройства', paired: 'Доступ разрешён',
  connect: 'Подключилось', disconnect: 'Отключилось', denied: 'Отказ', revoked: 'Доступ отозван', call: 'Вызов',
}
/* Служебная сессия — команда steer xsteer-remote ядра и плагина xsteer. На старом ядре раздел
 * объясняет, что обновить, и не опрашивает роутер. */
export const REMOTE_CORE = '2.7.5'
export function remoteUpgrade(core: string | null | undefined, xsteer: string | null | undefined): string {
  if (!coreAtLeast(core, REMOTE_CORE)) return `Удалённый доступ работает со steer ${REMOTE_CORE} или новее${core ? `, сейчас стоит ${core}` : ''}. Обновите ядро в разделе «Настройки».`
  if (xsteer && !coreAtLeast(xsteer, REMOTE_CORE)) return `Нужен плагин xsteer ${REMOTE_CORE} или новее, сейчас ${xsteer}. Обновите плагины в разделе «Настройки».`
  return ''
}

const DAYS = [{ v: '7', label: 'Неделя' }, { v: '30', label: 'Месяц' }, { v: '365', label: 'Год' }]

const date = (t: number) => new Date(t * 1000).toLocaleDateString('ru-RU', { day: 'numeric', month: 'short', year: 'numeric' })
const time = (t: number) => new Date(t * 1000).toLocaleString('ru-RU', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })

export default function Remote() {
  const app = useStore().state
  const upgrade = app ? remoteUpgrade(app.core.version, app.plugins.xsteer) : ''
  const [st, setSt] = useState<RemoteStatus | null>(null)
  const [err, setErr] = useState('')
  const [write, setWrite] = useState(false)
  const [journal, setJournal] = useState<RemoteJournalRow[]>([])
  const [pairing, setPairing] = useState<RemotePairStart | null>(null)
  const load = async () => {
    try {
      const [s, j] = await Promise.all([rpc.remoteStatus(), rpc.remoteJournal(60)])
      setSt(s); setJournal(j.rows.slice().reverse()); setErr('')
    } catch (e) { setErr(errText(e)) }
  }
  useEffect(() => {
    if (upgrade) return
    void load()
    rpc.remoteAccess().then((a) => setWrite(a.access === true), () => setWrite(false))
    const t = window.setInterval(() => void load(), pairing ? 1500 : 5000)
    return () => window.clearInterval(t)
  }, [!!pairing, !!upgrade])
  const sub = 'Панель этого роутера с телефона вне дома — через ноду xsteer, со сквозным шифрованием'
  if (isRemote()) return <Page title="Удалённый доступ" sub={sub}><div class="sr-callout">Привязывать и отзывать устройства можно только из домашней сети.</div></Page>
  if (upgrade) return <Page title="Удалённый доступ" sub={sub}><div class="sr-callout">{upgrade}</div></Page>
  if (!st) return <Page title="Удалённый доступ" sub={sub}>{err ? <div class="sr-callout bad">{err}</div> : <div class="sr-empty"><Spin /></div>}</Page>
  const online = st.devices.filter((d) => d.online)
  const pend = pairing ? st.pairings.find((p) => p.id === pairing.id) : undefined
  return (
    <Page title="Удалённый доступ" sub={sub}>
      {err && <div class="sr-callout bad" style={{ marginBottom: 12 }}>{err}</div>}
      <div class="sr-cols">
        <div class="sr-stack">
          <Link st={st} write={write} onChange={setSt} />
          {st.enabled && (pairing
            ? <PairBox p={pairing} pend={pend} onDone={() => { setPairing(null); void load() }} />
            : <AddDevice disabled={!write} onStart={setPairing} />)}
          <Block title="Устройства" count={st.devices.length} note={st.devices.length ? undefined : 'Пока ни одного. Нажмите «Добавить удалённый доступ».'}>
            {st.devices.map((d) => (
              <div class="sr-kv" key={d.id} style={{ alignItems: 'center' }}>
                <span style={{ color: 'var(--an-text)' }}>
                  <b style={{ fontWeight: 600 }}>{d.name}</b>
                  <span class="sr-small sr-muted"> · {ROLE[d.role]} · {d.expired ? 'срок вышел' : `до ${date(d.expires)}`}</span>
                  {d.online && <span class="sr-small"> · <State tone="ok" text="на связи" /></span>}
                </span>
                {write && <span style={{ flex: 'none' }}><Btn sm kind="danger" onClick={() => void revoke(d.id, d.name, load)}>Отозвать</Btn></span>}
              </div>
            ))}
          </Block>
        </div>
        <div class="sr-stack">
          <Block title="Сейчас подключены" count={online.length}>
            {online.length ? online.map((d) => (
              <div class="sr-kv" key={d.id}><span>{d.name}</span><b>с {time(d.online!.since)}</b></div>
            )) : <p class="sr-small sr-muted">Никого.</p>}
          </Block>
          <Block title="Журнал" note="Подключения, привязки, отказы и вызовы устройств. Содержимое вызовов не пишется.">
            {journal.length ? journal.map((r, i) => (
              <div class="sr-kv" key={i}>
                <span>{time(r.t)} · {EVENT[r.ev] ?? r.ev}{r.name ? ` · ${r.name}` : ''}{r.m ? ` · ${r.m.replace(/^steer-ui\./, '')}` : ''}{r.ok === false ? ' · отказ' : ''}</span>
                <b class="sr-small" style={{ fontWeight: 400 }}>{r.ev === 'call' ? '' : ROLE[r.note as RemoteRole] ?? (r.ev === 'link_up' ? r.note.toUpperCase() : r.note)}</b>
              </div>
            )) : <p class="sr-small sr-muted">Пусто.</p>}
          </Block>
        </div>
      </div>
    </Page>
  )
}

function Link({ st, write, onChange }: { st: RemoteStatus; write: boolean; onChange: (s: RemoteStatus) => void }) {
  const [host, setHost] = useState(st.host)
  const [label, setLabel] = useState(st.label)
  const [profile, setProfile] = useState(st.profile || st.profiles[0] || '')
  const [busy, setBusy] = useState(false)
  const [l, tone] = LINK[st.link.state] ?? LINK.down
  const save = async (a: Parameters<typeof rpc.remoteSet>[0], task?: TaskHandle) => {
    setBusy(true)
    try { onChange(await rpc.remoteSet(a)); task?.done() } catch (e) { task?.fail(errText(e)) }
    setBusy(false)
  }
  const toggle = (on: boolean) => {
    const t = startTask(on ? 'Включение удалённого доступа' : 'Выключение удалённого доступа', on ? 'Ключ роутера и служебная связь с нодой' : 'Остановка связи с нодой')
    void save({ enabled: on, ...(on ? { host, label, profile } : {}) }, t)
  }
  const dirty = host !== st.host || label !== st.label || (profile && profile !== st.profile)
  return (
    <Block title="Связь" actions={<Switch on={st.enabled} label="Удалённый доступ" disabled={!write || busy || (!st.enabled && !st.profiles.length)} onChange={toggle} />}
      note={st.profiles.length ? undefined : 'Нужен профиль xsteer: импортируйте подписку xsteer в «Правила и VPN».'}>
      <div class="sr-kv"><span>Состояние</span><b><State tone={tone} text={l} /></b></div>
      {st.link.error && st.link.state !== 'up' && <div class="sr-kv"><span>Причина</span><b>{st.link.error}</b></div>}
      {st.fingerprint && <div class="sr-kv"><span>Отпечаток ключа роутера</span><b class="sr-mono">{st.fingerprint}</b></div>}
      <div class="sr-form" style={{ marginTop: 10 }}>
        <Field label="Адрес входа" hint="Имя за прокси, по которому телефон находит ноду. Адрес сервера нигде не показывается.">
          <input class="sr-mono" value={host} disabled={!write} onInput={(e) => setHost((e.target as HTMLInputElement).value.trim().toLowerCase())} />
        </Field>
        <Field label="Название роутера" hint="Его увидит устройство после подключения">
          <input value={label} maxLength={64} disabled={!write} placeholder="Дом" onInput={(e) => setLabel((e.target as HTMLInputElement).value)} />
        </Field>
        {st.profiles.length > 1 && (
          <Group label="Профиль xsteer" hint="Через него роутер держит служебную связь с нодой, даже если выход не выбран ни в одном правиле">
            <Select aria-label="Профиль xsteer" value={profile} disabled={!write} onChange={(e) => setProfile(e.currentTarget.value)}>
              {st.profiles.map((p) => <option key={p} value={p}>{p.replace(/^.*\//, '').replace(/\.conf$/, '')}</option>)}
            </Select>
          </Group>
        )}
        {write && dirty && <div><Btn kind="primary" disabled={busy} onClick={() => void save({ host, label, ...(profile ? { profile } : {}) })}>Сохранить</Btn></div>}
      </div>
    </Block>
  )
}

/** Шаг 1–2: одноразовая ссылка на вход нод и QR. Ссылку открывают в браузере телефона,
 * ставят приложение на экран «Домой» и в нём сканируют этот же QR ещё раз. */
function AddDevice({ disabled, onStart }: { disabled: boolean; onStart: (p: RemotePairStart) => void }) {
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  const go = async () => {
    setErr(''); setBusy(true)
    try { onStart(await rpc.remotePair()) } catch (e) { setErr(errText(e)) }
    setBusy(false)
  }
  return (
    <Block title="Новое устройство" note="Телефон получит доступ только после вашего «Разрешить». Роль и срок выберете там же.">
      {err && <div class="sr-callout bad" style={{ marginBottom: 8 }}>{err}</div>}
      <Btn kind="primary" icon="plus" disabled={disabled || busy} onClick={() => void go()}>Добавить удалённый доступ</Btn>
    </Block>
  )
}

/** QR, ожидание заявки и её разбор: имя, код сверки, роль и срок, «Разрешить» или «Отклонить». */
function PairBox({ p, pend, onDone }: { p: RemotePairStart; pend?: RemoteStatus['pairings'][number]; onDone: () => void }) {
  const task = useRef<TaskHandle | null>(null)
  const [err, setErr] = useState('')
  // Срок — по часам роутера: у браузера часы могут спешить, и код «истёк» бы сразу.
  const until = useRef(Date.now() + ((p.expires - (p.now ?? Math.floor(Date.now() / 1000))) * 1000))
  const remain = () => Math.floor((until.current - Date.now()) / 1000)
  const [left, setLeft] = useState(remain)
  const [name, setName] = useState('')
  const [role, setRole] = useState<RemoteRole>('view')
  const [days, setDays] = useState('30')
  const [busy, setBusy] = useState(false)
  const [copied, setCopied] = useState(false)
  const copyTimer = useRef<number | undefined>(undefined)
  useEffect(() => () => window.clearTimeout(copyTimer.current), [])
  const copyUrl = async () => {
    let ok = false
    try {
      if (navigator.clipboard?.writeText) { await navigator.clipboard.writeText(p.url); ok = true }
    } catch { ok = false }
    if (!ok) {
      try {
        const ta = document.createElement('textarea')
        ta.value = p.url
        ta.style.position = 'fixed'
        ta.style.opacity = '0'
        document.body.appendChild(ta)
        ta.select()
        ok = document.execCommand('copy')
        ta.remove()
      } catch { ok = false }
    }
    if (ok) {
      setCopied(true)
      window.clearTimeout(copyTimer.current)
      copyTimer.current = window.setTimeout(() => setCopied(false), 2000)
    } else setFlash('Не удалось скопировать ссылку', 'bad')
  }
  const req = pend?.pending
  // Ушли со страницы, не решив заявку: код отзывается, задача закрывается, а не крутится вечно.
  const settled = useRef(false)
  const finish = () => { settled.current = true; onDone() }
  useEffect(() => {
    task.current = startTask('Удалённый доступ: новое устройство', 'Откройте ссылку на телефоне и установите приложение')
    return () => { if (!settled.current) { void rpc.remoteCancel(p.id).catch(() => {}); task.current?.fail('Добавление прервано: страница закрыта до решения') } }
  }, [])
  useEffect(() => { if (req) { task.current?.step(`Заявка от «${req.name || 'устройства'}» — сверьте код`); setName(req.name) } }, [req?.sas])
  useEffect(() => {
    const t = window.setInterval(() => setLeft(remain()), 1000)
    return () => window.clearInterval(t)
  }, [])
  useEffect(() => { if (left <= 0) { task.current?.fail('Код истёк. Нажмите «Добавить удалённый доступ» ещё раз.'); finish() } }, [left <= 0])
  const allow = async () => {
    setBusy(true); setErr('')
    try {
      const r = await rpc.remoteConfirm({ id: p.id, sas: req!.sas, role, days: Number(days), ...(name.trim() ? { name: name.trim() } : {}) })
      task.current?.done(`«${r.device.name}» получил доступ: ${ROLE[r.device.role].toLowerCase()}`)
      finish()
    } catch (e) { setErr(errText(e)); if (e instanceof RpcError && e.code === 'sas') task.current?.fail(errText(e)) }
    setBusy(false)
  }
  const reject = async () => {
    if (busy) return
    setBusy(true)
    await rpc.remoteCancel(p.id).catch(() => {})
    task.current?.fail(req ? 'Заявка отклонена' : 'Добавление отменено')
    finish()
  }
  const mm = Math.max(0, Math.floor(left / 60)), ss = String(Math.max(0, left % 60)).padStart(2, '0')
  if (!req) return (
    <Block title="Новое устройство" note={`Код одноразовый и действует ещё ${mm}:${ss}. Не пересылайте его: заявку может прислать любой, кто его откроет, — но без вашего «Разрешить» доступа не будет.`}>
      <div style={{ display: 'flex', gap: 16, flexWrap: 'wrap', alignItems: 'flex-start' }}>
        <div style={{ width: 200, height: 200, flex: 'none', borderRadius: 8, overflow: 'hidden' }} role="img" aria-label="QR-код удалённого доступа"
          dangerouslySetInnerHTML={{ __html: qrSvg(p.url) }} />
        <ol class="sr-small" style={{ flex: 1, minWidth: 220, margin: 0, paddingLeft: 18, display: 'grid', gap: 6 }}>
          <li>Наведите камеру телефона на QR и откройте ссылку.</li>
          <li>Установите SteerKA на экран «Домой» — страница подскажет как.</li>
          <li>Откройте установленное приложение и отсканируйте этот же QR ещё раз.</li>
          <li>Здесь появится заявка — сверьте код и разрешите доступ.</li>
        </ol>
      </div>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 12 }}>
        <Btn sm icon={copied ? 'check' : 'copy'} onClick={() => void copyUrl()}>{copied ? 'Скопировано' : 'Копировать ссылку'}</Btn>
        <Btn sm kind="ghost" disabled={busy} onClick={() => void reject()}>Отменить</Btn>
      </div>
    </Block>
  )
  return (
    <Block title="Заявка на доступ" note="Разрешайте, только если код совпадает с кодом на экране телефона.">
      <div class="sr-kv"><span>Устройство</span><b>{req.name || 'без имени'}</b></div>
      <p class="sr-mono" style={{ fontSize: 34, fontWeight: 700, letterSpacing: '0.18em', margin: '10px 0' }} aria-label={`Код сверки ${req.sas}`}>{req.sas.slice(0, 3)} {req.sas.slice(3)}</p>
      <div class="sr-form">
        <Field label="Имя в списке устройств"><input value={name} maxLength={64} onInput={(e) => setName((e.target as HTMLInputElement).value)} /></Field>
        <Group label="Права" hint={role === 'view' ? 'Смотреть состояние и правила. Без ключей, паролей, подписок и журнала DNS.' : 'Всё, что можно в панели, кроме управления удалённым доступом.'}>
          <Seg full value={role} onChange={setRole} options={[{ v: 'view', label: ROLE.view }, { v: 'full', label: ROLE.full }]} />
        </Group>
        <Group label="Срок доступа"><Seg full value={days} onChange={setDays} options={DAYS} /></Group>
        {err && <div class="sr-callout bad">{err}</div>}
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <Btn kind="primary" icon="check" disabled={busy} onClick={() => void allow()}>Разрешить</Btn>
          <Btn kind="danger" disabled={busy} onClick={() => void reject()}>Отклонить</Btn>
        </div>
      </div>
    </Block>
  )
}

async function revoke(id: string, name: string, after: () => Promise<void>) {
  if (!(await askConfirm(`Отозвать доступ «${name}»? Устройство отключится, вернуть его можно только новой привязкой.`, { title: 'Отозвать доступ?', ok: 'Отозвать', danger: true }))) return
  const t = startTask(`Отзыв доступа «${name}»`, 'Устройство отключается')
  try { await rpc.remoteRevoke(id); t.done('Доступ отозван'); await after() } catch (e) { t.fail(errText(e)) }
}
