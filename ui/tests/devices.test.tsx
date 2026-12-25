import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/preact'
import { afterEach, expect, test, vi } from 'vitest'
import App from '../src/App'
import { bridge } from '../src/dev/mock'
import { setBridge } from '../src/rpc'
import { getStore } from '../src/store'
import { addrOk } from '../src/sections/Devices'
import { portsOf } from '../src/sections/RuleEditor'
import { specError } from '../src/sections/Settings'

afterEach(() => { cleanup(); sessionStorage.clear() })
async function open(section: string) {
  setBridge({ ...bridge, apply: vi.fn(async () => ({ ok: true })) })
  sessionStorage.setItem('steer-ui:section', section); render(<App />)
  await waitFor(() => expect(getStore().draft).toBeTruthy())
}

test('Адреса клиентов: подсети, диапазоны, IPv6; без ведущих нулей', () => {
  for (const a of ['192.168.1.5', '192.168.1.0/24', '10.0.0.1-10.0.0.9', 'fd00::/64', '2001:db8::1']) expect(addrOk(a)).toBe(true)
  for (const a of ['010.1.1.1', '300.1.1.1', '10.0.0.0/33', '1.2.3.4/', '10.0.0.1-fd00::1', 'host.lan']) expect(addrOk(a)).toBe(false)
})

test('Порты списка: диапазоны, пересечения, предел', () => {
  expect(portsOf('443, 50000-65535')).toEqual({ list: ['443', '50000-65535'], error: '' })
  expect(portsOf('0').error).not.toBe(''); expect(portsOf('70000').error).not.toBe(''); expect(portsOf('10-5').error).not.toBe('')
  expect(portsOf('100-200 150').error).toMatch(/пересекаются/)
  expect(portsOf(Array.from({ length: 17 }, (_, i) => `${i * 10 + 1}-${i * 10 + 5}`).join(' ')).error).toMatch(/16/)
})

test('Настройки целиком: только объект версии 2 с правильными разделами', () => {
  expect(specError('{').error).toMatch(/JSON/)
  expect(specError('[]').error).not.toBe('')
  expect(specError('{"version":1}').error).toMatch(/version/)
  expect(specError('{"version":2,"rules":{}}').error).toMatch(/rules/)
  expect(specError('{"version":2,"rules":[],"outputs":{}}').error).toBe('')
})

test('Группа по адресам: MAC и addr не смешиваются', async () => {
  await open('devices')
  await screen.findByRole('heading', { name: 'Клиенты' })
  fireEvent.click(screen.getByRole('button', { name: 'Добавить клиента' }))
  const dlg = await screen.findByRole('dialog')
  fireEvent.input(within(dlg).getByPlaceholderText('Например, deti'), { target: { value: 'Дети' } })
  fireEvent.click(within(dlg).getByText('По адресам'))
  fireEvent.input(await within(dlg).findByPlaceholderText('192.168.1.64/26'), { target: { value: '192.168.1.64/26\n010.1.1.1' } })
  expect((await within(dlg).findByText(/Не адрес/)).textContent).toMatch(/010\.1\.1\.1/)
  fireEvent.input(within(dlg).getByPlaceholderText('192.168.1.64/26'), { target: { value: '192.168.1.64/26' } })
  await waitFor(() => expect(within(dlg).queryByText(/Не адрес/)).toBeNull())
  fireEvent.click(within(dlg).getByText('Готово'))
  expect(getStore().draft!.clients!.deti).toEqual({ addr: ['192.168.1.64/26'] })
})

test('Списки с разным сужением в одном правиле ядро не примет — панель ловит до применения', async () => {
  const { mixedRule } = await import('../src/model')
  expect(mixedRule({ lists: { a: { domains_file: ['x'] }, b: { domains_file: ['y'] } }, rules: [{ name: 'ok', to: ['a', 'b'] }] })).toBe('')
  expect(mixedRule({ lists: { a: { domains_file: ['x'] }, p: { all: true, proto: 'udp', ports: ['3478'] } }, rules: [{ name: 'Звонки', to: ['a', 'p'] }] })).toBe('Звонки')
  expect(mixedRule({ lists: { a: { domains_file: ['x'], ports: ['443'] }, b: { srs: ['y'], ports: ['443'] } }, rules: [{ name: 'ok', to: ['a', 'b'] }] })).toBe('')
})

test('История настроек: прежняя версия уходит в черновик, а не на роутер', async () => {
  const apply = vi.fn(async () => ({ ok: true }))
  const old = { version: 2, outputs: {}, rules: [{ name: 'Старое правило', to: [], out: 'direct' }] }
  setBridge({ ...bridge, apply,
    spec_history: vi.fn(async () => ({ ok: true, items: [{ id: '1700000000-0', at: 1700000000, outputs: 0, rules: 1 }] })),
    spec_history_get: vi.fn(async () => ({ ok: true, id: '1700000000-0', spec: old })) })
  sessionStorage.setItem('steer-ui:section', 'settings'); render(<App />)
  await waitFor(() => expect(getStore().draft).toBeTruthy())
  fireEvent.click(await screen.findByRole('button', { name: 'Загрузить в черновик' }))
  const dlg = await screen.findByRole('dialog', { name: 'Загрузить прежние настройки?' })
  fireEvent.click(within(dlg).getByRole('button', { name: 'Загрузить в черновик' }))
  await waitFor(() => expect(getStore().draft?.rules?.[0]?.name).toBe('Старое правило'))
  expect(apply).not.toHaveBeenCalled()
})
