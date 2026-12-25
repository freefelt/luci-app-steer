import { render } from 'preact'
import './app.css'
import App from './App'
import { setBridge, type Bridge } from './rpc'
import { setPwa, type Pwa } from './shell'
import { mobile as startMobile } from './mobile/Mobile'
import { remote as startRemote } from './remote/Remote'

/* Тема — от страницы LuCI: тёмная, если фон страницы тёмный (bootstrap-dark, argon-dark, material). */
function syncTheme(root: HTMLElement) {
  const bg = getComputedStyle(document.body).backgroundColor
  const m = bg.match(/\d+(\.\d+)?/g)
  let dark = window.matchMedia?.('(prefers-color-scheme: dark)').matches ?? false
  if (m && m.length >= 3 && !(m.length >= 4 && Number(m[3]) === 0)) dark = (Number(m[0]) * 299 + Number(m[1]) * 587 + Number(m[2]) * 114) / 1000 < 128
  root.dataset.theme = dark ? 'dark' : 'light'
  root.classList.toggle('dark', dark)
}

/* Подложка во всю ширину области содержимого LuCI: контейнер темы держит поля по бокам
 * (bootstrap — 32px у #maincontent), а панель — приложение, ей нужен весь экран. */
function syncBleed(root: HTMLElement) {
  const host = root.parentElement
  if (!host) return
  const box = (document.querySelector('#maincontent') as HTMLElement | null) ?? host
  const cs = getComputedStyle(box)
  const narrow = window.innerWidth <= 900
  root.style.setProperty('--sr-bleed-l', narrow ? `-${cs.paddingLeft}` : '0px')
  root.style.setProperty('--sr-bleed-r', narrow ? `-${cs.paddingRight}` : '0px')
}

export function mount(node: HTMLElement, bridge: Bridge, opts?: { pwa?: Pwa; remote?: boolean }): () => void {
  setPwa(opts?.pwa ?? null)
  setBridge(bridge, !!opts?.remote)
  const root = document.createElement('div')
  root.className = 'sr an-root'
  node.appendChild(root)
  syncTheme(root); syncBleed(root)
  const obs = new MutationObserver(() => syncTheme(root))
  obs.observe(document.documentElement, { attributes: true, attributeFilter: ['class', 'data-theme', 'data-darkmode'] })
  obs.observe(document.body, { attributes: true, attributeFilter: ['class', 'style'] })
  const onResize = () => syncBleed(root)
  window.addEventListener('resize', onResize)
  // The app shell is drawn immediately. Page data is loaded in the background, like
  // Andromeda: the LuCI splash is removed as soon as the bundle is ready.
  node.querySelector<HTMLElement>(':scope > .sr-splash')?.remove()
  render(<App />, root)
  return () => { render(null, root); obs.disconnect(); window.removeEventListener('resize', onResize); root.remove() }
}

/** Страница /mobile/ (PWA). Экспорт, а не только поле window: сборка IIFE присваивает SteerLuci экспорты модуля. */
export function mobile(node: HTMLElement) { startMobile(node, mount) }

/** Страница /r/ на ноде: панель снаружи через удалённый доступ. */
export function remote(node: HTMLElement) { startRemote(node, mount) }

;(window as unknown as { SteerLuci: unknown }).SteerLuci = { mount, mobile, remote }
