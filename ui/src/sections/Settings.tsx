import { ResetClean, Takeover } from './Takeover'
import { useEffect, useState } from 'preact/hooks'
import { Icon } from '../icons'
import { canWrite, edit, load, reloadCatalog, setFlash, useStore } from '../store'
import { catalogServices, coreAtLeast, editPaths, hasContent, isEdited, listLabel, plural, str } from '../model'
import { ListEditor } from './ListEditor'
import { hasMethod, rpc, RpcError, type Check, type Diag, type PluginRow, type PluginStatus, type UpdateStatus, errText } from '../rpc'
import { Block, Btn, IconBtn, Modal, Page, Spin, State, SvcIco, askConfirm } from '../ui/kit'
import type { Spec } from '../rpc'
import { xsMasked, xsRestore } from '../xsteer'
import pkg from '../../package.json'
import { jobTick, startTask, taskFor } from '../ui/tasks'
import { Lan } from './Devices'
import TelegramSettings from './Telegram'

/* Плагины ядра, которые знает панель: что дают человеку. Порядок — по пользе. */
const PLUGINS: { id: string; name: string; text: string; color: string; mark: string }[] = [
  { id: 'vless', name: 'VLESS', text: 'Подписки и узлы VLESS (Reality, XHTTP, gRPC)', color: '#5e72e4', mark: 'VL' },
  { id: 'hysteria2', name: 'Hysteria2', text: 'Протокол по QUIC', color: '#8b5cf6', mark: 'HY' },
  { id: 'proxy', name: 'Прокси', text: 'Trojan, Shadowsocks, VMess, SOCKS, HTTP', color: '#0ea5e9', mark: 'PX' },
  { id: 'xsteer', name: 'xsteer', text: 'Подключение по приглашению или файлу профиля', color: '#334155', mark: 'XS' },
]
const TONE: Record<string, 'bad' | 'warn' | 'ok' | 'idle'> = { fail: 'bad', warn: 'warn', note: 'idle', ok: 'ok' }

export default function Settings({ onRemote, version }: { onRemote?: () => void; version?: string } = {}) {
  const st = useStore()
  return (
    <Page title="Настройки" sub="Ядро steer, источники трафика, плагины, списки сайтов и обновления">
      <div class="sr-cols sr-cols-wide">
        <div class="sr-stack">
          <Lan />
          <Plugins />
        </div>
        <div class="sr-stack">
          <Engine />
          {onRemote && <Block title="Удалённый доступ" actions={<Btn sm onClick={onRemote}>Открыть</Btn>}
            note="Панель этого роутера с телефона вне дома через ноду xsteer." children={null} />}
          <UpdatesCard />
          <TelegramSettings />
          {st.state?.mode === 'write' && <Takeover block />}
          <Lists />
          <RawSpec />
          <History />
          <ZmUndo />
          <ResetClean block />
          <Block title="SteerKA">
            <div class="sr-kv"><span>Версия панели</span><b>{version ?? pkg.version}</b></div>
            <div class="sr-kv"><span>Режим</span><b>{st.state?.mode === 'write' ? 'изменения разрешены' : 'только просмотр'}</b></div>
            <div class="sr-kv"><span>Ревизия настроек</span><b class="sr-mono">{str(st.state?.rev).replace(/^sha256:/, '').slice(0, 12) || '—'}</b></div>
            <div class="sr-kv"><span>Поддержать проект</span><a href="https://pay.cloudtips.ru/p/fb925110" target="_blank" rel="noopener noreferrer">Открыть страницу поддержки</a></div>
          </Block>
        </div>
      </div>
    </Page>
  )
}

/* ── Обновления форка: явная проверка, без фоновой установки ───────────────── */
function UpdatesCard() {
  const [st, setSt] = useState<UpdateStatus | null>(null)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const check = async () => {
    setBusy(true); setErr('')
    try { setSt(await rpc.updateStatus(true)) } catch (e) { setErr(errText(e)) }
    setBusy(false)
  }
  return (
    <Block title="Обновления" note="Проверка выпусков нашего форка SteerKA и ядра steer" actions={<Btn sm icon="refresh" disabled={busy} onClick={() => void check()}>{busy ? 'Проверяю…' : 'Проверить обновления'}</Btn>}>
      {err && <div class="sr-callout bad" style={{ marginBottom: 8 }}>{err}</div>}
      {!st && !err && <p class="sr-small sr-muted">Нажмите «Проверить обновления», чтобы узнать доступные версии.</p>}
      {st && <>
        <div class="sr-kv"><span>SteerKA</span><b>{st.ui?.version ?? '—'}{st.ui?.available ? ` → ${st.ui.latest}` : ''}</b></div>
        <div class="sr-kv"><span>Ядро steer</span><b>{st.core?.version ?? '—'}{st.core?.available ? ` → ${st.core.latest}` : ''}</b></div>
        {!st.ui?.available && !st.core?.available && <p class="sr-small sr-sec">Обновлений нет.</p>}
        {(st.ui?.available || st.core?.available) && <p class="sr-small sr-sec">Обновление можно запустить из нижней плашки меню.</p>}
      </>}
    </Block>
  )
}

/* ── Возврат к ZapretManager: виден, только пока есть копия с переноса и панель её не перезаписала ── */
function ZmUndo() {
  const [backup, setBackup] = useState<string | null>(null)
  const [ask, setAsk] = useState(false)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  useEffect(() => { rpc.zmMigrateScan().then((s) => setBackup(s.undo), () => {}) }, [])
  if (!backup || !canWrite()) return null
  const undo = async () => {
    setAsk(false); setBusy(true); setErr('')
    try { await rpc.zmMigrateUndo(backup, true); await load() } catch (e) { setErr(errText(e)) }
    setBusy(false)
  }
  return (
    <Block title="Перенос из ZapretManager" note="Конфигурацию перенесли из ZapretManager. Её прежний вид сохранён, вернуть его можно, пока настройки не меняли в панели">
      {err && <div class="sr-callout bad" style={{ marginBottom: 10 }}>{err}</div>}
      <Btn sm kind="ghost" disabled={busy} onClick={() => setAsk(true)}>Вернуть настройки ZapretManager</Btn>
      {ask && (
        <Modal title="Вернуть настройки ZapretManager?" onClose={() => setAsk(false)}>
          <p style={{ fontSize: 13, margin: '0 0 16px' }}>Steer снова будет работать по конфигурации ZapretManager, а панель перейдёт в просмотр. Steer перезапустится, соединения прервутся на несколько секунд</p>
          <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
            <Btn kind="ghost" onClick={() => setAsk(false)}>Отмена</Btn>
            <Btn kind="danger" onClick={() => void undo()}>Вернуть</Btn>
          </div>
        </Modal>
      )}
    </Block>
  )
}

/* ── Здоровье: проблемы первыми, остальное свёрнуто ───────────────────────── */
export function Health({ diag, err, busy, onRun }: { diag: Diag | null; err: string; busy: boolean; onRun: () => void }) {
  const [showOk, setShowOk] = useState(false)
  const checks = diag?.checks ?? []
  const order = (c: Check) => ({ fail: 0, warn: 1, note: 2, ok: 3 } as Record<string, number>)[c.verdict] ?? 2
  const sorted = [...checks].sort((a, b) => order(a) - order(b))
  const bad = sorted.filter((c) => c.verdict === 'fail' || c.verdict === 'warn')
  const notes = sorted.filter((c) => c.verdict === 'note')
  const ok = sorted.filter((c) => c.verdict === 'ok')
  const head = !diag ? (err ? ['bad', 'не удалось проверить'] : ['idle', 'проверяю…'])
    : diag.fail ? ['bad', `проблем: ${diag.fail}${diag.warn ? `, предупреждений: ${diag.warn}` : ''}`]
    : diag.warn ? ['warn', `предупреждений: ${diag.warn}`] : ['ok', 'всё в порядке']
  return (
    <Block title={<span style={{ display: 'inline-flex', alignItems: 'center', gap: 10 }}>Диагностика<State tone={head[0] as never} text={head[1]} /></span>}
      actions={<Btn sm icon="refresh" disabled={busy} onClick={onRun}>{busy ? 'Проверяю…' : 'Проверить снова'}</Btn>}>
      {err && <div class="sr-callout bad">{err}</div>}
      {[...bad, ...notes].map((c, i) => <CheckRow key={c.id + i} c={c} />)}
      {diag && !bad.length && !notes.length && <p class="sr-small sr-sec">Ни одной проблемы — steer перехватывает трафик, DNS и выходы работают.</p>}
      {ok.length > 0 && (
        <>
          <button type="button" class="sr-more-row" onClick={() => setShowOk(!showOk)}>
            <Icon name={showOk ? 'up' : 'check'} size={14} />{showOk ? 'Свернуть' : `Всё остальное в порядке (${ok.length})`}
          </button>
          {showOk && ok.map((c, i) => <CheckRow key={c.id + i} c={c} />)}
        </>
      )}
    </Block>
  )
}
/** Ядро подставляет служебное имя экземпляра (sce71caddf): человеку оно ничего не говорит. */
const plainWhat = (t: string) => t.replace(/^s[0-9a-f]{6,12} — (\S)/, (_, c: string) => c.toUpperCase())

function CheckRow({ c }: { c: Check }) {
  const tone = TONE[c.verdict] ?? 'idle'
  return (
    <div class={`sr-check sr-check-${tone}`}>
      <span class="sr-check-ico"><Icon name={tone === 'ok' ? 'check' : tone === 'idle' ? 'info' : 'shield'} size={16} /></span>
      <div><div class="sr-check-what">{plainWhat(c.what || c.id)}</div>{c.why && <div class="sr-check-why">{c.why}</div>}</div>
    </div>
  )
}

/* ── Ядро ─────────────────────────────────────────────────────────────────── */
function Engine() {
  const st = useStore()
  const core = st.state?.core
  const w = canWrite()
  const [busy, setBusy] = useState('')
  const [err, setErr] = useState('')
  const act = async (a: 'start' | 'stop' | 'restart') => {
    if (a === 'stop' && !(await askConfirm('Остановить steer? Правила перестанут работать, трафик пойдёт обычным путём.', { title: 'Остановить steer?', ok: 'Остановить', danger: true }))) return
    setBusy(a); setErr('')
    try { await rpc.engine(a); await load(true) } catch (e) { setErr(errText(e)) }
    setBusy('')
  }
  return (
    <Block title={<span style={{ display: 'inline-flex', alignItems: 'center', gap: 10 }}>Ядро steer
      {core && <State tone={core.running ? 'ok' : 'bad'} text={core.running ? 'работает' : 'остановлено'} />}</span>}>
      <div class="sr-kv"><span>Версия</span><b>{core?.version ?? 'не найдено'}</b></div>
      <div class="sr-kv"><span>Запуск при загрузке</span><b>{core ? (core.enabled ? 'да' : 'нет') : '—'}</b></div>
      {err && <div class="sr-callout bad" style={{ marginTop: 8 }}>{err}</div>}
      {w && core && (
        <div style={{ display: 'flex', gap: 8, marginTop: 12, flexWrap: 'wrap' }}>
          {core.running ? <>
            <Btn sm icon="refresh" disabled={!!busy} onClick={() => void act('restart')}>{busy === 'restart' ? 'Перезапускаю…' : 'Перезапустить'}</Btn>
            <Btn sm kind="danger" icon="power" disabled={!!busy} onClick={() => void act('stop')}>{busy === 'stop' ? 'Останавливаю…' : 'Остановить'}</Btn>
          </> : <Btn sm kind="primary" icon="power" disabled={!!busy} onClick={() => void act('start')}>{busy === 'start' ? 'Запускаю…' : 'Запустить'}</Btn>}
        </div>
      )}
    </Block>
  )
}

/* ── Списки сайтов: каталог (источник меняется), состав и правка списков настройки ─────────── */
function Lists() {
  const st = useStore()
  const w = canWrite()
  const cat = st.catalog
  const [busy, setBusy] = useState(false)
  const [res, setRes] = useState<{ updated: number; failed: string[] } | { error: string } | null>(null)
  const [open, setOpen] = useState<string | null>(null)
  const present = cat?.entries.filter((e) => e.present).length ?? 0
  const used = new Set(Object.values(st.draft?.lists ?? {}).flatMap((l) => Object.values(l).flat().map(String)))
  const inUse = cat?.entries.filter((e) => used.has('lists/' + e.file)).length ?? 0
  const svcs = catalogServices(cat)
  const mine = Object.entries(st.draft?.lists ?? {}).filter(([, l]) => hasContent(l))
  const fetchAll = async () => {
    setBusy(true); setRes(null)
    try { setRes(await rpc.fetchLists()); await load(true) } catch (e) { setRes({ error: errText(e) }) }
    await reloadCatalog()
    setBusy(false)
  }
  const ver = cat?.version?.replace(/^(\d{4})-(\d{2})-(\d{2})_(\d{2})-(\d{2})$/, '$3.$2.$1 $4:$5')
  return (
    <Block title="Списки сайтов" actions={w && <Btn sm icon="refresh" disabled={busy} onClick={() => void fetchAll()}>{busy ? 'Обновляю…' : 'Обновить'}</Btn>}>
      {!cat ? <p class={st.catalogError ? 'sr-state bad' : 'sr-muted sr-small'}>{st.catalogError ? `Каталог не загрузился: ${st.catalogError}. Нажмите «Обновить», чтобы скачать его заново.` : 'Каталог загружается…'}</p> : <>
        <div class="sr-kv"><span>Каталог</span><b>{ver ?? cat.version}</b></div>
        <div class="sr-kv"><span>В правилах</span><b>{inUse}</b></div>
        <div class="sr-kv"><span>Скачано на роутер</span><b>{present} из {cat.entries.length}</b></div>
      </>}
      {res && ('error' in res
        ? <div class="sr-callout bad" style={{ marginTop: 8 }}>{res.error}</div>
        : <p class="sr-small sr-sec" style={{ marginTop: 8 }}>Обновлено: {res.updated}{res.failed.length ? ` · не скачались: ${res.failed.join(', ')}` : ''}</p>)}
      {hasMethod('lists_source') && <ListsSource busy={busy} onSaved={() => void fetchAll()} />}
      {mine.length > 0 && hasMethod('list_view') && <details class="sr-details" style={{ marginTop: 10 }}>
        <summary><Icon name="chevron" size={16} />Списки в настройке <span class="sr-muted sr-small">— {mine.length}, состав и правка</span></summary>
        <div class="sr-list" style={{ marginTop: 6 }}>
          {mine.map(([name, l]) => {
            const lb = listLabel(name, st.draft, svcs)
            return (
              <div class="sr-row" key={name}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}><SvcIco sm color={lb.color} mark={lb.mark} />
                  <span class="sr-row-label" style={{ minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis' }}>{lb.label}{isEdited(name, l) || st.files[editPaths(name).json] ? <small>с правками</small> : null}</span></div>
                <Btn sm kind="ghost" onClick={() => setOpen(name)}>{w ? 'Открыть' : 'Смотреть'}</Btn>
              </div>
            )
          })}
        </div>
      </details>}
      {open && <ListEditor name={open} onClose={() => setOpen(null)} />}
    </Block>
  )
}

/** Откуда панель берёт каталог: манифест lists.json формата splify2-lists. */
function ListsSource({ busy, onSaved }: { busy: boolean; onSaved: () => void }) {
  const st = useStore()
  const w = canWrite()
  const [cur, setCur] = useState<{ source: string; default_source: string } | null>(null)
  const [url, setUrl] = useState('')
  const [err, setErr] = useState('')
  const [saving, setSaving] = useState(false)
  useEffect(() => {
    const c = st.catalog
    if (c?.source && c.default_source) { setCur({ source: c.source, default_source: c.default_source }); setUrl(c.source) }
    else if (w) rpc.listsSource({}).then((r) => { setCur(r); setUrl(r.source) }, () => {})
  }, [st.catalog?.source])
  if (!cur) return null
  const save = async (a: { url: string } | { reset: true }) => {
    setSaving(true); setErr('')
    try { const r = await rpc.listsSource(a); setCur(r); setUrl(r.source); onSaved() } catch (e) { setErr(errText(e)) }
    setSaving(false)
  }
  const own = cur.source !== cur.default_source
  const valid = /^https:\/\/\S+$/.test(url.trim())
  return (
    <details class="sr-details" style={{ marginTop: 10 }} open={own}>
      <summary><Icon name="chevron" size={16} />Источник каталога <span class="sr-muted sr-small">— {own ? 'свой' : 'splify2-lists'}</span></summary>
      <div class="sr-form" style={{ marginTop: 10 }}>
        <div style={{ display: 'flex', gap: 8 }}>
          <input aria-label="Ссылка на манифест каталога" class="sr-mono" disabled={!w} value={url} placeholder={cur.default_source} onInput={(e) => setUrl((e.target as HTMLInputElement).value)} />
          {w && <Btn sm kind="primary" disabled={saving || busy || !valid || url.trim() === cur.source} onClick={() => void save({ url: url.trim() })}>Сохранить</Btn>}
        </div>
        <span class="sr-small sr-muted">Ссылка https:// на lists.json в формате splify2-lists (поля version, base_url, domain_lists, categories). После сохранения каталог скачается заново; правки списков сохранятся.</span>
        {err && <p role="alert" class="sr-small sr-callout bad">{err}</p>}
        {w && own && <div><Btn sm kind="ghost" disabled={saving || busy} onClick={() => void save({ reset: true })}>Вернуть splify2-lists</Btn></div>}
      </div>
    </details>
  )
}

/* ── Плагины: установка и удаление из семени ядра (plugin_install / plugin_remove / plugin_job) ── */
type Verb = 'install' | 'remove' | 'update' | 'migrate'
type Job = { id: string; plugin: string; verb: Verb; state: 'running' | 'done' | 'failed'; log?: string; message?: string; action?: string; updated?: string }
const VERB: Record<Verb, string> = { install: 'Установка', remove: 'Удаление', update: 'Обновление', migrate: 'Совместное обновление' }
function Plugins() {
  const st = useStore()
  const w = canWrite()
  const have = st.state?.plugins ?? {}
  const avail = st.state?.plugins_available
  const known = new Set(PLUGINS.map((p) => p.id))
  const extra = Object.keys(have).filter((k) => !known.has(k))
  const [job, setJob] = useState<Job | null>(null)
  /* steer 2.5.0: локальное состояние менеджера — доступные обновления и версии, которые откатились. */
  const [ps, setPs] = useState<PluginStatus | null>(null)
  useEffect(() => { if (hasMethod('plugin_status')) rpc.pluginStatus().then(setPs, () => setPs(null)) }, [st.state?.plugins])
  const row = (id: string) => ps?.plugins.find((x) => x.id === id)
  useEffect(() => {
    if (!job || job.state !== 'running') return
    const t = window.setTimeout(async () => {
      try {
        const r = await rpc.pluginJob(job.id)
        jobTick(taskFor(job.id, `${VERB[job.verb]}: ${job.plugin === 'all' ? 'все плагины' : job.plugin}`), r)
        setJob({ ...job, state: r.state, log: r.log_tail, message: [r.message, r.detail].filter(Boolean).join(': '), action: r.action ?? (r.code === 'plugin.lib_abi_breaks' || r.plugin_code === 'plugin.lib_abi_breaks' ? 'plugin_migrate' : undefined),
          updated: r.updated ? (r.updated.length ? r.updated.map((u) => `${u.id} ${u.version}`).join(', ') : 'менять нечего') : undefined })
        if (r.state !== 'running') await load(true)
      } catch (e) {
        taskFor(job.id, `${VERB[job.verb]}: ${job.plugin}`).fail(errText(e))
        setJob({ ...job, state: 'failed', message: errText(e) })
      }
    }, 1200)
    return () => clearTimeout(t)
  }, [job])
  const start = async (id: string, verb: Verb) => {
    if (verb === 'remove' && !(await askConfirm(`Удалить плагин «${id}»?`, { title: 'Удалить плагин?', ok: 'Удалить', danger: true }))) return
    if (verb === 'migrate' && !(await askConfirm('Обновить совместимые плагины одним переходом? Подключения на пару секунд перезапустятся', { title: 'Обновить плагины вместе?', ok: 'Обновить' }))) return
    setJob({ id: '', plugin: id, verb, state: 'running' })
    try {
      const r = verb === 'install' ? await rpc.pluginInstall(id) : verb === 'remove' ? await rpc.pluginRemove(id)
        : verb === 'migrate' ? await rpc.pluginMigrate() : await rpc.pluginUpdate(id === 'all' ? undefined : id)
      if (r.job) { taskFor(r.job, `${VERB[verb]}: ${id === 'all' ? 'все плагины' : id}`, 'Запускаю…'); setJob({ id: r.job, plugin: id, verb, state: 'running' }) }
      else { setJob({ id: '', plugin: id, verb, state: 'done' }); await load(true) }
    } catch (e) {
      const m = e instanceof RpcError ? [e.code === 'in_use' ? 'нужен подключениям' : e.message, e.detail].filter(Boolean).join(': ') : String(e)
      startTask(`${VERB[verb]}: ${id === 'all' ? 'все плагины' : id}`).fail(m)
      setJob({ id: '', plugin: id, verb, state: 'failed', message: m })
    }
  }
  const busy = job?.state === 'running'
  const rows = [...PLUGINS.map((p) => ({ ...p, v: have[p.id] })), ...extra.map((id) => ({ id, name: id, text: '', color: '#475569', mark: id.slice(0, 2).toUpperCase(), v: have[id] }))]
    .filter((p) => p.v || !avail || avail.some((a) => a.id === p.id))
    .sort((x, y) => Number(!x.v) - Number(!y.v))
  const meta = (id: string) => avail?.find((a) => a.id === id)
  return (
    <Block title="Плагины ядра" count={Object.keys(have).length}
      actions={w && ps?.plugins.some((x) => x.update) ? <Btn sm disabled={busy} onClick={() => void start('all', 'update')}>Обновить все</Btn> : undefined} note={avail && coreAtLeast(st.state?.core.version, '2.7.0') ? 'Для AmneziaWG и WireGuard в полной сборке Steer доступен TUN. Транспорт AWG в WARP требует модуль Linux.' : avail ? 'Протоколы и мосты — плагины ядра. Ставятся из пакета ядра, без интернета (AmneziaWG скачивает модуль ядра).' : 'Этот роутер пока не умеет ставить плагины из панели — скопируйте команду (значок справа) и выполните по SSH.'}>
      {job && (
        <div class={`sr-callout${job.state === 'failed' ? ' bad' : ''}`} style={{ marginBottom: 10 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            {busy && <Spin decorative />}
            <span><b>{VERB[job.verb]} {job.plugin === 'all' ? 'плагинов' : job.plugin}</b> — {busy ? 'идёт…' : job.state === 'done' ? `готово${job.updated ? `: ${job.updated}` : ''}` : `ошибка${job.message ? `: ${job.message}` : ''}`}</span>
            {!busy && job.action === 'plugin_migrate' && w && <Btn sm kind="primary" onClick={() => void start('all', 'migrate')}>Обновить вместе</Btn>}
            {!busy && <span style={{ marginLeft: 'auto' }}><IconBtn icon="x" label="Скрыть" onClick={() => setJob(null)} /></span>}
          </div>
          {job.log && <pre class="sr-mono sr-joblog">{job.log}</pre>}
        </div>
      )}
      {avail && !avail.length && (
        <div class="sr-callout" style={{ marginBottom: 10 }}>Ставить нечего: в пакете ядра нет плагинов в комплекте, а подключённые репозитории их не дали (или их подпись не сходится с ключами ядра). Проверьте по SSH: <span class="sr-mono">steer plugin search</span>.</div>
      )}
      <div class="sr-plugins">
        {rows.map((p) => {
          const m = meta(p.id)
          return (
            <div key={p.id} class={`sr-plugin${p.v ? '' : ' off'}`} title={p.text}>
              <SvcIco sm color={p.color} mark={p.mark} />
              <span class="sr-plugin-name">{p.name}{m?.needs_network && !p.v && <span class="sr-muted sr-small" style={{ fontWeight: 400 }}> · нужна сеть</span>}</span>
              {p.v ? <>
                <PluginVer v={p.v} r={row(p.id)} busy={busy} w={w && !!avail} onUpdate={() => void start(p.id, 'update')} />
                {w && avail && <span class="sr-plugin-rm"><IconBtn icon="trash" label={`Удалить ${p.name}`} disabled={busy} onClick={() => void start(p.id, 'remove')} /></span>}
              </> : w && avail ? <Btn sm disabled={busy} onClick={() => void start(p.id, 'install')}>{busy && job?.plugin === p.id ? 'Устанавливаю…' : 'Установить'}</Btn>
                : <CmdCopy cmd={`steer plugin install ${p.id}`} />}
            </div>
          )
        })}
      </div>
    </Block>
  )
}

/* Бэкенд без установки плагинов (нет plugins_available): команда для SSH с копированием. */
function CmdCopy({ cmd }: { cmd: string }) {
  const [ok, setOk] = useState(false)
  return (
    <span class="sr-plugin-cmd" title={`Установить по SSH: ${cmd}`}>
      <IconBtn icon={ok ? 'check' : 'copy'} label={`Скопировать: ${cmd}`} onClick={() => { void navigator.clipboard?.writeText(cmd); setOk(true); setTimeout(() => setOk(false), 1500) }} />
    </span>
  )
}

/* ── История настроек: прежние версии — в черновик, на роутер обычным «Применить» ── */
function History() {
  const st = useStore(), w = canWrite()
  const [items, setItems] = useState<{ id: string; at: number; outputs: number; rules: number }[] | null>(null)
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState('')
  const rev = st.state?.rev
  useEffect(() => {
    if (!hasMethod('spec_history')) return
    let stop = false
    rpc.specHistory().then((r) => { if (!stop) setItems(r.items) }, (e) => { if (!stop) setErr(errText(e)) })
    return () => { stop = true }
  }, [rev])
  if (!hasMethod('spec_history') || (items !== null && !items.length && !err)) return null
  const take = async (id: string, at: number) => {
    if (busy || !st.draft) return
    if (!(await askConfirm(`Положить в черновик настройки от ${new Date(at * 1000).toLocaleString('ru-RU')}? Текущие несохранённые правки заменятся; на роутер они попадут только после «Сохранить и применить».`, { title: 'Загрузить прежние настройки?', ok: 'Загрузить в черновик' }))) return
    setBusy(id); setErr('')
    try {
      const { spec } = await rpc.specHistoryGet(id)
      if (st.draft) xsRestore(spec, st.draft)
      edit((d) => { for (const k of Object.keys(d)) delete d[k]; Object.assign(d, structuredClone(spec)) })
      setFlash('Прежние настройки в черновике. Проверьте и нажмите «Сохранить и применить»')
    } catch (e) { setErr(errText(e)) }
    setBusy('')
  }
  return (
    <Block title="История настроек" note="Встроенная история SteerKA: роутер хранит последние пять конфигураций перед применением. Кнопка загружает выбранную версию в черновик панели; на роутер она попадёт только после «Сохранить и применить».">
      {err && <p class="sr-small sr-callout bad">{err}</p>}
      {items === null ? <Spin /> : <div class="sr-list">
        {items.map((h) => (
          <div class="sr-row" key={h.id} style={{ gap: 12 }}>
            <div style={{ flex: 1, minWidth: 0 }}>
              <div>{new Date(h.at * 1000).toLocaleString('ru-RU', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}</div>
              <div class="sr-small sr-muted">{h.outputs}{'\u00a0'}{plural(h.outputs, 'подключение', 'подключения', 'подключений')} · {h.rules}{'\u00a0'}{plural(h.rules, 'правило', 'правила', 'правил')}</div>
            </div>
            {w && <Btn sm disabled={!!busy || !st.draft} onClick={() => void take(h.id, h.at)} style={{ flexShrink: 0 }}>{busy === h.id ? 'Загружаю…' : 'Загрузить в черновик'}</Btn>}
          </div>
        ))}
      </div>}
    </Block>
  )
}

/* ── Настройки целиком: запасной путь для всего, у чего ещё нет формы ─────────── */
export function specError(t: string): { spec?: Spec; error: string } {
  let v: unknown
  try { v = JSON.parse(t) } catch (e) { return { error: `Не JSON: ${errText(e)}` } }
  if (!v || typeof v !== 'object' || Array.isArray(v)) return { error: 'Нужен объект { … }' }
  const o = v as Spec
  if (o.version !== 2) return { error: 'Нужен "version": 2' }
  for (const k of ['outputs', 'lists', 'clients', 'dns', 'lan'] as const) if (o[k] !== undefined && (typeof o[k] !== 'object' || o[k] === null || Array.isArray(o[k]))) return { error: `«${k}» должен быть объектом` }
  if (o.rules !== undefined && !Array.isArray(o.rules)) return { error: '«rules» должен быть списком' }
  return { spec: o, error: '' }
}
function RawSpec() {
  const st = useStore(), w = canWrite()
  const [text, setText] = useState<string | null>(null)
  const check = text === null ? { error: '' } : specError(text)
  const take = () => {
    if (!check.spec) return
    const next = check.spec
    if (st.draft) xsRestore(next, st.draft)
    edit((d) => { for (const k of Object.keys(d)) delete d[k]; Object.assign(d, structuredClone(next)) })
    setText(null)
  }
  return (
    <Block title="Настройки целиком" note="Для того, чего нет в формах панели. Справочник ключей — docs/spec-v2.md ядра steer">
      <Btn sm icon="pencil" disabled={!st.draft} onClick={() => setText(JSON.stringify(xsMasked(st.draft), null, 2))}>{w ? 'Открыть и править' : 'Посмотреть'}</Btn>
      {text !== null && <Modal wide title="Настройки целиком" onClose={() => setText(null)}>
        <div class="sr-form">
          <p class="sr-small sr-sec">Это черновик — тот же, что меняют формы панели. «Готово» кладёт текст в черновик; на роутер он попадёт по «Сохранить и применить», и steer сначала проверит его целиком: если не примет — ничего не изменится, а причина появится внизу.</p>
          <textarea aria-label="Настройки целиком" class="sr-mono sr-raw" rows={24} spellcheck={false} readOnly={!w} value={text} onInput={(e) => setText(e.currentTarget.value)} />
          {check.error && <p role="alert" class="sr-small sr-callout bad">{check.error}</p>}
          <div class="sr-modal-actions">
            <Btn onClick={() => setText(null)}>{w ? 'Отмена' : 'Закрыть'}</Btn>
            {w && <Btn kind="primary" disabled={!!check.error} onClick={take}>Готово</Btn>}
          </div>
        </div>
      </Modal>}
    </Block>
  )
}

/* Версия плагина и что с ней: обновление, откатившиеся версии (bad_versions) и повтор. */
function PluginVer({ v, r, busy, w, onUpdate }: { v: string; r?: PluginRow; busy: boolean; w: boolean; onUpdate: () => void }) {
  /* Откат важен, пока откатившаяся версия новее установленной. Пометки о версии, которая уже стоит или
   * обогнана (менеджер хранит их и после обновления), — история, их не показываем. */
  const bad = Object.entries(r?.bad_versions ?? {}).filter(([ver]) => !coreAtLeast(v, ver))
  const note = [r?.update && `есть ${r.update}${r.update_security ? ', важное' : ''}`, ...bad.map(([ver]) => `${ver} откатилась`)].filter(Boolean) as string[]
  const why = [r?.update_security && 'Обновление с исправлениями безопасности', ...bad.map(([ver, t]) => `${ver}: ${t}`)].filter(Boolean).join('\n')
  return (
    <>
      <State tone="ok" text={v} />
      {note.length > 0 && (
        <span class="sr-plugin-sub">
          <span class="sr-small sr-muted" title={why || undefined}>{note.join(' · ')}</span>
          {w && <Btn sm disabled={busy} onClick={onUpdate}>{r?.update ? 'Обновить' : 'Повторить'}</Btn>}
        </span>
      )}
    </>
  )
}
