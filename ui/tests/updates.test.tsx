import { fireEvent, render, screen, waitFor } from '@testing-library/preact'
import { expect, test, vi } from 'vitest'
import { rpc } from '../src/rpc'
import * as store from '../src/store'
import { Updates } from '../src/ui/Updates'

test('Карточка обновлений: видны только доступные, кнопка запускает задание и показывает итог', async () => {
  vi.spyOn(store, 'canWrite').mockReturnValue(true)
  vi.spyOn(store, 'load').mockResolvedValue(undefined as never)
  const status = vi.spyOn(rpc, 'updateStatus').mockResolvedValue({ core: { installed: true, version: '2.4.1', latest: '2.4.2', available: true }, ui: { version: '0.1.0-r27', latest: '0.1.0-r27', available: false }, job: null })
  const run = vi.spyOn(rpc, 'updateRun').mockResolvedValue({ job: 'j1' })
  vi.spyOn(rpc, 'pluginJob').mockResolvedValueOnce({ state: 'running', message: 'Обновляю плагины ядра…' }).mockResolvedValue({ state: 'done' })
  render(<Updates />)
  await screen.findByText('steer 2.4.2'); await screen.findByText('сейчас 2.4.1')
  expect(screen.queryByText(/SteerKA/)).toBeNull()
  status.mockResolvedValue({ core: { installed: true, version: '2.4.2', latest: '2.4.2', available: false }, ui: { available: false }, job: null })
  fireEvent.click(screen.getByRole('button', { name: 'Обновить' }))
  await waitFor(() => expect(run).toHaveBeenCalledWith('core'))
  await screen.findByText('steer обновлён', {}, { timeout: 4000 })
})

test('Ничего не доступно — блока нет', async () => {
  vi.spyOn(rpc, 'updateStatus').mockResolvedValue({ core: { available: false }, ui: { available: false }, job: null })
  const { container } = render(<Updates />)
  await waitFor(() => expect(rpc.updateStatus).toHaveBeenCalled())
  expect(container.querySelector('.sr-updates')).toBeNull()
})

test('Тройной клик по значку: проверка обновлений мимо кэша', async () => {
  const status = vi.spyOn(rpc, 'updateStatus').mockResolvedValue({ core: { available: false }, ui: { available: false }, job: null })
  render(<Updates />)
  await waitFor(() => expect(status).toHaveBeenCalledWith(false))
  window.dispatchEvent(new Event('steer:check-updates'))
  await waitFor(() => expect(status).toHaveBeenCalledWith(true))
})
