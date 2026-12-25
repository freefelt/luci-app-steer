import { useEffect, useState } from 'preact/hooks'
import { canWrite } from '../store'
import { rpc, errText, type TelegramConfig, type TelegramEvents } from '../rpc'
import { Block, Btn, Field, Switch } from '../ui/kit'

const EVENT_ROWS: { k: keyof TelegramEvents; label: string; hint: string }[] = [
  { k: 'core', label: 'Steer остановлен', hint: 'Ядро перестало работать' },
  { k: 'core_up', label: 'Steer запущен', hint: 'Ядро снова работает' },
  { k: 'down', label: 'Выход недоступен', hint: 'Подключение или VPN упал' },
  { k: 'up', label: 'Выход восстановлен', hint: 'Недоступные выходы вернулись' },
  { k: 'switch', label: 'Выход переключился', hint: 'Сторож перевёл выход на другое устройство' },
  { k: 'error', label: 'Ошибка конфигурации', hint: 'Ядро не смогло перечитать спеку' },
  { k: 'update', label: 'Есть обновления', hint: 'Ядро или SteerUI: проверяется в фоне раз в 6 часов' },
  { k: 'boot', label: 'Роутер перезапущен', hint: 'После перезагрузки' },
]

const DEFAULT_EVENTS: TelegramEvents = { core: true, core_up: true, down: true, up: true, switch: true, error: true, update: true, boot: true }

/** Уведомления в Telegram: настройки отдельного роутера, токен не показывается после сохранения. */
export default function TelegramSettings() {
  const w = canWrite()
  const [cfg, setCfg] = useState<TelegramConfig | null>(null)
  const [enabled, setEnabled] = useState(false)
  const [token, setToken] = useState('')
  const [chat, setChat] = useState('')
  const [name, setName] = useState('')
  const [events, setEvents] = useState<TelegramEvents>(DEFAULT_EVENTS)
  const [busy, setBusy] = useState('')
  const [err, setErr] = useState('')
  const [ok, setOk] = useState('')

  const show = (c: TelegramConfig) => {
    setCfg(c); setEnabled(c.enabled); setChat(c.chat); setName(c.name); setEvents({ ...DEFAULT_EVENTS, ...c.events })
  }
  useEffect(() => {
    rpc.telegramGet().then(show, (e) => setErr(errText(e)))
  }, [])
  const payload = (withToken: boolean) => ({
    enabled, chat: chat.trim(), name: name.trim(), events,
    ...(withToken && token.trim() ? { token: token.trim() } : {}),
  })
  const save = async (test = false) => {
    if (busy) return
    setBusy(test ? 'test' : 'save'); setErr(''); setOk('')
    try {
      const c = await rpc.telegramSet(payload(true))
      show(c); setToken('')
      if (test) {
        await rpc.telegramTest()
        setOk('Тестовое сообщение отправлено в Telegram.')
      } else setOk('Настройки сохранены.')
    } catch (e) { setErr(errText(e)) }
    setBusy('')
  }
  return (
    <Block title="Уведомления в Telegram" note="События приходят сразу через steer subscribe; в каждом сообщении имя роутера. Проверка обновлений — кнопкой в настройках. Токен хранится только на роутере.">
      {err && <div class="sr-callout bad" style={{ marginBottom: 10 }}>{err}</div>}
      {ok && <div class="sr-callout" style={{ marginBottom: 10 }} role="status">{ok}</div>}
      {!cfg && !err ? <p class="sr-small sr-muted">Читаю настройки…</p> : (
        <div class="sr-form">
          <div class="sr-kv"><span>Включить уведомления</span><Switch on={enabled} disabled={!w} label="Уведомления в Telegram" onChange={setEnabled} /></div>
          <Field label="Имя роутера" hint="Чтобы в Telegram было понятно, с какого роутера пришло сообщение">
            <input class="sr-mono" disabled={!w} value={name} placeholder="Например, Дом" onInput={(e) => setName(e.currentTarget.value)} />
          </Field>
          <Field label="Токен бота" hint={cfg?.token_set ? 'Токен уже сохранён. Введите новый, только чтобы заменить.' : 'Получите у @BotFather'}>
            <input type="password" autocomplete="off" class="sr-mono" disabled={!w} value={token}
              placeholder={cfg?.token_set ? 'сохранён — оставьте пустым' : '123456789:AA…'} onInput={(e) => setToken(e.currentTarget.value)} />
          </Field>
          <Field label="Chat ID" hint="Например -1001234567890 или числовой ID личного чата">
            <input class="sr-mono" inputMode="numeric" disabled={!w} value={chat} placeholder="-100…" onInput={(e) => setChat(e.currentTarget.value.trim())} />
          </Field>
          <div>
            <b class="sr-small">Присылать события</b>
            <div class="sr-tg-events">
              {EVENT_ROWS.map((e) => (
                <label class="sr-tg-event" key={e.k} title={e.hint}>
                  <input type="checkbox" disabled={!w} checked={events[e.k] !== false} onChange={(ev) => setEvents({ ...events, [e.k]: ev.currentTarget.checked })} />
                  <span>{e.label}</span>
                </label>
              ))}
            </div>
          </div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <Btn kind="primary" disabled={!w || !!busy} onClick={() => void save(false)}>{busy === 'save' ? 'Сохраняю…' : 'Сохранить'}</Btn>
            <Btn disabled={!w || !!busy} onClick={() => void save(true)}>{busy === 'test' ? 'Проверяю…' : 'Проверить отправку'}</Btn>
          </div>
          <p class="sr-small sr-muted">Проверка сохраняет настройки и отправляет одно тестовое сообщение.</p>
        </div>
      )}
    </Block>
  )
}
