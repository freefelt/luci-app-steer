import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/preact'
import { afterEach, expect, test, vi } from 'vitest'
import { bridge } from '../src/dev/mock'
import { setBridge, type Bridge, type Spec, type State } from '../src/rpc'
import { apply, discard, getStore, load, openPanel } from '../src/store'
import ConnEditor from '../src/sections/ConnEditor'
import Dns from '../src/sections/Dns'
import { AwgState } from '../src/sections/Awg'

afterEach(() => { cleanup(); discard(); sessionStorage.clear(); vi.restoreAllMocks() })
const button = (label: string) => screen.getByRole('button', { name: label }) as HTMLButtonElement
const input = (label: RegExp, value: string) => fireEvent.input(screen.getByLabelText(label), { target: { value } })
const conf = 'awg/az-' + 'a'.repeat(32) + '.conf'
const row = { kind: 'awg', conf }
const outputs = [row, { kind: 'tunnel', protocol: 'vless', subscription: 'sub/vl.sub' }, { kind: 'tunnel', protocol: 'shadowsocks', subscription: 'sub/ss.sub' }]
const preview = { outputs: [{ kind: 'awg' }, { kind: 'tunnel', protocol: 'vless' }, { kind: 'tunnel', protocol: 'shadowsocks' }] }
async function setup(extra: Bridge = {}, version = '2.7.0', configure?: (spec: Spec) => void) {
  const state = await bridge.state() as State
  configure?.(state.spec!)
  setBridge({ ...bridge, state: async () => ({ ...state, core: { ...state.core, version } }),
    amnezia_import: async () => ({ outputs }), amnezia_preview: async () => preview,
    amnezia_cleanup: async () => ({}), awg_options: async () => ({ editable: false }), ...extra })
  await load()
}
function create() {
  render(<ConnEditor name={null} onBack={() => {}} />)
  fireEvent.click(screen.getByRole('button', { name: /WireGuard \/ AmneziaWG/ }))
}

test('Старое ядро сохраняет форму .conf, скрывает TUN, импорт и связки', async () => {
  const call = vi.fn()
  await setup({ amnezia_preview: call, awg_options: call, dns_map: call }, '2.6.0')
  create()
  expect(screen.queryByText('Предпросмотр')).toBeNull()
  expect(screen.getByText('Загрузить .conf')).toBeTruthy()
  cleanup(); render(<ConnEditor name="home" onBack={() => {}} />)
  expect(screen.queryByText(/userspace/)).toBeNull()
  expect(screen.getByText('Заменить файл')).toBeTruthy()
  cleanup(); render(<Dns />)
  expect(screen.queryByText('Связки DNS')).toBeNull()
  expect(call).not.toHaveBeenCalled()
})

test('Для импорта нужны все три права, включая удаление черновика', async () => {
  const access = vi.fn(async (args?: Record<string, unknown>) => ({ access: args?.method !== 'amnezia_cleanup' }))
  const check = vi.fn()
  await setup({ write_access: access, amnezia_preview: check })
  create()
  await waitFor(() => expect(access).toHaveBeenCalledWith({ method: 'amnezia_cleanup' }))
  expect(button('Выбрать файл').disabled).toBe(true)
  expect((screen.getByLabelText(/Ссылка AmneziaVPN/) as HTMLInputElement).disabled).toBe(true)
  expect(check).not.toHaveBeenCalled()
})

test('Открытие панели освобождает потерянные черновики Amnezia только на новом ядре', async () => {
  const drop = vi.fn().mockResolvedValue({})
  const id = 'a'.repeat(32), key = 'steer-ui:az-draft:' + id
  sessionStorage.setItem(key, '1')
  await setup({ amnezia_cleanup: drop }, '2.6.0')
  await openPanel()
  expect(drop).not.toHaveBeenCalled()
  expect(sessionStorage.getItem(key)).toBe('1')
  await setup({ amnezia_cleanup: drop })
  await openPanel()
  expect(drop).toHaveBeenNthCalledWith(1, { drafts: [id] })
  expect(drop).toHaveBeenNthCalledWith(2, { drafts: [] })
  expect(sessionStorage.getItem(key)).toBeNull()
})

test('У импорта есть предпросмотр всей ссылки, отмена освобождает все профили, в хранилище только номера', async () => {
  const start = vi.fn().mockResolvedValue({ outputs }), drop = vi.fn().mockResolvedValue({})
  await setup({ amnezia_import: start, amnezia_cleanup: drop }, '2.7.0-r2', spec => { spec.outputs!.amnezia = { kind: 'direct' } })
  create()
  await waitFor(() => expect((screen.getByLabelText(/Ссылка AmneziaVPN/) as HTMLInputElement).disabled).toBe(false))
  input(/Ссылка AmneziaVPN/, 'vpn://NEVER')
  fireEvent.click(button('Предпросмотр'))
  await screen.findByText('Будут созданы подключения')
  expect(screen.getByText('VLESS')).toBeTruthy()
  expect(screen.getByText('Shadowsocks')).toBeTruthy()
  expect(start).not.toHaveBeenCalled()
  expect(getStore().draft?.outputs?.amnezia2).toBeUndefined()
  fireEvent.click(button('Импортировать'))
  await screen.findByText('Файл профиля')
  const ids = start.mock.calls[0][0].drafts
  expect(ids).toHaveLength(3)
  expect(start).toHaveBeenCalledWith({ data: 'vpn://NEVER', drafts: ids })
  expect(getStore().draft?.outputs).toMatchObject({ amnezia: { kind: 'direct' }, amnezia2: { ...row }, amnezia2_2: outputs[1], amnezia2_3: outputs[2] })
  expect(JSON.stringify([getStore(), sessionStorage])).not.toContain('NEVER')
  expect(getStore().files).toEqual({})
  discard()
  await waitFor(() => expect(drop).toHaveBeenCalledWith({ drafts: ids }))
})

test('Файл .conf проходит предпросмотр, изменение ввода сбрасывает результат, отказ и ошибка транспорта безопасны', async () => {
  const check = vi.fn().mockResolvedValueOnce({ outputs: [{ kind: 'awg' }] })
    .mockResolvedValueOnce({ ok: false, code: 'subscription', message: 'Это ключ подписки Amnezia. Экспортируйте профиль.' })
    .mockRejectedValueOnce(Error('vpn://NEVER'))
  await setup({ amnezia_preview: check })
  create()
  await waitFor(() => expect(button('Выбрать файл').disabled).toBe(false))
  const file = document.querySelector('input[type=file]')!, text = '[Interface]\nPrivateKey=NEVER\n[Peer]'
  Object.defineProperty(file, 'files', { value: [new File([text], 'home.conf')] })
  fireEvent.input(file)
  await waitFor(() => expect(button('Предпросмотр').disabled).toBe(false))
  fireEvent.click(button('Предпросмотр'))
  await screen.findByText('Будут созданы подключения')
  expect(check).toHaveBeenCalledWith({ data: text })
  input(/Ссылка AmneziaVPN/, 'vpn://NEVER')
  expect(screen.queryByText('Импортировать')).toBeNull()
  fireEvent.click(button('Предпросмотр'))
  await screen.findByText(/ключ подписки Amnezia/)
  fireEvent.click(button('Предпросмотр'))
  await screen.findByText(/Нет ответа роутера/)
  expect(document.body.textContent).not.toContain('NEVER')
})

test('AWG kernel-only: обфускация и пир меняются только в файле с ревизией', async () => {
  const module = vi.fn(), save = vi.fn().mockResolvedValue({ ok: true })
  await setup({ apply: save, awg_status: module,
    awg_options: async () => ({ editable: true, path: 'awg/home.conf', rev: 'sha256:wg', sections: [{ Jc: '5', HeaderProtectionKey: '***' }, {}, { AdvancedSecurity: 'true' }] }) })
  render(<ConnEditor name="home" onBack={() => {}} />)
  await screen.findByText(/Обфускация AmneziaWG/)
  fireEvent.click(screen.getByText(/Обфускация AmneziaWG/))
  expect((screen.getByLabelText('HeaderProtectionKey') as HTMLInputElement).value).toBe('')
  input(/^H4$/, '200-299'); input(/^I5$/, '<r 24>'); input(/^S4$/, '15')
  fireEvent.input(screen.getAllByLabelText('PersistentKeepalive')[1], { target: { value: '10-20' } })
  expect(getStore().draft?.outputs?.home).not.toHaveProperty('H4')
  await apply()
  expect(save.mock.calls[0][0].files).toEqual([{ path: 'awg/home.conf', rev: 'sha256:wg', awg: [{ H4: '200-299', I5: '<r 24>', S4: '15' }, {}, { PersistentKeepalive: '10-20' }] }])
})

test('Счётчики AWG', () => {
  render(<AwgState status={{ live: true, impl: 'amneziawg', peers: 1, handshake_ago: 0, rx: 100, tx: 0 }} />)
  expect(screen.getByText('0 с назад')).toBeTruthy()
  expect(screen.getByText('100 Б')).toBeTruthy()
  expect(screen.getByText('0 Б')).toBeTruthy()
})

test('DNS не запрашивает отключённую выдачу, скрывает блок при отказе демона', async () => {
  const map = vi.fn().mockResolvedValue({ ok: false, code: 'dnsmap.disabled' })
  await setup({ dns_map: map }, '2.7.0', spec => { spec.dns!.export_map = false })
  render(<Dns />)
  expect(screen.queryByText('Связки DNS')).toBeNull()
  expect(map).not.toHaveBeenCalled()
  cleanup()
  await setup({ dns_map: map })
  render(<Dns />)
  fireEvent.click(button('Показать связки'))
  await waitFor(() => expect(screen.queryByText('Связки DNS')).toBeNull())
})

test('DNS сохраняет фильтры на пустой странице, умеет идти назад и сбрасывает курсор', async () => {
  const page = { schema: 1, running: true, entries: [], next: 'f9' }
  const map = vi.fn().mockResolvedValueOnce(page).mockResolvedValueOnce({ ...page, next: null, entries: [
    { name: 'media.example', ip: 'fdfe:dcba:9876::1', source: 'fake-ip', family: 6, ttl: null, backend: '2001:db8::1', channel: 'Видео', out: 'home' },
    { name: 'media.example', ip: '2001:db8::1', source: 'real-ip', family: 6, ttl: 7, backend: null, channel: 'Видео', out: 'home' },
  ] }).mockResolvedValueOnce(page).mockResolvedValue({ ...page, running: false, next: null })
  await setup({ dns_map: map })
  render(<Dns />)
  expect(map).not.toHaveBeenCalled()
  input(/^Домен$/, 'media.example'); input(/IPv4 или IPv6/, '2001:db8::1'); input(/^Канал$/, 'Видео')
  fireEvent.click(button('Показать связки'))
  await screen.findByText(/Проверьте следующую/)
  fireEvent.click(button('Далее'))
  await screen.findByText('7 с')
  expect(screen.getByText('fdfe:dcba:9876::1')).toBeTruthy()
  const filters = { limit: 32, name: 'media.example', ip: '2001:db8::1', channel: 'Видео' }
  expect(map).toHaveBeenNthCalledWith(2, { ...filters, cursor: 'f9' })
  expect(button('Далее').disabled).toBe(true)
  fireEvent.click(button('Назад'))
  await screen.findByText(/Проверьте следующую/)
  expect(map).toHaveBeenNthCalledWith(3, filters)
  input(/^Домен$/, '')
  fireEvent.click(button('Показать связки'))
  await screen.findByText(/не запущен/)
  expect(map).toHaveBeenLastCalledWith({ limit: 32, ip: '2001:db8::1', channel: 'Видео' })
})
