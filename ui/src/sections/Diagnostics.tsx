import { useEffect, useState } from 'preact/hooks'
import { rpc, type Diag } from '../rpc'
import { errText } from '../rpc'
import { Block, Btn, Page, Spin } from '../ui/kit'
import { Health } from './Settings'

/** «Диагностика»: проверки ядра и журнал steer — отдельно от настроек, как в Andromeda. */
export default function Diagnostics() {
  const [diag, setDiag] = useState<Diag | null>(null)
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  const run = async () => {
    setBusy(true); setErr('')
    try { setDiag(await rpc.diag()) } catch (e) { setErr(errText(e)) }
    setBusy(false)
  }
  useEffect(() => { void run() }, [])
  return (
    <Page title="Диагностика" sub="Проверки роутера, ядра steer и журнал; проблемы показываются первыми">
      <div class="sr-stack">
        <Health diag={diag} err={err} busy={busy} onRun={() => void run()} />
        <Journal />
      </div>
    </Page>
  )
}

function Journal() {
  const [lines, setLines] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const load = async () => {
    setBusy(true); setErr('')
    try { const r = await rpc.journal(300); setLines(r.lines ?? '') } catch (e) { setErr(errText(e)) }
    setBusy(false)
  }
  useEffect(() => { void load() }, [])
  return (
    <Block title="Журнал ядра steer" note="Последние строки logread -e steer" actions={<Btn sm icon="refresh" disabled={busy} onClick={() => void load()}>{busy ? <Spin size={13} decorative /> : null}Обновить</Btn>}>
      {err && <div class="sr-callout bad">{err}</div>}
      {lines === null ? <div class="sr-empty">{busy ? <Spin /> : 'Журнал недоступен'}</div>
        : !lines.trim() ? <p class="sr-small sr-muted">В журнале пока нет записей steer.</p>
        : <pre class="sr-journal">{lines}</pre>}
    </Block>
  )
}
