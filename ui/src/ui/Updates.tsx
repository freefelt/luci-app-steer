import { useEffect, useState } from 'preact/hooks'
import { rpc, type UpdateStatus, errText } from '../rpc'
import { canWrite, load } from '../store'
import { jobTick, startTask, taskFor, useJobPoll } from './tasks'
import { Spin } from './kit'

const title = (t: 'core' | 'ui') => t === 'core' ? 'Обновление steer' : 'Обновление SteerKA'

const HOUR = 3600_000
/** После обновления панели rpcd перезапускается (reload, сессия сохраняется): ждём, пока он снова ответит, и только тогда перезагружаем страницу. */
const reloadWhenBack = () => {
  let tries = 0
  const t = () => rpc.updateStatus().then(() => location.reload(), () => { if (++tries < 30) window.setTimeout(t, 1500); else location.reload() })
  window.setTimeout(t, 3500)
}
/** 0.1.0-r27 → r27: в узком меню полная версия пакета не помещается. */
const short = (v?: string) => v?.match(/-(r\d+)$/)?.[1] ?? v

/** Пилюли обновлений над ссылками внизу меню: steer и сама панель. Есть только когда обновление доступно
 *  (или идёт, или сорвалось) — в остальное время не занимают места. */
export function Updates() {
  const [st, setSt] = useState<UpdateStatus | null>(null)
  const [job, setJob] = useState<{ id: string; target: 'core' | 'ui' } | null>(null)
  const [step, setStep] = useState('')
  const [error, setError] = useState<{ target: 'core' | 'ui'; text: string } | null>(null)
  const [done, setDone] = useState<'core' | 'ui' | null>(null)
  const refresh = (force = false) => rpc.updateStatus(force).then((s) => {
    setSt(s)
    if (s.job?.state === 'running' && s.job.target) setJob((j) => j ?? { id: s.job!.id, target: s.job!.target! })
  }, () => {})
  useEffect(() => {
    void refresh()
    const t = window.setInterval(() => void refresh(), HOUR)
    // Тройной клик по значку SteerKA — проверить обновления сейчас, мимо часового кэша (App.tsx).
    const now = () => { void refresh(true) }
    window.addEventListener('steer:check-updates', now)
    return () => { clearInterval(t); window.removeEventListener('steer:check-updates', now) }
  }, [])
  useJobPoll(job?.id, 1500, (r) => {
    if (!job) return
    jobTick(taskFor(job.id, title(job.target)), r, job.target === 'ui' ? 'Перезагружаю страницу…' : 'Готово')
    if (r.state === 'running') { setStep(r.message || r.log_tail || 'Обновляю…'); return }
    setJob(null); setStep('')
    if (r.state === 'failed') { setError({ target: job.target, text: r.message || 'Обновление не удалось.' }); return }
    setDone(job.target)
    if (job.target === 'ui') { reloadWhenBack(); return }
    void load(true); void refresh()
  }, (e) => {
    if (!job) return
    // Панель меняется под собственным запросом: обрыв во время обновления панели — ожидаемый перезапуск rpcd.
    if (job.target === 'ui') { taskFor(job.id, title('ui')).done('Перезагружаю страницу…'); setJob(null); setDone('ui'); reloadWhenBack(); return }
    taskFor(job.id, title(job.target)).fail(errText(e))
    setJob(null); setStep(''); setError({ target: job.target, text: errText(e) })
  })
  const run = async (target: 'core' | 'ui') => {
    setError(null); setDone(null); setStep('Скачиваю…')
    try { const r = await rpc.updateRun(target); taskFor(r.job, title(target), 'Скачиваю…'); setJob({ id: r.job, target }) } catch (e) { startTask(title(target)).fail(errText(e)); setStep(''); setError({ target, text: errText(e) }) }
  }
  if (!st) return null
  const w = canWrite()
  const items: { target: 'core' | 'ui'; name: string; from?: string; to?: string }[] = []
  if (st.core?.available || job?.target === 'core' || error?.target === 'core' || done === 'core')
    items.push({ target: 'core', name: 'steer', from: st.core?.version, to: st.core?.latest })
  if (st.ui?.available || job?.target === 'ui' || error?.target === 'ui' || done === 'ui')
    items.push({ target: 'ui', name: 'SteerKA', from: short(st.ui?.version), to: short(st.ui?.latest) })
  if (!items.length) return null
  /* Одна карточка на все обновления и одна кнопка: сначала ядро (панель может требовать новее), потом панель. */
  const next = items.find((u) => done !== u.target)
  const bad = !!error
  return (
    <div class={`sr-update${bad ? ' bad' : ''}`} role="status">
      <div class="sr-update-text">
        {items.map((u) => {
          const mine = job?.target === u.target, err = error?.target === u.target, ok = done === u.target
          return (
            <div key={u.target} class="sr-update-row">
              <b>{ok ? `${u.name} обновлён` : `${u.name} ${u.to ?? ''}`}</b>
              <small>{err ? error!.text : mine ? step : ok ? (u.target === 'ui' ? 'Перезагружаю страницу…' : `Теперь ${u.to}`) : u.from ? `сейчас ${u.from}` : 'доступно обновление'}</small>
            </div>
          )
        })}
      </div>
      {next && <button type="button" class="sr-update-btn" disabled={!w || !!job} onClick={() => void run(next.target)}
        title={w ? (items.length > 1 ? `Сначала ${next.name}` : undefined) : 'Нужен вход в LuCI с правом записи'}>{job ? <Spin decorative /> : error?.target === next.target ? 'Ещё раз' : 'Обновить'}</button>}
    </div>
  )
}
