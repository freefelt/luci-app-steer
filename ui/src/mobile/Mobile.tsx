import { render } from 'preact'
import { useEffect, useState } from 'preact/hooks'
import type { Bridge } from '../rpc'
import type { Pwa } from '../shell'
import { Icon } from '../icons'
import { Logo } from '../ui/Logo'
import { Spin } from '../ui/kit'
import { alive, bridge, login, logout, session, UbusError } from './ubus'

/* Страница /mobile/: одна ссылка на всё. В браузере — инструкция, как добавить панель на экран «Домой».
 * С экрана «Домой» (standalone) — вход по паролю роутера и панель с боковым меню. */

type Mount = (node: HTMLElement, bridge: Bridge, opts?: { pwa?: Pwa }) => () => void
type InstallPrompt = Event & { prompt: () => Promise<void>; userChoice: Promise<{ outcome: string }> }

const BROWSER = 'steer-ui:mobile-browser'
const standalone = () => !!(window.matchMedia?.('(display-mode: standalone)').matches || (navigator as { standalone?: boolean }).standalone)
const ios = () => /iPhone|iPad|iPod/.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1)
const android = () => /Android/.test(navigator.userAgent)

let installPrompt: InstallPrompt | null = null
const installListeners = new Set<() => void>()
window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); installPrompt = e as InstallPrompt; installListeners.forEach((f) => f()) })

function theme(el: HTMLElement) {
  const dark = window.matchMedia?.('(prefers-color-scheme: dark)').matches ?? false
  el.dataset.theme = dark ? 'dark' : 'light'
  el.classList.toggle('dark', dark)
}

export function mobile(node: HTMLElement, mount: Mount) {
  let dispose: (() => void) | null = null
  const clear = (keepSplash = false) => {
    dispose?.(); dispose = null
    for (const c of Array.from(node.children)) if (!(keepSplash && c.classList.contains('sr-splash'))) c.remove()
  }
  const page = (vnode: preact.VNode) => {
    clear()
    const host = document.createElement('div')
    host.className = 'sr an-root sr-m'
    theme(host)
    const mq = window.matchMedia?.('(prefers-color-scheme: dark)')
    const onTheme = () => theme(host)
    mq?.addEventListener?.('change', onTheme)
    node.appendChild(host)
    render(vnode, host)
    dispose = () => { mq?.removeEventListener?.('change', onTheme); render(null, host); host.remove() }
  }
  const app = () => {
    clear(true)
    let gone = false
    dispose = mount(node, bridge(() => { if (!gone) { gone = true; showLogin('Сессия закончилась. Войдите снова.') } }), {
      pwa: { logout: () => { gone = true; void logout().then(() => showLogin()) } },
    })
  }
  const showLogin = (note?: string) => page(<Login note={note} done={app} />)
  const showGuide = () => page(<Guide open={() => { try { sessionStorage.setItem(BROWSER, '1') } catch { /* приватный режим */ } void start() }} />)

  async function start() {
    let browser = false
    try { browser = sessionStorage.getItem(BROWSER) === '1' } catch { /* приватный режим */ }
    if (!standalone() && !browser) return showGuide()
    if (await alive(session.get())) return app()
    showLogin()
  }
  void start()
}

function Login({ note, done }: { note?: string; done: () => void }) {
  const [user, setUser] = useState('root')
  const [pass, setPass] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const submit = async (e: Event) => {
    e.preventDefault()
    setBusy(true); setErr('')
    try { await login(user.trim(), pass); done() } catch (x) {
      setBusy(false)
      setErr(x instanceof UbusError && (x.code === 6 || x.code === -32002) ? 'Неверное имя или пароль.' : 'Роутер не ответил. Проверьте, что телефон в сети роутера.')
    }
  }
  return (
    <main class="sr-m-page sr-m-center">
      <form class="sr-m-card sr-m-login" onSubmit={submit}>
        <Logo size={56} />
        <h1 class="sr-m-title">SteerKA</h1>
        <p class="sr-m-sub">{note ?? 'Вход в роутер: те же имя и пароль, что в LuCI.'}</p>
        <label class="sr-field"><span>Имя</span><input autocomplete="username" autocapitalize="off" value={user} onInput={(e) => setUser(e.currentTarget.value)} /></label>
        <label class="sr-field"><span>Пароль</span><input type="password" autocomplete="current-password" value={pass} onInput={(e) => setPass(e.currentTarget.value)} /></label>
        {err && <p class="sr-m-err" role="alert">{err}</p>}
        <button type="submit" class="sr-btn primary sr-m-wide" disabled={busy || !user.trim()}>{busy ? <Spin decorative /> : null}Войти</button>
      </form>
    </main>
  )
}

function Guide({ open }: { open: () => void }) {
  const [canInstall, setCanInstall] = useState(!!installPrompt)
  useEffect(() => { const f = () => setCanInstall(!!installPrompt); installListeners.add(f); return () => { installListeners.delete(f) } }, [])
  const phone = ios() || android()
  const first = ios() ? 'ios' : 'android'
  const install = async () => {
    const p = installPrompt
    if (!p) return
    installPrompt = null; setCanInstall(false)
    await p.prompt().catch(() => {})
  }
  const secure = window.isSecureContext
  const steps = {
    ios: (
      <Steps key="ios" title="iPhone и iPad, Safari" items={[
        <>Нажмите «Поделиться» <span class="sr-m-key" aria-hidden="true"><svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3v12M8 7l4-4 4 4" /><path d="M6 11H5a1 1 0 0 0-1 1v8a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-8a1 1 0 0 0-1-1h-1" /></svg></span> внизу экрана.</>,
        <>Выберите «На экран „Домой“».</>,
        <>Нажмите «Добавить», затем откройте SteerKA с экрана «Домой».</>,
      ]} />
    ),
    android: (
      <Steps key="android" title="Android, Chrome" items={[
        <>Откройте меню <span class="sr-m-key" aria-hidden="true">⋮</span> справа вверху.</>,
        <>Выберите «Установить приложение» или «Добавить на главный экран».</>,
        <>Подтвердите и откройте SteerKA с главного экрана.</>,
      ]} note={secure ? undefined : 'Без HTTPS Chrome может добавить только ярлык: тогда панель откроется во вкладке, но всё будет работать.'} />
    ),
  }
  return (
    <main class="sr-m-page">
      <header class="sr-m-head">
        <Logo size={56} />
        <div>
          <h1 class="sr-m-title">SteerKA на телефоне</h1>
          <p class="sr-m-sub">Добавьте панель на экран «Домой». С этой же ссылки она откроется отдельным приложением: боковое меню, крупные кнопки, без LuCI вокруг.</p>
        </div>
      </header>
      {canInstall && <button type="button" class="sr-btn primary sr-m-wide" onClick={() => void install()}><Icon name="plus" size={16} />Установить SteerKA</button>}
      {!phone && <p class="sr-callout info">Откройте <b>{location.host}/mobile</b> на телефоне, который подключён к этому роутеру.</p>}
      {steps[first]}
      {steps[first === 'ios' ? 'android' : 'ios']}
      <button type="button" class="sr-btn ghost sr-m-wide" onClick={open}>Открыть в браузере</button>
    </main>
  )
}

function Steps({ title, items, note }: { title: string; items: preact.ComponentChildren[]; note?: string }) {
  return (
    <section class="sr-m-card">
      <h2 class="sr-m-h2">{title}</h2>
      <ol class="sr-m-steps">{items.map((x, i) => <li key={i}><span class="sr-m-num">{i + 1}</span><span>{x}</span></li>)}</ol>
      {note && <p class="sr-m-note">{note}</p>}
    </section>
  )
}
