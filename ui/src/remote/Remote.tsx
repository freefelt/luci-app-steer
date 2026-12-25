import { render } from 'preact'
import { useEffect, useRef, useState } from 'preact/hooks'
import type { Bridge } from '../rpc'
import type { Pwa } from '../shell'
import { Logo } from '../ui/Logo'
import { Spin } from '../ui/kit'
import { connect, pair, parseCode, RemoteError, bridge, type Device, type Link, type Pairing } from './client'
import { generateKey } from './noise'
import { devices, keyMode } from './store'
import { errText } from '../rpc'

/* SteerKA снаружи — PWA на имени входа нод (remote.steerui.click).
 *
 * 1. Ссылка из QR в панели роутера: https://<вход>/<токен>#<секрет>. В браузере страница ведёт
 *    по шагам установки на экран «Домой»: у установленного приложения своё хранилище (iOS).
 * 2. В установленном приложении человек ещё раз сканирует тот же QR (или вводит ссылку),
 *    приложение создаёт неизвлекаемый ключ, открывает сквозной канал к роутеру и шлёт заявку.
 * 3. Владелец в панели роутера сверяет код и нажимает «Разрешить» — дальше та же панель, что дома. */

type Mount = (node: HTMLElement, bridge: Bridge, opts?: { pwa?: Pwa; remote?: boolean }) => () => void
type InstallPrompt = Event & { prompt: () => Promise<void> }

const standalone = () => !!(window.matchMedia?.('(display-mode: standalone)').matches || (navigator as { standalone?: boolean }).standalone)
const ios = () => /iPhone|iPad|iPod/.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1)
const android = () => /Android/.test(navigator.userAgent)
let installPrompt: InstallPrompt | null = null
window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); installPrompt = e as InstallPrompt })

function theme(el: HTMLElement) {
  const dark = window.matchMedia?.('(prefers-color-scheme: dark)').matches ?? false
  el.dataset.theme = dark ? 'dark' : 'light'
  el.classList.toggle('dark', dark)
}
function deviceName(): string {
  const ua = navigator.userAgent
  if (/iPad/.test(ua)) return 'iPad'
  if (/iPhone/.test(ua)) return 'iPhone'
  const m = /Android [\d.]+; ([^;)]+)/.exec(ua)
  if (m && !/^K$/.test(m[1])) return m[1].trim().slice(0, 40)
  if (android()) return 'Android'
  if (/Mac/.test(ua)) return 'Mac'
  if (/Windows/.test(ua)) return 'Windows'
  return 'Устройство'
}

const HOME = /^http:\/\/(\d{1,3}\.){3}\d{1,3}\/mobile\/$/

/** Запомнить адрес панели роутера дома: он понадобится, когда путь через ноду недоступен. */
export async function remember(d: Device, br: Bridge, save: (d: Device) => Promise<unknown> = devices.put): Promise<void> {
  const r = await br.home_url?.().catch(() => null) as { url?: unknown } | null
  const url = typeof r?.url === 'string' && HOME.test(r.url) ? r.url : undefined
  if (url === d.home || r == null) return
  d.home = url
  await save(d).catch(() => {})
}

/** Пауза без действий: соединение через ретранслятор держит функцию Vercel, без нужды его не держим. */
export const IDLE_MS = 90_000, HIDDEN_MS = 15_000

/** Пауза соединения: после IDLE_MS без касаний или HIDDEN_MS в фоне новые вызовы ждут, а соединение
 * закрывается, когда отвечены все начатые. Первое касание или возврат на экран — снова на связи. */
export function idler(onPause: (paused: boolean) => void, now = () => Date.now()) {
  let last = now(), hiddenAt = 0, paused = false
  let wake: (() => void)[] = []
  const active = () => {
    last = now()
    if (!paused) return
    paused = false; onPause(false)
    const w = wake; wake = []; for (const f of w) f()
  }
  const vis = () => { if (document.hidden) hiddenAt = now(); else active() }
  const evs = ['pointerdown', 'keydown', 'touchstart', 'wheel'] as const
  for (const e of evs) window.addEventListener(e, active, { capture: true, passive: true })
  document.addEventListener('visibilitychange', vis)
  return {
    get paused() { return paused },
    /** Проверка раз в несколько секунд: true — пора на паузу. */
    tick(): boolean {
      if (!paused && (document.hidden ? now() - hiddenAt > HIDDEN_MS : now() - last > IDLE_MS)) { paused = true; onPause(true) }
      return paused
    },
    resumed: () => paused ? new Promise<void>((r) => wake.push(r)) : Promise.resolve(),
    active,
    stop() {
      for (const e of evs) window.removeEventListener(e, active, { capture: true })
      document.removeEventListener('visibilitychange', vis)
    },
  }
}

function pauseNote(paused: boolean) {
  let el = document.querySelector<HTMLElement>('.sr-m-pause')
  if (!el) {
    el = document.createElement('div')
    el.className = 'sr-m-pause'
    el.setAttribute('role', 'status')
    el.textContent = 'Пауза: коснитесь экрана, чтобы обновить'
    document.body.appendChild(el)
  }
  el.hidden = !paused
}

const unb64u = (s: string) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(s.length / 4) * 4, '=')), (c) => c.charCodeAt(0))
const sameKey = (a: ArrayBuffer | null | undefined, b: Uint8Array) => !!a && a.byteLength === b.length && new Uint8Array(a).every((x, i) => x === b[i])

/** Push-уведомления этого устройства: подписка браузера (ключ VAPID — у ретранслятора входа) уходит
 * роутеру, он шлёт события через тот же вход. На iPhone — только в приложении с экрана «Домой». */
export function pushControl(br: Bridge): Pwa['push'] {
  if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) return undefined
  const ask = async (a: Record<string, unknown>) => {
    const r = await br.push_set(a) as { ok?: boolean; on?: boolean; message?: string }
    if (r?.ok === false) throw new Error(r.message || 'Роутер не сохранил подписку.')
    return r?.on === true
  }
  // Ключ — заранее: в Safari подписка должна идти сразу за нажатием, без лишних ожиданий сети.
  let vapid: Promise<string> | null = null
  const loadKey = () => vapid ??= fetch('/api/push').then((x) => x.json() as Promise<{ key?: string }>).then((r) => r.key ?? '', () => { vapid = null; return '' })
  return {
    on: () => { void loadKey(); return ask({}) },
    toggle: async (on) => {
      if (!on) return ask({ off: true })
      const pk = await loadKey()
      if (await Notification.requestPermission() !== 'granted') throw new Error('Уведомления запрещены в настройках браузера для этого сайта.')
      if (!pk) throw new Error('Служба уведомлений недоступна.')
      const key = unb64u(pk), reg = await navigator.serviceWorker.ready
      let sub = await reg.pushManager.getSubscription()
      if (sub && !sameKey(sub.options.applicationServerKey, key)) { await sub.unsubscribe(); sub = null }
      sub ??= await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key })
      const j = sub.toJSON()
      return ask({ endpoint: j.endpoint, p256dh: j.keys?.p256dh, auth: j.keys?.auth })
    },
  }
}

/** Одно соединение на устройство, переподключение при следующем вызове. */
function holder(d: Device, onRevoked: () => void) {
  let cur: Link | null = null, wait: Promise<Link> | null = null
  const idle = idler(pauseNote)
  const timer = window.setInterval(() => {
    if (idle.tick() && cur && !cur.closed && !cur.busy) cur.finish('Пауза')
  }, 5000)
  const get = async (): Promise<Link> => {
    if (idle.paused) await idle.resumed()
    if (cur && !cur.closed) return cur
    wait ??= connect(d).then((l) => {
      cur = l; wait = null
      l.onEvent = (e) => { if (e.ev === 'revoked') onRevoked() }
      return l
    }, (e) => { wait = null; throw e })
    return wait
  }
  return { get, close: () => { window.clearInterval(timer); idle.stop(); pauseNote(false); cur?.finish('Выход') } }
}

export function remote(node: HTMLElement, mount: Mount) {
  let dispose: (() => void) | null = null
  let held: { close: () => void } | null = null
  const clear = (keepSplash = false) => {
    dispose?.(); dispose = null
    for (const c of Array.from(node.children)) if (!(keepSplash && c.classList.contains('sr-splash'))) c.remove()
  }
  const page = (vnode: preact.VNode) => {
    clear()
    const host = document.createElement('div')
    host.className = 'sr an-root sr-m'
    theme(host)
    node.appendChild(host)
    render(vnode, host)
    dispose = () => { render(null, host); host.remove() }
  }
  const forget = async (d: Device, note: string) => { await devices.remove(d.dev).catch(() => {}); void show(note) }
  const open = async (d: Device) => {
    clear(true)
    held?.close()
    const h = holder(d, () => void forget(d, 'Доступ этого устройства отозван на роутере.'))
    held = h
    try { await h.get() } catch (e) {
      if (e instanceof RemoteError && e.code === -2) return forget(d, 'Роутер больше не знает это устройство. Добавьте его заново.')
      return page(<Offline d={d} why={errText(e)} retry={() => void open(d)} />)
    }
    let gone = false
    const br = bridge(h.get, () => { if (!gone) { gone = true; void forget(d, 'Роутер отказал в доступе. Добавьте устройство заново.') } })
    dispose = mount(node, br, {
      remote: true,
      pwa: { home: d.home, push: pushControl(br), logout: () => { gone = true; h.close(); void forget(d, 'Устройство отвязано на этом телефоне. На роутере его стоит отозвать.') } },
    })
    void remember(d, br)
  }
  const request = (code: Pairing) => page(<Request code={code} done={(d) => void open(d)} fail={(m) => void show(m)} />)
  const show = async (note?: string) => {
    const list = await devices.list().catch(() => [] as Device[])
    const live = list.filter((d) => d.exp > Date.now() / 1000)
    if (live.length === 1 && !note) return open(live[0])
    page(<Start note={note} list={live} open={(d) => void open(d)} got={request} />)
  }
  // Ссылка из QR. Секрет — во фрагменте; из адресной строки и истории он убирается сразу.
  const token = /^\/([A-Za-z0-9_-]{22})$/.exec(location.pathname)?.[1]
  const code = token ? parseCode(`${token}#${location.hash.slice(1)}`) : null
  if (token) history.replaceState(null, '', '/r/')
  if (code && !standalone()) page(<Install code={code} proceed={() => request(code)} />)
  else if (code) request(code)
  else void show()
}

function Shell({ sub, children }: { sub: string; children: preact.ComponentChildren }) {
  return (
    <main class="sr-m-page sr-m-center">
      <section class="sr-m-card sr-m-login">
        <Logo size={56} />
        <h1 class="sr-m-title">SteerKA</h1>
        <p class="sr-m-sub">{sub}</p>
        {children}
      </section>
    </main>
  )
}

/** Шаг 3: установка на экран «Домой». Привязка — уже в установленном приложении. */
function Install({ code, proceed }: { code: Pairing; proceed: () => void }) {
  const [can, setCan] = useState(!!installPrompt)
  useEffect(() => { const f = () => setCan(true); window.addEventListener('beforeinstallprompt', f); return () => window.removeEventListener('beforeinstallprompt', f) }, [])
  const steps = ios()
    ? ['Нажмите «Поделиться» внизу Safari.', 'Выберите «На экран „Домой“» и нажмите «Добавить».', 'Откройте SteerKA с экрана «Домой».']
    : android()
      ? ['Откройте меню браузера (⋮).', 'Выберите «Установить приложение» или «Добавить на главный экран».', 'Откройте SteerKA с главного экрана.']
      : ['Установите страницу как приложение (значок в адресной строке) или откройте ссылку на телефоне.', 'Откройте установленное приложение.']
  return (
    <Shell sub="Удалённый доступ к роутеру. Сначала установите приложение">
      <ol class="sr-m-steps">
        {[...steps, 'Нажмите «Сканировать QR» и наведите камеру на тот же код в панели роутера.'].map((s, i) => (
          <li key={i}><span class="sr-m-num">{i + 1}</span><span>{s}</span></li>
        ))}
      </ol>
      {can && <button type="button" class="sr-btn primary sr-m-wide" onClick={() => void installPrompt?.prompt()}>Установить</button>}
      <p class="sr-small sr-muted">Код действует 10 минут{code.host ? ` и ведёт на ${code.host}` : ''}. Если он истечёт, в панели роутера нажмите «Добавить удалённый доступ» ещё раз.</p>
      <button type="button" class="sr-btn ghost sr-m-wide" onClick={proceed}>Продолжить без установки</button>
    </Shell>
  )
}

/** Шаг 4: сканер QR. BarcodeDetector, иначе jsQR из оболочки ноды; запасной путь — ввод ссылки. */
function Scanner({ got, close }: { got: (text: string) => void; close: () => void }) {
  const video = useRef<HTMLVideoElement>(null)
  const [err, setErr] = useState('')
  useEffect(() => {
    let stop = false, stream: MediaStream | null = null
    void (async () => {
      try {
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' }, audio: false })
        const v = video.current!
        v.srcObject = stream
        await v.play()
        const BD = (window as unknown as { BarcodeDetector?: new (o: object) => { detect: (s: CanvasImageSource) => Promise<{ rawValue: string }[]> } }).BarcodeDetector
        const detector = BD ? new BD({ formats: ['qr_code'] }) : null
        const jsqr = detector ? null : await loadJsQR()
        const canvas = document.createElement('canvas'), ctx = canvas.getContext('2d', { willReadFrequently: true })!
        while (!stop) {
          let text = ''
          if (detector) text = (await detector.detect(v).catch(() => []))[0]?.rawValue ?? ''
          else if (jsqr && v.videoWidth) {
            canvas.width = v.videoWidth; canvas.height = v.videoHeight
            ctx.drawImage(v, 0, 0)
            text = jsqr(ctx.getImageData(0, 0, canvas.width, canvas.height).data, canvas.width, canvas.height)?.data ?? ''
          }
          if (text && parseCode(text)) { got(text); return }
          await new Promise((r) => setTimeout(r, 200))
        }
      } catch { setErr('Камера недоступна. Разрешите доступ к камере или вставьте ссылку из панели роутера.') }
    })()
    return () => { stop = true; stream?.getTracks().forEach((t) => t.stop()) }
  }, [])
  return (
    <>
      {err ? <p class="sr-m-err" role="alert">{err}</p>
        : <video ref={video} playsInline muted style={{ width: '100%', borderRadius: 12, background: '#000', aspectRatio: '1' , objectFit: 'cover' }} />}
      <button type="button" class="sr-btn ghost sr-m-wide" onClick={close}>Ввести ссылку вручную</button>
    </>
  )
}
type JsQR = (d: Uint8ClampedArray, w: number, h: number) => { data: string } | null
function loadJsQR(): Promise<JsQR | null> {
  const w = window as unknown as { jsQR?: JsQR }
  if (w.jsQR) return Promise.resolve(w.jsQR)
  return new Promise((resolve) => {
    const s = document.createElement('script')
    s.src = '/r/jsqr.js'
    s.onload = () => resolve(w.jsQR ?? null)
    s.onerror = () => resolve(null)
    document.head.appendChild(s)
  })
}

function Start({ note, list, open, got }: { note?: string; list: Device[]; open: (d: Device) => void; got: (c: Pairing) => void }) {
  const [text, setText] = useState('')
  const [scan, setScan] = useState(false)
  const code = parseCode(text)
  return (
    <Shell sub="Панель роутера вне дома">
      {note && <p class="sr-m-err" role="alert">{note}</p>}
      {list.map((d) => (
        <button type="button" class="sr-btn sr-m-wide" key={d.dev} style={{ justifyContent: 'space-between' }} onClick={() => open(d)}>
          <span>{d.label || 'Роутер'}</span><span class="sr-muted sr-small">{d.name}</span>
        </button>
      ))}
      {scan ? <Scanner got={(t) => { const c = parseCode(t); if (c) got(c) }} close={() => setScan(false)} /> : <>
        <p class="sr-small">Чтобы добавить роутер, откройте дома его панель: «Удалённый доступ» → «Добавить удалённый доступ», и отсканируйте QR.</p>
        <button type="button" class="sr-btn primary sr-m-wide" onClick={() => setScan(true)}>Сканировать QR</button>
        <label class="sr-field"><span>Или вставьте ссылку из панели</span>
          <input class="sr-mono" autocapitalize="off" value={text} placeholder="https://steerui-remote.vercel.app/…" onInput={(e) => setText((e.target as HTMLInputElement).value.trim())} /></label>
        <button type="button" class="sr-btn sr-m-wide" disabled={!code} onClick={() => code && got(code)}>Продолжить</button>
      </>}
    </Shell>
  )
}

/** Шаг 4–5: имя устройства, заявка и код сверки до «Разрешить» на роутере. */
function Request({ code, done, fail }: { code: Pairing; done: (d: Device) => void; fail: (m: string) => void }) {
  const [name, setName] = useState(deviceName)
  const [sent, setSent] = useState(false)
  const [sas, setSas] = useState('')
  const [step, setStep] = useState('')
  const go = async () => {
    setSent(true)
    try {
      setStep('Создаю ключ устройства…')
      // Проверить хранилище ДО заявки: после «Разрешить» терять ключ уже нельзя.
      const key = await generateKey(await keyMode() === 'bytes')
      setStep('Отправляю заявку роутеру…')
      // Вход — та нода, что отдала страницу (по http — только локальная проверка).
      const host = location.protocol === 'http:' ? `ws://${location.host}/r/ws` : code.host || location.host
      const d = await pair({ host, code, key, name: name.trim() || deviceName(),
        onSas: (s) => { setSas(s); setStep('Заявка у роутера. Сверьте код и нажмите «Разрешить» в панели роутера.') } })
      await devices.put(d)
      done(d)
    } catch (e) { fail(errText(e)) }
  }
  if (!sent) return (
    <Shell sub="Заявка на удалённый доступ">
      <label class="sr-field"><span>Имя этого устройства</span><input value={name} maxLength={64} onInput={(e) => setName((e.target as HTMLInputElement).value)} /></label>
      <p class="sr-small sr-muted">Его увидит владелец роутера. Роль и срок доступа он выберет сам.</p>
      <button type="button" class="sr-btn primary sr-m-wide" disabled={!name.trim()} onClick={() => void go()}>Отправить заявку</button>
    </Shell>
  )
  return (
    <Shell sub="Заявка на удалённый доступ">
      <p class="sr-small" style={{ margin: 0, textAlign: 'center' }}>{step}</p>
      {sas ? <p class="sr-mono" style={{ fontSize: 34, fontWeight: 700, letterSpacing: '0.18em', margin: '8px 0', textAlign: 'center' }}>{sas.slice(0, 3)} {sas.slice(3)}</p>
        : <Spin style={{ alignSelf: 'center' }} />}
      {sas && <p class="sr-small sr-muted">Если в панели роутера другой код — нажмите там «Отклонить»: заявку прислал кто-то другой.</p>}
    </Shell>
  )
}

function Offline({ d, why, retry }: { d: Device; why: string; retry: () => void }) {
  useEffect(() => { const t = window.setTimeout(retry, 15000); return () => window.clearTimeout(t) }, [])
  return (
    <Shell sub={`${d.label || 'Роутер'} сейчас недоступен`}>
      <p class="sr-m-err" role="alert">{why}</p>
      <button type="button" class="sr-btn primary sr-m-wide" onClick={retry}>Повторить</button>
      {d.home && <a class="sr-btn sr-m-wide" href={d.home}>Я дома — открыть панель роутера</a>}
      {d.home && <p class="sr-small sr-muted">Дома панель открывается напрямую, без ноды. Войдите паролем роутера.</p>}
    </Shell>
  )
}
