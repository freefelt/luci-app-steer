import { useEffect, useState } from 'preact/hooks'
import { ago, bytes, str } from '../model'
import { hasMethod, rpc, type AwgLive, type AwgOptions, type Obj } from '../rpc'
import { addFile, awgDraft, canWrite, getStore, removeFile, useStore } from '../store'
import { Block, Btn, Field, Group, Row, State } from '../ui/kit'
import { Select } from '../ui/Select'
import { AmneziaImport } from './Amnezia'

export function AwgState({ status }: { status?: AwgLive }) {
  if (!status || typeof status.live !== 'boolean') return null
  return <Block title="Состояние туннеля" class="sr-xs-status">
    <State tone={status.live ? 'ok' : 'bad'} text={status.live ? 'Устройство доступно' : 'Устройство недоступно'} />
    {status.impl && <Row label="Реализация">{status.impl}</Row>}
    {status.peers !== undefined && <Row label="Пиров">{status.peers}</Row>}
    {status.endpoint && <Row label="Адрес пира"><span class="sr-mono">{status.endpoint}</span></Row>}
    {status.handshake_ago !== undefined && <Row label="Последнее рукопожатие">{status.handshake_ago === null ? 'Ещё не было' : ago(status.handshake_ago)}</Row>}
    {status.rx !== undefined && <Row label="Принято">{bytes(status.rx)}</Row>}
    {status.tx !== undefined && <Row label="Отправлено">{bytes(status.tx)}</Row>}
  </Block>
}

export function AwgFields({ name, o }: { name: string; o: Obj }) {
  const st = useStore()
  const conf = str(o.conf) || 'awg/' + name + '.conf'
  const path = conf.replace(/^\/etc\/steer\//, '').replace(/^\.\//, '')
  return <>
    <Row label="Файл профиля"><span class="sr-small sr-mono" style={{ overflowWrap: 'anywhere' }}>{conf.startsWith('/') ? conf : '/etc/steer/' + conf}</span></Row>
    {hasMethod('awg_options') && <Options key={name + path + st.state?.rev} name={name} path={path} />}
    {canWrite() && <details class="sr-details sr-xs-details">
      <summary>Заменить профиль</summary>
      <AmneziaImport name={name} />
    </details>}
  </>
}

const groups = [
  ['Jc', 'Jmin', 'Jmax'],
  ['S1', 'S2', 'S3', 'S4'],
  ['H1', 'H2', 'H3', 'H4'],
  ['I1', 'I2', 'I3', 'I4', 'I5'],
  ['HeaderProtectionKey', 'ContentPaddingAddition', 'RandomTrailers', 'DisableCookies'],
  ['RekeyAfterTime', 'RekeyTimeout', 'RejectAfterTime', 'KeepaliveTimeout', 'MaxHandshakeAttempts'],
]
const peer = ['PersistentKeepalive', 'AdvancedSecurity', 'RelayKey', 'RelayPath']
const secret = ['HeaderProtectionKey', 'RelayKey', 'RelayPath']
const flags = ['RandomTrailers', 'DisableCookies', 'AdvancedSecurity']

function Options({ name, path }: { name: string; path: string }) {
  const st = useStore(), [options, setOptions] = useState<AwgOptions>()
  const pending = st.files[path]
  useEffect(() => {
    let stop = false
    rpc.awgOptions(name, awgDraft(path)).then(r => { if (!stop) setOptions(r) }, () => { if (!stop) setOptions({ editable: false }) })
    return () => { stop = true }
  }, [name, path, st.base])
  if (!options) return null
  if (!options.editable || options.path !== path)
    return <p class="sr-small sr-muted">Для правки обфускации нужен доступный профиль в /etc/steer/awg.</p>
  if (pending && (!('awg' in pending) || pending.rev !== options.rev))
    return <p class="sr-callout sr-small">Файл изменился. Отмените правки и перечитайте настройки.</p>
  const { sections, rev } = options
  const disabled = !canWrite() || st.applying
  const set = (i: number, key: string, value: string) => {
    const current = getStore().files[path]
    const patch = sections.map((_, j) => ({ ...(current && 'awg' in current ? current.awg[j] : {}) }))
    if (value === (sections[i][key] ?? '')) delete patch[i][key]
    else patch[i][key] = value
    if (patch.some(row => Object.keys(row).length)) addFile({ path, rev, awg: patch })
    else removeFile(path)
  }
  const field = (i: number, key: string) => {
    const saved = sections[i][key], val = pending?.awg[i][key] ?? saved ?? ''
    if (flags.includes(key)) return <Group key={key} label={key}>
      <Select aria-label={key} value={val} disabled={disabled} onChange={e => set(i, key, e.target.value)}>
        <option value="">По умолчанию</option><option value="true">Да</option><option value="false">Нет</option>
      </Select>
    </Group>
    const masked = secret.includes(key), cps = key.startsWith('I')
    const placeholder = val === '***' ? 'Сохранено' : cps ? '<b 0xaaff><r 16>' : masked ? (key === 'RelayPath' ? 'Hex' : 'Base64') :
      /^[JS]/.test(key) ? '0–65535' : key === 'PersistentKeepalive' ? 'off или 15-25' : 'Число или N-M'
    return <div key={key}>
      <Field label={key}>
        <input value={val === '***' ? '' : val} placeholder={placeholder} disabled={disabled} type={masked ? 'password' : 'text'}
          autoComplete={masked ? 'new-password' : 'off'} spellcheck={false} maxLength={cps ? 16383 : masked ? 128 : 31}
          onInput={e => set(i, key, e.currentTarget.value)} />
      </Field>
      {saved === '***' && !disabled && <Btn sm kind="ghost" onClick={() => set(i, key, val === '***' ? '' : '***')}>
        {val === '***' ? 'Убрать из профиля' : 'Оставить сохранённое'}
      </Btn>}
    </div>
  }
  return <details class="sr-details sr-xs-details">
    <summary>Обфускация AmneziaWG и параметры пиров</summary>
    <div class="sr-form">
      <p class="sr-small sr-muted">Значения должны совпадать с сервером. Для WireGuard оставьте поля обфускации пустыми. Диапазоны H не должны пересекаться. Для ключа защиты заголовков нужны S1–S4 от 12 байт.</p>
      {groups.map(group => <div key={group[0]} class="sr-form-2">{group.map(k => field(0, k))}</div>)}
      {sections.slice(1).map((_, j) => <div key={j}>
        <b>Пир {j + 1}</b>
        <div class="sr-form-2">{peer.map(k => field(j + 1, k))}</div>
      </div>)}
      {pending && !disabled && <Btn sm onClick={() => removeFile(path)}>Отменить правки профиля</Btn>}
    </div>
  </details>
}
