import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/preact'
import { afterEach, expect, test, vi } from 'vitest'
import { bridge } from '../src/dev/mock'
import { setBridge } from '../src/rpc'
import App from '../src/App'

afterEach(() => { cleanup(); sessionStorage.clear() })
function open(overrides: typeof bridge = {}) {
  setBridge({ ...bridge, ...overrides }); sessionStorage.setItem('steer-ui:section', 'zapret2'); render(<App />)
}
const absent = async () => ({ ok: true, installed: false, zapret1: false, busy: false, format: 'none', groups: { main: [], youtube: [] }, catalog: 31, progress: null, results: {},
  auto: { time: '', mode: 'v_flowseal', youtube: false, nochange: false, log: [], last_main: null, last_youtube: null }, domains: [], custom: '' })

test('Вкладка Zapret2 стоит сразу под DNS', async () => {
  open()
  await screen.findByText('Тест стратегий')
  const names = within(screen.getAllByRole('navigation')[0]).getAllByRole('button').map((b) => b.textContent)
  expect(names[names.indexOf('Zapret2') - 1]).toBe('DNS')
})

test('Без zapret2 вкладка предлагает установку отдельной кнопкой', async () => {
  const install = vi.fn(async () => ({ ok: true })); open({ zapret2_status: absent, zapret2_install: install })
  await screen.findByText('Zapret2 не установлен')
  expect(screen.queryByText('Тест стратегий')).toBeNull()
  const btn = screen.getByRole('button', { name: 'Установить zapret2' }); await waitFor(() => expect(btn.hasAttribute('disabled')).toBe(false))
  fireEvent.click(btn); await waitFor(() => expect(install).toHaveBeenCalledTimes(1))
})

test('При первом zapret установка закрыта и объяснено почему', async () => {
  open({ zapret2_status: async () => ({ ...(await absent()), zapret1: true }) })
  await screen.findByText(/zapret первой версии/)
  await waitFor(() => expect(screen.getByRole('button', { name: 'Установить zapret2' }).hasAttribute('disabled')).toBe(true))
})

test('Сборка с NFQWS2_OPT не подходит для подбора', async () => {
  open({ zapret2_status: async () => ({ ...(await absent()), installed: true, format: 'legacy' }) })
  await screen.findByText('Эта сборка zapret2 не подходит')
  expect(screen.queryByRole('button', { name: 'Запустить тест' })).toBeNull()
})

const block = (title: string) => screen.getByRole('heading', { name: title }).closest('section') as HTMLElement
/** Выбрать пункт в списке SteerKA (кнопка + listbox). */
async function choose(scope: HTMLElement, current: string, option: string) {
  const btn = await waitFor(() => { const b = within(scope).getAllByRole('button').find((x) => x.getAttribute('aria-haspopup') === 'listbox' && x.textContent === current); expect(b).toBeTruthy(); return b! })
  await waitFor(() => expect(btn.hasAttribute('disabled')).toBe(false))
  fireEvent.click(btn)
  fireEvent.click(within(await screen.findByRole('listbox')).getByRole('option', { name: option }))
}

test('Тест изолирован, и вкладка говорит об этом одной фразой', async () => {
  open()
  await screen.findByText('Тест стратегий')
  expect(within(block('Тест стратегий')).getByText('Тест не трогает устройства сети: проверка идёт своим трафиком роутера')).toBeTruthy()
  expect(screen.queryByText(/перезапускается на каждой стратегии/)).toBeNull()
})

test('Режимы ZM: по умолчанию v + Flowseal, свои стратегии на ваших сайтах уходят с текстом и доменами', async () => {
  const run = vi.fn(async () => ({ ok: true })); open({ zapret2_test: run })
  await screen.findByText('Тест стратегий')
  const t = block('Тест стратегий')
  await choose(t, 'Основные + Flowseal', 'Свои стратегии на ваших сайтах')
  const boxes = within(t).getAllByRole('textbox')
  fireEvent.input(boxes[0], { target: { value: '#a\n--lua-desync=fake' } })
  fireEvent.input(boxes[1], { target: { value: 'one.ru, two.ru\nthree.ru' } })
  const start = within(t).getByRole('button', { name: 'Запустить тест' }); await waitFor(() => expect(start.hasAttribute('disabled')).toBe(false))
  fireEvent.click(start)
  await waitFor(() => expect(run).toHaveBeenCalledWith({ mode: 'custom_dom', custom: '#a\n--lua-desync=fake', domains: ['one.ru', 'two.ru', 'three.ru'] }))
})

test('YouTube: маскировка и вариант gVideo уходят дополнениями; непереносимый вариант закрыт с причиной', async () => {
  const run = vi.fn(async () => ({ ok: true })); open({ zapret2_test: run })
  await screen.findByText('Тест стратегий')
  const t = block('Тест стратегий')
  await choose(t, 'Основные + Flowseal', 'YouTube')
  fireEvent.click(within(t).getByRole('switch', { name: 'Маскировка подменных пакетов' }))
  fireEvent.click(within(t).getAllByRole('button').find((x) => x.textContent === 'Без gVideo')!)
  const list = await screen.findByRole('listbox')
  expect(within(list).getByRole('option', { name: 'gVideo3 — не переносится в zapret2 (--wssize)' }).getAttribute('aria-disabled')).toBe('true')
  fireEvent.click(within(list).getByRole('option', { name: 'gVideo4' }))
  const start = within(t).getByRole('button', { name: 'Запустить тест' }); await waitFor(() => expect(start.hasAttribute('disabled')).toBe(false))
  fireEvent.click(start)
  await waitFor(() => expect(run).toHaveBeenCalledWith({ mode: 'youtube', extra: 'ipid,gv4' }))
})

test('Только gVideo: основа и маскировка', async () => {
  const run = vi.fn(async () => ({ ok: true })); open({ zapret2_test: run })
  await screen.findByText('Тест стратегий')
  const t = block('Тест стратегий')
  await choose(t, 'Основные + Flowseal', 'Только gVideo')
  expect(within(t).queryByRole('switch', { name: 'Маскировка подменных пакетов' })).toBeNull()
  await choose(t, 'Без основы', 'Yv02')
  fireEvent.click(within(t).getByRole('switch', { name: 'Маскировка подменных пакетов' }))
  fireEvent.click(within(t).getByRole('button', { name: 'Запустить тест' }))
  await waitFor(() => expect(run).toHaveBeenCalledWith({ mode: 'gvonly', extra: 'Yv02,ipid' }))
})

test('Результаты как в ZM: контроль первым, лучшая сверху с номером, по сайтам — что не открылось и почему', async () => {
  const apply = vi.fn(async () => ({ ok: true })); open({ zapret2_apply: apply })
  const list = await screen.findByRole('list', { name: 'Стратегии по числу открывшихся сайтов' })
  await waitFor(() => expect(within(list).getAllByRole('listitem').length).toBeGreaterThan(10))
  const r = block('Результаты')
  expect(within(r).getByText(/^Проверено .* · 19 стратегий · 24 адр\.$/)).toBeTruthy()
  const rows = within(list).getAllByRole('listitem')
  expect(rows[0].textContent).toContain('Без обхода'); expect(rows[0].textContent).toContain('6 / 24')
  expect(rows[1].textContent).toMatch(/^1general \(ALT2\)лучшая/); expect(rows[1].textContent).toContain('23 / 24'); expect(rows[1].textContent).toContain('Flowseal')
  // Равные 22: «v5 → 22/24» > «v3 → 22/24» — как sort -nr у ZM.
  expect(rows[2].textContent).toMatch(/^2v5/); expect(rows[3].textContent).toMatch(/^3v3/)
  const cur = rows.find((x) => x.textContent!.includes('V_circular'))!; expect(cur.textContent).toContain('сейчас')
  const skipped = rows.find((x) => x.textContent!.includes('MAIN_TLS_v1'))!
  expect(skipped.textContent).toContain('нет блоба'); expect(within(skipped).queryByRole('button', { name: 'Применить' })).toBeNull()
  fireEvent.click(within(rows[1]).getByRole('button', { name: /general \(ALT2\)/ }))
  expect(rows[1].textContent).toContain('Не открылись · 1'); expect(rows[1].textContent).toContain('Открылись · 23')
  expect(within(rows[1]).getByTitle('Соединение оборвалось или зависло — похоже на блокировку')).toBeTruthy()
  const btn = within(rows[1]).getByRole('button', { name: 'Применить' }); await waitFor(() => expect(btn.hasAttribute('disabled')).toBe(false))
  fireEvent.click(btn); await waitFor(() => expect(apply).toHaveBeenCalledWith({ key: 'v_flowseal', name: 'general (ALT2)' }))
  await screen.findByText('Стратегия general (ALT2) применена')
})

test('Результат YouTube с дополнениями — отдельный, в строках видно, что входит в стратегию', async () => {
  open()
  await screen.findByRole('list', { name: 'Стратегии по числу открывшихся сайтов' })
  await choose(block('Результаты'), 'Основные + Flowseal', 'YouTube · ip_id · gVideo2')
  await waitFor(() => expect(screen.getAllByText('в стратегии: #gVideo2 · ip_id=zero · #Yv02').length).toBe(1))
  expect(within(block('Результаты')).getByText(/· 12 адр\. · ip_id=zero · gVideo2$/)).toBeTruthy()
})

test('Ход теста — строками ZM', async () => {
  open({ zapret2_status: async () => ({ ...(await bridge.zapret2_status!()) as object, progress: { running: true, kind: 'test', state: 'running', key: 'v', phase: 'strategy', n: 2, total: 13, name: 'v1', started: 1,
    log: ['==> Собираем список сайтов', '==> Стратегий: 13, адресов: 54', '==> Контрольный тест: без обхода', '   результат: 9 из 54', '==> [1/13] V_circular', '   результат: 30 из 54', '==> [2/13] v1'] } }) })
  expect(await screen.findByText('Стратегия 2 из 13:', { exact: false })).toBeTruthy()
  expect(screen.getByRole('button', { name: 'Остановить' })).toBeTruthy()
  expect(screen.getByText((_, el) => el?.tagName === 'PRE' && el.textContent!.includes('==> [1/13] V_circular\n   результат: 30 из 54'))).toBeTruthy()
})

test('Автоподбор: режимы ZM, расписание сохраняется целиком, журнал на русском', async () => {
  const save = vi.fn(async () => ({ ok: true })); open({ zapret2_auto: save })
  expect((await screen.findAllByText('применена V_circular: 22 из 24, было 17')).length).toBe(2)
  expect(screen.getByText(/в пределах погрешности, оставлена v10/)).toBeTruthy()
  const a = block('Автоподбор по расписанию')
  const nochange = within(a).getByRole('switch', { name: 'Не менять стратегию' }); await waitFor(() => expect(nochange.hasAttribute('disabled')).toBe(false))
  fireEvent.click(nochange); fireEvent.click(within(a).getByRole('button', { name: 'Сохранить' }))
  await waitFor(() => expect(save).toHaveBeenCalledWith({ time: '04:00', mode: 'v_flowseal', youtube: true, nochange: true }))
  await screen.findByText('Автоподбор каждый день в 04:00')
  await choose(a, 'Основные + Flowseal', 'Только YouTube')
  expect(within(a).getByRole('switch', { name: 'Подбирать и стратегию для YouTube' }).hasAttribute('disabled')).toBe(true)
  fireEvent.click(within(a).getByRole('button', { name: 'Сохранить' }))
  await waitFor(() => expect(save).toHaveBeenCalledWith({ time: '04:00', mode: 'youtube', youtube: false, nochange: true }))
  const now = within(a).getByRole('button', { name: 'Подобрать сейчас' }); await waitFor(() => expect(now.hasAttribute('disabled')).toBe(false))
  fireEvent.click(now); await waitFor(() => expect(save).toHaveBeenCalledWith({ run: true }))
})

test('Без права записи кнопки закрыты', async () => {
  open({ write_access: async () => ({ access: false }) })
  await screen.findByText('Тест стратегий')
  expect(screen.getByRole('button', { name: 'Запустить тест' }).hasAttribute('disabled')).toBe(true)
  expect(screen.queryByRole('button', { name: 'Применить' })).toBeNull()
})

test('Игры: вариант Gv из ZM, fake-файл и Xtreme уходят на роутер', async () => {
  const run = vi.fn(async () => ({ ok: true })); open({ zapret2_game: run })
  await screen.findByText('Тест стратегий')
  const g = block('Игры')
  await choose(g, 'Выключены', 'Gv3 — подмены ×10 до 3-го пакета')
  fireEvent.click(await within(g).findByRole('switch', { name: 'Xtreme' }))
  const save = within(g).getByRole('button', { name: 'Применить' }); await waitFor(() => expect(save.hasAttribute('disabled')).toBe(false))
  fireEvent.click(save)
  await waitFor(() => expect(run).toHaveBeenCalledWith({ variant: '3', fake: 'stun.bin', xtreme: true }))
  expect(within(g).getByText(/games_udp/)).toBeTruthy()
})

test('Служба: остановка и запуск, при сбое — строки журнала', async () => {
  const svc = vi.fn(async (a?: Record<string, unknown>) => a?.action === 'start'
    ? { ok: false, code: 'service', message: 'zapret2 не запустился.', detail: 'nfqws2: bad arg\nzapret2: failed' } : { ok: true, running: false })
  open({ zapret2_service: svc, zapret2_status: async () => ({ ...(await bridge.zapret2_status!()) as object, service: false }) })
  const b = await screen.findByRole('button', { name: 'Запустить службу' })
  await waitFor(() => expect(b.hasAttribute('disabled')).toBe(false))
  fireEvent.click(b)
  await screen.findByText('zapret2 не запустился.')
  expect(svc).toHaveBeenCalledWith({ action: 'start' })
  expect(screen.getByText(/nfqws2: bad arg/)).toBeTruthy()
})

test('Новая версия zapret2 ставится тем же установщиком', async () => {
  const install = vi.fn(async () => ({ ok: true })); open({ zapret2_install: install })
  const b = await screen.findByRole('button', { name: 'Обновить до v1.1.0-r1' })
  await waitFor(() => expect(b.hasAttribute('disabled')).toBe(false))
  fireEvent.click(b)
  await waitFor(() => expect(install).toHaveBeenCalledWith({ update: true }))
})

test('Исключения: правка списка и список Zapret Manager', async () => {
  const set = vi.fn(async (a?: Record<string, unknown>) => ({ ok: true, count: a?.fetch ? 5 : 3, restarted: true }))
  open({ zapret2_exclude_set: set })
  await screen.findByText('Исключения')
  const ex = block('Исключения')
  fireEvent.click(within(ex).getByText(/^Список/))
  fireEvent(within(ex).getByText(/^Список/).closest('details')!, new Event('toggle'))
  const ta = await within(ex).findByRole('textbox') as HTMLTextAreaElement
  await waitFor(() => expect(ta.value).toContain('gosuslugi.ru'))
  fireEvent.input(ta, { target: { value: ta.value + 'vtb.ru\n' } })
  fireEvent.click(within(ex).getByRole('button', { name: 'Сохранить' }))
  await waitFor(() => expect(set).toHaveBeenCalledWith({ text: expect.stringContaining('vtb.ru') }))
  await within(ex).findByText(/Сохранено: 3 доменов, zapret2 перезапущен/)
  fireEvent.click(within(ex).getByRole('button', { name: 'Взять список Zapret Manager' }))
  const dlg = await screen.findByRole('dialog', { name: 'Заменить список исключений?' })
  fireEvent.click(within(dlg).getByRole('button', { name: 'Заменить' }))
  await waitFor(() => expect(set).toHaveBeenCalledWith({ fetch: true }))
})

test('Стандартный конфиг ZM — только после подтверждения', async () => {
  const conf = vi.fn(async () => ({ ok: true, restarted: true }))
  open({ zapret2_conf: conf })
  await screen.findByText('Конфиг zapret2')
  const c = block('Конфиг zapret2'), b = within(c).getByRole('button', { name: 'Стандартный конфиг' })
  await waitFor(() => expect(b.hasAttribute('disabled')).toBe(false))
  fireEvent.click(b)
  const dlg1 = await screen.findByRole('dialog', { name: 'Заменить конфиг zapret2?' })
  fireEvent.click(within(dlg1).getByRole('button', { name: 'Отмена' }))
  expect(conf).not.toHaveBeenCalled()
  fireEvent.click(b)
  const dlg2 = await screen.findByRole('dialog', { name: 'Заменить конфиг zapret2?' })
  fireEvent.click(within(dlg2).getByRole('button', { name: 'Заменить' }))
  await waitFor(() => expect(conf).toHaveBeenCalledWith({ action: 'default' }))
  await within(c).findByText(/Стандартный конфиг записан\. zapret2 перезапущен\./)
})
