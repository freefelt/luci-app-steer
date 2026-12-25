import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/preact'
import { afterEach, expect, test, vi } from 'vitest'
import App from '../src/App'
import { bridge } from '../src/dev/mock'
import { setBridge } from '../src/rpc'
import { needsAwg } from '../src/ui/AwgNeed'

afterEach(() => { cleanup(); sessionStorage.clear() })

test('Модуль нужен видам awg, но не любому интерфейсу или туннелю', () => {
  expect(needsAwg('awg')).toBe(true)
  expect(['wg', 'interface', 'xsteer', 'tunnel', 'group', 'wg0', 'warp', undefined].some(needsAwg)).toBe(false)
})

async function openWarp(available: boolean | null, loaded = false) {
  const install = vi.fn(async () => ({ ok: true, job: 'receipt' }))
  setBridge({ ...bridge, awg_install: install,
    awg_status: async () => ({ loaded, available, board: { version: '25.12.6', target: 'x86/64' }, reason: available === false ? 'Для платы нет пакета.' : undefined }),
    plugin_job: async () => ({ ok: false, state: 'failed', message: 'Не удалось загрузить модуль.' }),
  })
  sessionStorage.setItem('steer-ui:section', 'warp'); render(<App />)
  await screen.findByRole('heading', { name: 'WARP' })
  return { install }
}

test('Установка AmneziaWG на вкладке WARP — только по нажатию; отказ задания виден', async () => {
  const { install } = await openWarp(true)
  const btn = await screen.findByRole('button', { name: 'Установить AmneziaWG' }) as HTMLButtonElement
  await waitFor(() => expect(btn.disabled).toBe(false))
  expect(install).not.toHaveBeenCalled()
  fireEvent.click(btn)
  // Ошибка видна дважды: на странице и в окне задания (ui/tasks.tsx).
  expect((await screen.findAllByText(/Не удалось загрузить модуль/)).length).toBeGreaterThanOrEqual(2)
  expect(install).toHaveBeenCalledTimes(1)
})
test('Без ассета нет установки; указаны причина и проект', async () => {
  const { install } = await openWarp(false)
  await screen.findByText('Для платы нет пакета.')
  expect(screen.queryByText('Установить AmneziaWG')).toBeNull()
  expect(screen.getByRole('link', { name: 'Slava-Shchipunov/awg-openwrt' }).getAttribute('href')).toBe('https://github.com/Slava-Shchipunov/awg-openwrt'); expect(install).not.toHaveBeenCalled()
})
test('При загруженном модуле предупреждения нет', async () => {
  const { install } = await openWarp(null, true)
  await new Promise((r) => setTimeout(r, 50))
  expect(screen.queryByText(/Модуль AmneziaWG не загружен/)).toBeNull(); expect(install).not.toHaveBeenCalled()
})

test('Туннели suwarp в группе не повторяются в «Подключениях»: их показывает группа', async () => {
  setBridge(bridge); sessionStorage.setItem('steer-ui:section', 'rules'); sessionStorage.setItem('steer-ui:more', '{"conns":true}'); render(<App />)
  const block = (await screen.findByRole('heading', { name: /^Подключения/ })).closest('section') as HTMLElement
  await waitFor(() => expect(block.textContent).toContain('WARP'))
  // Туннели видны только составом группы «suwarp1 → suwarp2», отдельных карточек нет.
  expect(block.textContent!.match(/suwarp1/g)).toHaveLength(1)
  expect(within(block).getByRole('heading', { name: /^Подключения/ }).textContent).toContain('4')
})
