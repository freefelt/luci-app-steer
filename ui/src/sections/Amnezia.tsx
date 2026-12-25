import { useEffect, useRef, useState } from 'preact/hooks'
import { uniqueKey } from '../model'
import { hasMethod, rpc, RpcError, type AmneziaKind, type AmneziaMethod } from '../rpc'
import { beginImport, cancelAmnezia, canWrite, edit, finishImport, getStore, setFlash, useStore } from '../store'
import { Btn, FileTextBtn, Row, SecretField } from '../ui/kit'

const title = (o: AmneziaKind) => o.kind === 'awg' ? 'AmneziaWG / WireGuard' : o.protocol === 'vless' ? 'VLESS' : 'Shadowsocks'
const methods: AmneziaMethod[] = ['amnezia_preview', 'amnezia_import', 'amnezia_cleanup']

export function AmneziaImport({ name, onCreated }: { name: string; onCreated?: (name: string) => void }) {
  const st = useStore(), mounted = useRef(true)
  const [allowed, setAllowed] = useState(false), [busy, setBusy] = useState(false)
  const [data, setData] = useState(''), [error, setError] = useState('')
  const [preview, setPreview] = useState<AmneziaKind[]>([])
  useEffect(() => {
    if (canWrite() && methods.every(hasMethod)) {
      Promise.all(methods.map(rpc.amneziaAccess)).then(results => {
        if (mounted.current) setAllowed(results.every(r => r.access === true))
      }, () => {})
    }
    return () => { mounted.current = false }
  }, [])
  const enabled = allowed && !busy && !st.applying && canWrite()
  const accept = (text: string) => {
    const input = text.trim()
    setPreview([]); setError('')
    if (new TextEncoder().encode(input).length > (input.startsWith('vpn://') ? 1048576 : 262144)) {
      setError('Лимит ссылки 1 МиБ, файла .conf 256 КиБ.'); setData(''); return
    }
    setData(input)
  }
  const taken = { ...st.draft?.outputs }
  const names = preview.map((_, i) => {
    const out = i ? uniqueKey(name + '_' + (i + 1), taken) : name
    taken[out] = {}
    return out
  })
  const replace = !onCreated
  const valid = !replace || (preview.length === 1 && preview[0].kind === 'awg')
  const run = async () => {
    if (!enabled || !data || !valid) return
    setBusy(true); setError('')
    const ids = names.map(out => beginImport(out, 'az'))
    try {
      if (!ids.length) {
        setPreview((await rpc.amneziaPreview(data)).outputs)
        return
      }
      const { outputs } = await rpc.amneziaImport(data, ids)
      setData(''); setPreview([])
      const current = getStore().draft?.outputs ?? {}
      if (!mounted.current || outputs.length !== ids.length ||
        (replace ? current[name]?.kind !== 'awg' : names.some(n => n in current)) ||
        !outputs.every((o, i) => title(o) === title(preview[i]) && finishImport(ids[i], o.kind === 'awg' ? o.conf : o.subscription))) {
        await cancelAmnezia(ids)
        if (mounted.current) setError('Черновик изменился. Повторите импорт.')
        return
      }
      edit(d => {
        const all = d.outputs ??= {}
        outputs.forEach((o, i) => {
          all[names[i]] = o.kind === 'awg'
            ? { ...(replace ? all[name] : {}), kind: 'awg', conf: o.conf }
            : { kind: 'tunnel', protocol: o.protocol, subscription: o.subscription }
        })
      })
      setFlash(replace ? 'Новый профиль добавлен в черновик' : 'В черновик добавлено подключений · ' + outputs.length)
      onCreated?.(names[0])
    } catch (e) {
      if (ids.length) await cancelAmnezia(ids)
      setError(e instanceof RpcError ? e.message : 'Не удалось обработать профиль.')
    } finally { setBusy(false) }
  }
  return <div class="sr-form">
    <SecretField label="Ссылка AmneziaVPN или файл .conf"
      hint={data && !data.startsWith('vpn://') ? 'Профиль загружен' : 'Вставьте клиентский экспорт или выберите файл WireGuard / AmneziaWG.'}
      placeholder="vpn://… или [Interface] … [Peer] …" value={data} masked={data.includes('\n')} disabled={!enabled} onText={accept} />
    {preview.length > 0 && <div>
      <b>{replace ? 'Замена профиля' : 'Будут созданы подключения'}</b>
      {preview.map((o, i) => <Row key={i} label={names[i]}>{title(o)}</Row>)}
      {!valid && <p class="sr-small sr-callout">Для замены нужен один профиль AWG или WireGuard. Создайте новое подключение для этого экспорта.</p>}
      {preview.some(o => o.kind === 'tunnel' && o.protocol === 'vless') && !st.state?.plugins.vless &&
        <p class="sr-small sr-muted">Для VLESS установите плагин vless перед применением.</p>}
      {preview.some(o => o.kind === 'tunnel' && o.protocol === 'shadowsocks') && !st.state?.plugins.proxy &&
        <p class="sr-small sr-muted">Для Shadowsocks установите плагин proxy перед применением.</p>}
    </div>}
    <div class="sr-xs-actions">
      <FileTextBtn accept=".conf,.txt,text/plain" max={1048576} disabled={!enabled} onText={accept} onError={setError} onBusy={setBusy} />
      <Btn kind="primary" disabled={!enabled || !data || !valid} onClick={run}>
        {busy ? 'Проверяю…' : !preview.length ? 'Предпросмотр' : replace ? 'Заменить профиль' : 'Импортировать'}
      </Btn>
    </div>
    <p class="sr-small sr-muted">{allowed ? 'Предпросмотр не создаёт файлов. После импорта отмена правок удалит черновики с роутера.' : 'Для импорта нужны права на запись.'}</p>
    {error && <p role="alert" class="sr-callout bad sr-small">{error}</p>}
  </div>
}
