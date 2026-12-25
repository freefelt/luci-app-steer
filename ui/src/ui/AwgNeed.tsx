import { useEffect, useState } from 'preact/hooks'
import { rpc, type AwgStatus, errText } from '../rpc'
import { canWrite, load } from '../store'
import { Btn } from './kit'
import { jobTick, startTask, taskFor, useJobPoll } from './tasks'

// Core kind awg covers WG configuration files.
export const needsAwg = (kind: unknown) => kind === 'awg'
const project = 'https://github.com/Slava-Shchipunov/awg-openwrt'

export function useAwg() {
  const [status, setStatus] = useState<AwgStatus | null>(null)
  const [access, setAccess] = useState(false)
  const [job, setJob] = useState<string | null>(null)
  const [starting, setStarting] = useState(false)
  const [progress, setProgress] = useState('')
  const [error, setError] = useState('')
  const [retry, setRetry] = useState(0)
  useEffect(() => {
    let live = true
    rpc.awgStatus().then(s => { if (live) { setStatus(s); setJob(s.job ?? null) } }, e => { if (live) setError(errText(e)) })
    rpc.awgAccess().then(r => { if (live) setAccess(r.access === true) }, () => {})
    return () => { live = false }
  }, [retry])
  useJobPoll(job, 1200, async (r) => {
    jobTick(taskFor(job!, 'Установка AmneziaWG'), r, 'Модуль AmneziaWG загружен')
    if (r.state === 'running') { setProgress(r.log_tail || 'Установка…'); return }
    if (r.state === 'failed') { setError(r.message || 'Не удалось установить AmneziaWG.'); setProgress('') }
    else setProgress(r.log_tail || 'Модуль AmneziaWG загружен.')
    try { const s = await rpc.awgStatus(); setStatus(s); if (s.loaded && !status?.loaded) void load(true) } catch { /* состояние обновится при следующем открытии */ }
    setJob(null)
  }, (e) => { taskFor(job!, 'Установка AmneziaWG').fail(errText(e)); setError(errText(e)); setProgress(''); setJob(null) })
  const canInstall = !!status && status.available !== false && canWrite() && access && !starting && !job
  async function ensure() {
    if (status?.loaded) return true
    if (!canInstall) return false
    setStarting(true); setError(''); setProgress('Подготовка установки…')
    try {
      const r = await rpc.awgInstall()
      if ('job' in r) { taskFor(r.job, 'Установка AmneziaWG', 'Подготовка установки…'); setJob(r.job) }
      else { setStatus(await rpc.awgStatus()); setProgress('Модуль AmneziaWG уже загружен.') }
      return true
    } catch (e) { startTask('Установка AmneziaWG').fail(errText(e)); setError(errText(e)); setProgress(''); return false }
    finally { setStarting(false) }
  }
  return { status, error, progress, canInstall, ensure, refresh: () => { setError(''); setRetry(n => n + 1) } }
}

export function AwgNotice({ awg }: { awg: ReturnType<typeof useAwg> }) {
  const { status, error, progress } = awg
  if ((!status || status.loaded) && !error && !progress) return null
  return <div class={`sr-callout${error ? ' bad' : ''}`} role="status" style={{ marginBottom: 12 }}>
    {status && !status.loaded && <>
      <p><b>{status.installed?.kmod ? 'Пакет AmneziaWG установлен, но модуль ядра не загружен — так бывает после перезагрузки роутера.'
        : 'Модуль AmneziaWG не загружен. Он нужен AWG-подключениям и WARP.'}</b></p>
      {status.available !== false && <Btn disabled={!awg.canInstall} onClick={() => void awg.ensure()}>{status.installed?.kmod ? 'Загрузить модуль' : 'Установить AmneziaWG'}</Btn>}
      <p class="sr-small">Пакеты сборки <a href={project} target="_blank" rel="noopener noreferrer">Slava-Shchipunov/awg-openwrt</a> с GitHub под вашу прошивку ({status.board.version ?? 'версия неизвестна'}, {status.board.target ?? 'плата неизвестна'}). Они не подписаны OpenWrt.</p>
      {status.reason && <p>{status.reason}</p>}
    </>}
    {progress && <p>{progress}</p>}{error && <p>{error} <Btn sm onClick={awg.refresh}>Обновить статус</Btn></p>}
  </div>
}
export function AwgNeed() { return <AwgNotice awg={useAwg()} /> }
