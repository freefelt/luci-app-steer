import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/preact'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { generateDnsI1, generateQuicI1, generateSipI1, generateStunI1, I1_QUIC, I1_SIP_CALL, I2_SIP_CALL } from '../src/quicI1'
import {
  buildSteerAwgConf, buildWarpConfig, normalizeMtu, randomAwg30Ranges, randomWarpEndpoint,
  validateAwgOptions, type WarpGenOptions,
} from '../src/warpGen'
import { setBridge } from '../src/rpc'
import { bridge } from '../src/dev/mock'
import { discard, getStore, load } from '../src/store'
import Warp from '../src/sections/Warp'

afterEach(() => { cleanup(); discard(); sessionStorage.clear() })

const base: WarpGenOptions = {
  format: 'awg',
  privateKey: 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=',
  publicKey: 'bmXOC+F1FxEMF9dyiK2H5/1SUtzH0JuVo51h2wPfgyo=',
  v4: '172.16.0.2',
  v6: '2606:4700:110:8a00::2',
  endpoint: '188.114.97.1:4500',
  allowedIPs: '',
  dns: '1.1.1.1, 1.0.0.1',
  ipv6: true,
  mtu: 1280,
  keepalive: 25,
  protocols: ['awg10', 'awg20'],
  jc: 16, jmin: 40, jmax: 70, s1: 0, s2: 0, h1: 1, h2: 2, h3: 3, h4: 4,
  i1: I1_QUIC,
  ranges: {},
  randomTrailers: true,
  disableCookies: true,
}

describe('quicI1', () => {
  it('генерирует валидный QUIC Initial пакет под SNI-домен', async () => {
    const a = await generateQuicI1('www.apple.com')
    const b = await generateQuicI1('www.google.com')
    expect(a).toMatch(/^<b 0x[0-9a-f]+>$/)
    expect(b).toMatch(/^<b 0x[0-9a-f]+>$/)
    expect(a).not.toBe(b)
    await expect(generateQuicI1('bad domain')).rejects.toThrow()
  })

  it('генерирует DNS, STUN и SIP маски в формате CPS', () => {
    expect(generateDnsI1('www.apple.com')).toMatch(/^<r 2><b 0x[0-9a-f]+><r \d+>$/)
    expect(generateStunI1()).toMatch(/^<b 0x0001[0-9a-f]+><r 12><b 0x8022[0-9a-f]+>$/)
    expect(generateSipI1('cdn.jsdelivr.net')).toMatch(/^<b 0x[0-9a-f]+>$/)
  })
})

describe('warpGen', () => {
  it('проверяет MTU и Jmin/Jmax', () => {
    expect(normalizeMtu(1280, true)).toBe(1280)
    expect(() => normalizeMtu(1200, true)).toThrow()
    expect(normalizeMtu(1200, false)).toBe(1200)
    expect(validateAwgOptions({ ...base, jmin: 80, jmax: 40 })).toMatch(/Jmin/)
  })

  it('собирает WireGuard, AWG 1.0–3.1, Clash YAML, WireSock и чистый Steer-конфиг', () => {
    const wg = buildWarpConfig({ ...base, protocols: [] })
    expect(wg.filename).toBe('warp-wireguard.conf')
    expect(wg.text).not.toContain('Jc =')
    expect(wg.text).toContain('DNS = 1.1.1.1, 1.0.0.1')

    const full = buildWarpConfig({ ...base, protocols: ['awg10', 'awg20', 'awg30', 'awg31'] })
    expect(full.label).toBe('AWG 1.0 + 2.0 + 3.0 + 3.1')
    expect(full.text).toContain('ContentPaddingAddition = 27-97')
    expect(full.text).toContain('RandomTrailers = on')
    expect(full.text).toContain('DisableCookies = on')

    const clash = buildWarpConfig({ ...base, format: 'clash', protocols: ['awg10', 'awg30', 'awg31'] })
    expect(clash.filename).toBe('warp-clash.yaml')
    expect(clash.text).toContain('version: 3')
    expect(clash.text).toContain('content-padding-addition: 27-97')
    expect(clash.text).toContain('random-trailers: true')

    const ws = buildWarpConfig({ ...base, format: 'wiresock', sniDomain: 'www.apple.com' })
    expect(ws.text).toContain('Id = www.apple.com')
    expect(ws.text).toContain('Ip = quic')
    expect(ws.text).toContain('Ib = curl')

    const steer = buildSteerAwgConf(base)
    expect(steer).not.toContain('DNS =')
    expect(steer).toContain('Jc = 16')

    const sipCall = buildWarpConfig({
      ...base,
      protocols: ['awg10', 'awg20', 'awg31'],
      s3: 0, s4: 0, i1: I1_SIP_CALL, i2: I2_SIP_CALL,
    })
    expect(sipCall.text).toContain('S3 = 0')
    expect(sipCall.text).toContain('S4 = 0')
    expect(sipCall.text).toContain(`I1 = ${I1_SIP_CALL}`)
    expect(sipCall.text).toContain(`I2 = ${I2_SIP_CALL}`)
    expect(sipCall.text).toContain('RandomTrailers = on')
    expect(sipCall.text).toContain('DisableCookies = on')
  })

  it('рандомизирует диапазоны AWG 3.0 и точки входа Cloudflare', () => {
    const r = randomAwg30Ranges()
    for (const v of Object.values(r)) expect(v).toMatch(/^\d+-\d+$/)
    expect(randomWarpEndpoint()).toMatch(/^\d+\.\d+\.\d+\.\d+:(2408|500|1701|4500|987)$/)
  })
})

describe('Warp section UI', () => {
  it('сохраняет параметры подбора и добавляет сгенерированный профиль в черновик Steer', async () => {
    const warpZm = vi.fn(async (a?: Record<string, unknown>) => {
      if (a?.cmd === 'genkey') return {
        ok: true, priv: 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=', pub: 'B',
        peer: 'bmXOC+F1FxEMF9dyiK2H5/1SUtzH0JuVo51h2wPfgyo=', v4: '172.16.0.2', v6: 'fd01::2', source: 'api.cloudflareclient.com',
      }
      return { ok: true }
    })
    setBridge({ ...bridge, warp_zm: warpZm })
    await load()
    render(<Warp />)
    fireEvent.click(await screen.findByRole('button', { name: 'Добавить WARP' }))
    fireEvent.click(screen.getByRole('button', { name: 'Генератор конфигов' }))
    await screen.findByText('Генератор конфигов WARP')
    fireEvent.click(screen.getByRole('button', { name: 'Сгенерировать ключи на роутере' }))
    await waitFor(() => expect(warpZm).toHaveBeenCalledWith({ cmd: 'genkey' }))
    await screen.findByText(/Ключи готовы/)
    fireEvent.click(screen.getByRole('button', { name: 'AWG 3.1' }))
    fireEvent.click(screen.getByRole('button', { name: 'Добавить «warp-gen» в Steer' }))
    expect(getStore().draft?.outputs?.['warp-gen']).toEqual({ kind: 'awg', conf: 'awg/warp-gen.conf' })
    expect((getStore().draft?.outputs?.['WARP'] as { members?: string[] } | undefined)?.members).toContain('warp-gen')
    expect(getStore().files['awg/warp-gen.conf']).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Туннели' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Сохранить параметры' }))
    await waitFor(() => expect(warpZm).toHaveBeenCalledWith(expect.objectContaining({ cmd: 'config' })))
  })

  it('поддерживает SIP INVITE (I1+I2), параметры suwarp, джиттер, закрепление на WARP 2 и сброс автопочинки', async () => {
    const warpZm = vi.fn(async (a?: Record<string, unknown>) => {
      if (a?.cmd === 'genkey') return {
        ok: true, priv: 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=', pub: 'B',
        peer: 'bmXOC+F1FxEMF9dyiK2H5/1SUtzH0JuVo51h2wPfgyo=', v4: '172.16.0.2', v6: 'fd01::2', source: 'api.cloudflareclient.com',
      }
      if (a?.cmd === 'fix') return { ok: true, job: '00000000-0000-4000-8000-00000000fix1' }
      return { ok: true }
    })
    const statusWithDead = async () => ({
      ...((await bridge.warp_zm_status()) as Record<string, unknown>),
      autofix: {
        minutes: 15, max: 4, last_check: Math.floor(Date.now() / 1000) - 60, nonet: true,
        dead: [{ n: 1, device: 'suwarp1', since: Math.floor(Date.now() / 1000) - 900, tries: 2, last: Math.floor(Date.now() / 1000) - 100, why: 'ru:DME' }],
        log: [],
      },
    })
    setBridge({ ...bridge, warp_zm: warpZm, warp_zm_status: statusWithDead })
    await load()
    render(<Warp />)
    fireEvent.click(await screen.findByRole('button', { name: 'Добавить WARP' }))
    await screen.findByText('Туннели WARP')
    expect(screen.queryByText(/как в Zapret Manager/i)).toBeNull()
    await screen.findByText(/RU-узел DME · попытка 2\/4/)
    await screen.findByText(/42 мс ±3 мс/)
    await screen.findByText(/Нет интернета у роутера/)

    fireEvent.click(screen.getByRole('button', { name: 'Генератор конфигов' }))
    fireEvent.click(screen.getByRole('button', { name: 'SIP INVITE (I1+I2)' }))
    fireEvent.click(screen.getByRole('button', { name: 'AWG 3.1' }))
    fireEvent.click(screen.getByRole('button', { name: 'Сгенерировать ключи на роутере' }))
    await waitFor(() => expect(warpZm).toHaveBeenCalledWith({ cmd: 'genkey' }))
    await screen.findByText(/Ключи готовы/)
    fireEvent.click(screen.getByRole('button', { name: 'Добавить «warp-gen» в Steer' }))
    const f = getStore().files['awg/warp-gen.conf']
    const conf = f && 'text' in f ? f.text : ''
    expect(conf).toContain('I2 = ')
    expect(conf).toContain('S3 = 0')
    expect(conf).toContain('RandomTrailers = on')
    expect(conf).toContain('DisableCookies = on')

    fireEvent.click(screen.getByRole('button', { name: 'Туннели' }))
    fireEvent.click((await screen.findAllByRole('button', { name: 'W2' }))[0])
    await waitFor(() => expect(warpZm).toHaveBeenCalledWith({ cmd: 'pin', cfg: { n: 2, endpoint: '188.114.97.1:4500', colo: 'AMS' } }))

    fireEvent.click(screen.getByRole('switch', { name: 'Перебор портов на IP' }))
    fireEvent.input(screen.getByPlaceholderText('1.1.1.1'), { target: { value: '8.8.8.8' } })
    fireEvent.click(screen.getByRole('switch', { name: 'AWG 3.0' }))
    fireEvent.click(screen.getByRole('button', { name: 'Сохранить параметры' }))
    await waitFor(() => expect(warpZm).toHaveBeenCalledWith(expect.objectContaining({
      cmd: 'config',
      cfg: expect.objectContaining({ sweep_ports: true, ping_target: '8.8.8.8', awg30: true }),
    })))

    fireEvent.click(screen.getByRole('button', { name: 'Сбросить счётчик' }))
    await waitFor(() => expect(warpZm).toHaveBeenCalledWith({ cmd: 'autofix_reset' }))

    fireEvent.click(screen.getAllByRole('button', { name: 'Подобрать точку' })[0])
    await waitFor(() => expect(warpZm).toHaveBeenCalledWith({ cmd: 'fix', cfg: { n: 1, keys: false } }))
  })

  it('не мигает на завершённом задании и объединяет поднятые туннели в группу WARP', async () => {
    const finishedJob = '00000000-0000-4000-8000-00000000done'
    const pluginJob = vi.fn(async () => ({ ok: true, state: 'done', log_tail: 'Готово' }))
    const warpZmStatus = vi.fn(async () => ({
      ...((await bridge.warp_zm_status()) as Record<string, unknown>),
      job: finishedJob,
    }))
    setBridge({ ...bridge, warp_zm_status: warpZmStatus, plugin_job: pluginJob })
    await load()
    render(<Warp />)
    await waitFor(() => expect(pluginJob).toHaveBeenCalledTimes(1))
    await waitFor(() => expect(screen.queryByText(/Идёт подбор…/)).toBeNull())
    await waitFor(() => expect(warpZmStatus.mock.calls.length).toBeGreaterThanOrEqual(2))
    expect(pluginJob).toHaveBeenCalledTimes(1)
    expect(screen.queryByText(/Идёт подбор…/)).toBeNull()
    expect(getStore().draft?.outputs?.['WARP']).toEqual({
      kind: 'group',
      pick: 'order',
      members: ['suwarp1', 'suwarp2'],
    })
  })
})
