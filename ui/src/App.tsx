import { ResetClean, Takeover } from './sections/Takeover'
import type { ComponentChildren } from 'preact'
import { useEffect, useState } from 'preact/hooks'
import { Icon } from './icons'
import { apply, canWrite, changes, discard, load, openPanel, setFlash, setNavigator, startLive, useStore } from './store'
import { isRemote, rpc, errText } from './rpc'
import { Btn, ConfirmHost, Dot, Spin } from './ui/kit'
import { TaskDock } from './ui/tasks'
import { Updates } from './ui/Updates'
import { Logo } from './ui/Logo'
import pkg from '../package.json'
import { getPwa, type Pwa } from './shell'
import Rules, { type RulesView } from './sections/Rules'
import Dns from './sections/Dns'
import Devices from './sections/Devices'
import { CoreInstall } from './ui/CoreInstall'
import Warp from './sections/Warp'
import Settings from './sections/Settings'
import Remote from './sections/Remote'
import ZmMigrate from './sections/ZmMigrate'
import Zapret2 from './sections/Zapret2'
import Requests from './sections/Requests'
import Diagnostics from './sections/Diagnostics'

export type SectionId = 'rules' | 'connections' | 'rulesList' | 'devices' | 'dns' | 'zapret2' | 'warp' | 'requests' | 'diagnostics' | 'remote' | 'settings'
const SECTIONS: { id: SectionId; label: string; short: string; icon: string }[] = [
  { id: 'rules', label: 'Правила и VPN', short: 'Правила', icon: 'rules' },
  { id: 'connections', label: 'Подключения', short: 'Подкл.', icon: 'connections' },
  { id: 'rulesList', label: 'Правила', short: 'Правила', icon: 'list' },
  { id: 'devices', label: 'Клиенты', short: 'Клиенты', icon: 'devices' },
  { id: 'dns', label: 'DNS', short: 'DNS', icon: 'dns' },
  { id: 'zapret2', label: 'Zapret2', short: 'Zapret2', icon: 'zapret' },
  { id: 'warp', label: 'WARP', short: 'WARP', icon: 'warp' },
  { id: 'requests', label: 'Запросы', short: 'Запросы', icon: 'requests' },
  { id: 'diagnostics', label: 'Диагностика', short: 'Диагн.', icon: 'stethoscope' },
  { id: 'settings', label: 'Настройки', short: 'Настройки', icon: 'settings' },
]

const READONLY: Record<string, string> = {
  readonly_splify2: 'Установлен splify2 — он управляет steer. Здесь только просмотр, чтобы две панели не переписывали настройки друг друга.',
  readonly_unverified: 'Не удалось точно проверить, что splify2 не установлен. Пока только просмотр.',
  no_core: 'Ядро steer не найдено или слишком старое: нужен steer 2.3.1 или новее.',
  no_source: 'Настройки лежат не в /etc/steer/spec.yaml — панель их не правит.',
}

export default function App() {
  // Версия установленного пакета с номером сборки (0.1.0-r30): package.json знает только 0.1.0.
  const [uiVer, setUiVer] = useState<string | undefined>()
  useEffect(() => { rpc.updateStatus().then((u) => setUiVer(u.ui?.version ?? undefined), () => {}) }, [])
  const st = useStore()
  const [section, setSection] = useState<SectionId>(() => {
    try { return (sessionStorage.getItem('steer-ui:section') as SectionId) || 'rules' } catch { return 'rules' }
  })
  const [again, setAgain] = useState(0)
  useEffect(() => { void openPanel(); return startLive() }, [])
  useEffect(() => { try { sessionStorage.setItem('steer-ui:section', section) } catch { /* приватный режим */ } }, [section])
  const [view, setView] = useState<RulesView>({ page: 'board' })
  const pwa = getPwa()
  const [drawer, setDrawer] = useState(false)
  useEffect(() => {
    if (!drawer) return
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape') setDrawer(false) }
    window.addEventListener('keydown', k); return () => window.removeEventListener('keydown', k)
  }, [drawer])
  const go = (id: SectionId) => { setDrawer(false); setView({ page: 'board' }); if (id === section) setAgain((n) => n + 1); else setSection(id) }
  useEffect(() => { setNavigator((id) => { setDrawer(false); setView({ page: 'board' }); setSection(id as SectionId) }); return () => setNavigator(null) }, [])

  const outs = st.draft?.outputs ?? {}
  const rulesN = st.draft?.rules?.length ?? 0
  const warpN = Object.keys(outs).filter((n) => /^(suwarp|warp-zm)[1-3]$/.test(n)).length
  const connsN = Object.entries(outs).filter(([, o]) => o && typeof o === 'object' && o.kind !== 'group').length
  const fail = st.live?.diag.fail ?? 0
  const counts: Partial<Record<SectionId, { text: string; alarm?: boolean; title?: string }>> = {
    rules: rulesN ? { text: String(rulesN) } : undefined,
    rulesList: rulesN ? { text: String(rulesN) } : undefined,
    connections: connsN ? { text: String(connsN) } : undefined,
    warp: warpN ? { text: String(warpN) } : undefined,
    diagnostics: fail ? { text: String(fail), alarm: true, title: `Проблем — ${fail}. Подробности в «Диагностике»` } : undefined,
  }
  const n = changes()
  useEffect(() => {
    if (!n) return
    const onUnload = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = '' }
    window.addEventListener('beforeunload', onUnload)
    return () => window.removeEventListener('beforeunload', onUnload)
  }, [n > 0])
  const core = st.state?.core
  const noCore = st.state?.mode === 'no_core' && !core?.version
  const coreTone = noCore || (core && !core.running) ? 'bad' : core ? 'ok' : 'idle'
  const coreText = noCore ? 'steer не установлен' : core ? (core.running ? 'ядро работает' : 'ядро остановлено') : 'ядро: проверяю'

  return (
    <div class={`sr-root an-backdrop${pwa ? ' sr-pwa' : ''}`}>
      {pwa && (
        <header class="sr-appbar">
          <button type="button" class="sr-icon-btn sr-appbar-menu" aria-label="Разделы" aria-expanded={drawer} onClick={() => setDrawer(true)}><Icon name="list" size={20} /></button>
          <div class="sr-appbar-title"><Logo size={28} />SteerKA</div>
          <Dot tone={coreTone} label={coreText} />
        </header>
      )}
      {pwa && drawer && <Scrim onClose={() => setDrawer(false)} />}
      <aside class={`sr-rail an-glass-chrome${pwa && drawer ? ' is-open' : ''}`} aria-hidden={pwa && !drawer ? true : undefined} inert={pwa && !drawer ? true : undefined}>
        <div class="sr-brand">
          <span class="sr-logo-hit" onClick={(e) => {
            if (e.detail !== 3) return
            window.dispatchEvent(new Event('steer:check-updates'))
          }}><Logo size={34} /></span>
          <div><div class="sr-brand-name">SteerKA</div><div class="sr-brand-ver">{uiVer ?? pkg.version}{core?.version ? ` · steer ${core.version}` : ''}</div></div>
        </div>
        <nav class="sr-nav" aria-label="Разделы">
          {SECTIONS.filter((s) => s.id !== 'remote' || !isRemote()).map((s) => (
            <button type="button" key={s.id} class="sr-nav-item" aria-current={section === s.id ? 'page' : undefined} onClick={() => go(s.id)}>
              <Icon name={s.icon} />{s.label}
              {counts[s.id] && (counts[s.id]!.alarm
                ? <span class="sr-nav-alarm" title={counts[s.id]!.title} aria-label={counts[s.id]!.title} />
                : <span class="sr-nav-count">{counts[s.id]!.text}</span>)}
            </button>
          ))}
        </nav>
        <div class="sr-rail-foot">
          {!pwa && <Updates />}
          <div class="sr-links">
            <a class="sr-nav-item" href="https://t.me/ssplify" target="_blank" rel="noopener noreferrer"><Icon name="chat" size={18} />Чат в Telegram</a>
            <a class="sr-nav-item" href="https://pay.cloudtips.ru/p/fb925110" target="_blank" rel="noopener noreferrer"><Icon name="heart" size={18} />Поддержать проект</a>
            {pwa && <button type="button" class="sr-nav-item" onClick={() => { setDrawer(false); window.dispatchEvent(new Event('steer:check-updates')) }}><Icon name="refresh" size={18} />Проверить обновления</button>}
            {pwa?.push && <PushToggle push={pwa.push} />}
            {pwa?.home && <a class="sr-nav-item" href={pwa.home}><Icon name="arrow" size={18} />Я дома — открыть панель роутера</a>}
            {pwa && <button type="button" class="sr-nav-item" onClick={pwa.logout}><Icon name="power" size={18} />Выйти</button>}
          </div>
          {/* Версия ядра уже в шапке рядом с логотипом. Здесь только лампа состояния. */}
          <div class="sr-core">
            <Dot tone={coreTone} />
            <span>{coreText}</span>
          </div>
        </div>
      </aside>

      <main class="sr-main">
        {!pwa && <MobileHint />}
        {pwa && <div class="sr-pwa-updates"><Updates /></div>}
        {st.state && st.state.mode !== 'write' && st.state.mode !== 'migrate_zm' && !noCore && (
          <div class="sr-callout" style={{ marginBottom: 16 }}>
            <b>Только просмотр.</b> {READONLY[st.state.mode] ?? ''} {st.state.reasons.join(' ')}
            <Takeover />
            <details class="sr-details"><summary>Не получается? Начать с чистой конфигурации</summary><ResetClean /></details>
          </div>
        )}
        {st.loading ? <AppSkeleton section={section} />
          : st.loadError ? (
            <div class="sr-callout bad">Не удалось прочитать состояние steer: {st.loadError} <Btn sm onClick={() => void load()}>Повторить</Btn>
              <details class="sr-details"><summary>Не получается? Начать с чистой конфигурации</summary><ResetClean /></details></div>
          ) : noCore ? <CoreInstall /> : st.state?.mode === 'migrate_zm' ? <ZmMigrate /> : (
            <div class="sr-view" key={`${section}:${again}`}>
              {section === 'rules' && <Rules view={view} setView={setView} />}
              {section === 'connections' && <Rules view={view} setView={setView} only="connections" />}
              {section === 'rulesList' && <Rules view={view} setView={setView} only="rules" />}
              {section === 'devices' && <Devices />}
              {section === 'dns' && <Dns />}
              {section === 'zapret2' && <Zapret2 />}
              {section === 'warp' && <Warp />}
              {section === 'requests' && <Requests />}
              {section === 'diagnostics' && <Diagnostics />}
              {section === 'remote' && <><Btn sm kind="ghost" onClick={() => go('settings')}>Назад в настройки</Btn><Remote /></>}
              {section === 'settings' && <Settings version={uiVer} onRemote={isRemote() ? undefined : () => go('remote')} />}
            </div>
          )}
      </main>

      {!pwa && <nav class="sr-tabbar" aria-label="Разделы">
        {/* Удалённый доступ — раздел для настройки раз в жизни, в нижнюю панель не помещается. */}
        {SECTIONS.filter((s) => s.id !== 'remote').map((s) => (
          <button type="button" key={s.id} aria-label={s.label} aria-current={section === s.id ? 'page' : undefined} onClick={() => go(s.id)}>
            <Icon name={s.icon} size={20} /><span>{s.short}</span>
          </button>
        ))}
      </nav>}

      <TaskDock />
      <ConfirmHost />
      {(((n > 0 || st.applying || st.applyError) && canWrite()) || (st.flash && !n)) && (
        <ChangesBar>
          {st.flash && !n ? <span class="sr-changes-text" role={st.flashTone === 'bad' ? 'alert' : 'status'}><Icon name={st.flashTone === 'ok' || !st.flashTone ? 'check' : 'info'} size={16} style={{ verticalAlign: '-3px', color: st.flashTone === 'bad' ? 'var(--an-danger)' : st.flashTone === 'warn' ? 'var(--an-warn)' : 'var(--an-success)' }} /> {st.flash}</span> : (
            <>
              <div>
                <div class="sr-changes-text">{st.applying ? 'Применяю…' : `Изменено: ${n}`}</div>
                {st.applyError && <div class="sr-changes-err">{st.applyError.message}{st.applyError.detail ? `\n${st.applyError.detail}` : ''}</div>}
              </div>
              <Btn kind="ghost" disabled={st.applying} onClick={discard}>Отменить</Btn>
              <Btn kind="primary" disabled={st.applying || !n} onClick={() => void apply()}>{st.applying ? <Spin /> : null}Сохранить и применить</Btn>
            </>
          )}
        </ChangesBar>
      )}
    </div>
  )
}

/** Скелет страницы: шапка и меню уже видны, данные догружаются как в Andromeda. */
function AppSkeleton({ section }: { section: SectionId }) {
  const label = SECTIONS.find((s) => s.id === section)?.label ?? 'Загрузка'
  return (
    <div class="sr-view sr-skeleton" aria-busy="true" aria-label={`Загрузка: ${label}`}>
      <div class="sr-sk-head"><div class="sr-sk-line w40" /><div class="sr-sk-line w70" /></div>
      <div class="sr-sk-cards">
        {[0, 1, 2, 3].map((i) => <div class="sr-sk-card" key={i}><div class="sr-sk-line w60" /><div class="sr-sk-line w80" /><div class="sr-sk-line w30" /></div>)}
      </div>
      <p class="sr-small sr-muted" style={{ marginTop: 14 }}>Читаю настройки steer…</p>
    </div>
  )
}

function ChangesBar({ children }: { children: ComponentChildren }) {
  return <div class="sr-changes" role="status">{children}</div>
}

/** На телефоне в LuCI: предложение поставить панель приложением (steerui.lan/mobile). Скрывается навсегда. */
function MobileHint() {
  const KEY = 'steer-ui:mobile-hint'
  const [hidden, setHidden] = useState(() => { try { return localStorage.getItem(KEY) === '1' } catch { return true } })
  const [narrow, setNarrow] = useState(() => window.matchMedia?.('(max-width: 900px) and (pointer: coarse)').matches ?? false)
  useEffect(() => {
    const m = window.matchMedia?.('(max-width: 900px) and (pointer: coarse)')
    if (!m) return
    const f = () => setNarrow(m.matches); m.addEventListener?.('change', f); return () => m.removeEventListener?.('change', f)
  }, [])
  if (hidden || !narrow) return null
  const hide = () => { setHidden(true); try { localStorage.setItem(KEY, '1') } catch { /* приватный режим */ } }
  const here = `${location.protocol}//${location.host}/mobile/`
  return (
    <div class="sr-callout info sr-mobile-hint">
      <div>
        <b>SteerKA на телефоне</b>
        <div>Добавьте панель на экран «Домой»: откроется отдельным приложением с боковым меню. Инструкция — по ссылке <a href="http://steerui.lan/mobile/">steerui.lan/mobile</a>{location.host !== 'steerui.lan' && <> или <a href={here}>{location.host}/mobile</a></>}.</div>
      </div>
      <div class="sr-mobile-hint-actions">
        <a class="sr-btn sm" href={here}>Открыть</a>
        <button type="button" class="sr-icon-btn" aria-label="Скрыть" onClick={hide}><Icon name="x" size={16} /></button>
      </div>
    </div>
  )
}

function Scrim({ onClose }: { onClose: () => void }) {
  return <div class="sr-drawer-scrim" onClick={onClose} />
}

/** Уведомления о сбоях и обновлениях на этот телефон: включатель в меню приложения удалённого доступа. */
function PushToggle({ push }: { push: NonNullable<Pwa['push']> }) {
  const [on, setOn] = useState<boolean | null>(null)
  const [busy, setBusy] = useState(false)
  useEffect(() => { push.on().then(setOn, () => setOn(false)) }, [])
  if (on === null) return null
  const flip = async () => {
    setBusy(true)
    try { setOn(await push.toggle(!on)) } catch (e) { setFlash(errText(e), 'bad') }
    setBusy(false)
  }
  return <button type="button" class="sr-nav-item" disabled={busy} aria-pressed={on} onClick={() => void flip()}>
    <Icon name="bell" size={18} />{on ? 'Уведомления включены' : 'Включить уведомления'}
  </button>
}
