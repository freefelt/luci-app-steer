import { AwgNeed, needsAwg } from '../ui/AwgNeed'
import { useEffect, useRef, useState } from 'preact/hooks'
import { rulesUsing } from '../route'
import { Icon } from '../icons'
import { canWrite, edit, useStore } from '../store'
import { arr, bytes, catalogServices, forLabel, isConnection, isGenerated, isGroupedWarp, listLabel, outState, outTitle, ruleOn, str, sumBytes } from '../model'
import { hasMethod, rpc, type NodePingResult, type Obj } from '../rpc'
import { Block, Btn, Dot, IconBtn, Page, Spin, SvcIco, Switch, askConfirm, useDismiss } from '../ui/kit'
import RuleEditor from './RuleEditor'
import ConnEditor from './ConnEditor'
import { ConnCard } from './ConnCard'

export type RulesView = { page: 'board' } | { page: 'rule'; index: number | 'new' } | { page: 'conn'; name: string | null }

export default function Rules({ view, setView, only }: { view: RulesView; setView: (v: RulesView) => void; only?: 'connections' | 'rules' }) {
  const back = () => setView({ page: 'board' })
  if (view.page === 'rule') return <RuleEditor index={view.index} onBack={back} onIndex={(i) => setView({ page: 'rule', index: i })} />
  if (view.page === 'conn') return <ConnEditor name={view.name} onBack={back} />
  return <Board open={setView} only={only} />
}

function Board({ open, only }: { open: (v: RulesView) => void; only?: 'connections' | 'rules' }) {
  const st = useStore()
  const spec = st.draft
  const outs = spec?.outputs ?? {}
  const needsModule = Object.values(outs).some(o => needsAwg(o.kind))
  const allConns = Object.entries(outs).filter(([n, o]) => isConnection(o) && !isGenerated(n))
  const conns = allConns.filter(([n]) => !isGroupedWarp(n, outs))
  const rules = spec?.rules ?? []
  const svcs = catalogServices(st.catalog)
  const w = canWrite()
  const [drag, setDrag] = useState<number | null>(null)
  const [over, setOver] = useState<number | null>(null)
  const [pings, setPings] = useState<Record<string, NodePingResult>>({})
  const [pingBusy, setPingBusy] = useState(false)
  const pingAll = async () => {
    if (pingBusy) return
    setPingBusy(true)
    try { const r = await rpc.nodePing(); if (r.outputs) setPings(r.outputs) } catch { /* позже */ }
    setPingBusy(false)
  }
  const move = (from: number, to: number) => edit((d) => { const r = d.rules!; const [x] = r.splice(from, 1); r.splice(to, 0, x) })

  return (
    <Page title={only === 'connections' ? 'Подключения' : only === 'rules' ? 'Правила' : 'Правила и VPN'}
      sub={only === 'connections' ? 'VPN, VLESS, AmneziaWG, подписки и группы; карточки показываются все'
        : only === 'rules' ? 'Правила проверяются сверху вниз — срабатывает первое совпавшее'
        : 'Правила проверяются сверху вниз — срабатывает первое совпавшее'} actions={<Explain />}>
      {needsModule && <AwgNeed />}
      {(!only || only === 'connections') && <Block title="Подключения" count={conns.length} actions={<>
        {hasMethod('node_ping') && conns.length > 0 && <Btn sm kind="ghost" disabled={pingBusy} onClick={() => void pingAll()} aria-label="Проверить задержку подключений">{pingBusy ? <Spin size={13} decorative /> : <Icon name="refresh" size={14} />}Пинг</Btn>}
        {w && <Btn sm icon="plus" title="WireGuard, AmneziaWG, xsteer, VLESS, подписка, группа" aria-label="Добавить подключение" onClick={() => open({ page: 'conn', name: null })}>Добавить</Btn>}
      </>}>
        <div class="sr-grid sr-grid-3">
          {conns.map(([name, o]) => <ConnCard key={name} name={name} o={o} live={st.live} names={allConns.map(([n]) => n)} used={rulesUsing(st.draft, name).length} ping={pings[name]} onOpen={() => open({ page: 'conn', name })} />)}
          {!conns.length && w && <Ghost label="Добавить подключение" onClick={() => open({ page: 'conn', name: null })} />}
        </div>
      </Block>}

      {(!only || only === 'rules') && <Block title="Правила" count={rules.length} actions={w && <Btn sm icon="plus" aria-label="Добавить правило" onClick={() => open({ page: 'rule', index: 'new' })}>Добавить</Btn>}>
        <div class="sr-grid sr-grid-3">
          {rules.map((r, i) => {
            const on = ruleOn(r)
            const out = str(r.out)
            const o = outs[out]
            const s = outState(out, o, st.live)
            const to = arr(r.to)

            const b = channelBytes(r, i, st)
            return (
              <div key={i} class={`sr-tile sr-rule${on ? '' : ' off'}${drag === i ? ' dragging' : ''}${over === i && drag !== null && drag !== i ? ' drop' : ''}`}
                draggable={w} onDragStart={() => setDrag(i)} onDragEnd={() => { setDrag(null); setOver(null) }}
                onDragOver={(e) => { e.preventDefault(); setOver(i) }} onDrop={() => { if (drag !== null && drag !== i) move(drag, i); setDrag(null); setOver(null) }}>
                <button type="button" class="sr-open" aria-label={`Открыть правило: ${str(r.name) || i + 1}`} onClick={() => open({ page: 'rule', index: i })} />
                <div class="sr-tile-top">
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
                    {w && <span class="sr-grip sr-above" title="Перетащите, чтобы поменять порядок"><Icon name="grip" size={16} /></span>}
                    <span class="sr-rule-num">{i + 1}</span>
                    <span class="sr-tile-name">{str(r.name) || `Правило ${i + 1}`}</span>
                  </div>
                  <span class="sr-above" style={{ display: 'flex', alignItems: 'center', gap: 2 }}>
                    <Switch on={on} label="Правило включено" disabled={!w} onChange={(v) => edit((d) => { if (v) delete d.rules![i].enabled; else d.rules![i].enabled = false })} /></span>
                </div>
                <div class="sr-rule-out"><Icon name="arrow" size={14} style={{ color: 'var(--an-text-muted)' }} />
                  {o ? <><Dot tone={on ? s.tone : 'idle'} /><b>{outTitle(out, o)}</b><span class="sr-muted">{forLabel(r, spec, st.live)}</span></> : <span class="sr-state bad">выход «{out}» не найден</span>}
                </div>
                <RuleServiceStrip items={to.map((t) => ({ id: t, ...listLabel(t, spec, svcs) }))} />
                <div class="sr-tile-foot"><span>{b ? `↓ ${bytes(b.down)} ↑ ${bytes(b.up)}` : 'нет трафика'}</span>
                  {w && <span class="sr-rule-tools sr-above">
                      <IconBtn icon="up" label="Выше" disabled={i === 0} onClick={() => move(i, i - 1)} />
                      <IconBtn icon="down" label="Ниже" disabled={i === rules.length - 1} onClick={() => move(i, i + 1)} />
                      <IconBtn icon="trash" label="Удалить правило" onClick={() => { void askConfirm(`Удалить правило «${str(r.name) || i + 1}»?`, { title: 'Удалить правило?', ok: 'Удалить', danger: true }).then((ok) => { if (ok) edit((d) => { d.rules!.splice(i, 1) }) }) }} />
                    </span>}</div>
                            </div>
            )
          })}
          {!rules.length && w && <Ghost label="Добавить правило" onClick={() => open({ page: 'rule', index: 'new' })} />}
        </div>
      </Block>}

    </Page>
  )
}

/** Пустой список: пунктирная плашка на месте первой карточки. */
function Ghost({ label, onClick }: { label: string; onClick: () => void }) {
  return <button type="button" class="sr-ghost" onClick={onClick}><Icon name="plus" size={20} /><span>{label}</span></button>
}

function RuleServiceStrip({ items }: { items: ({ id: string } & ReturnType<typeof listLabel>)[] }) {
  const outer = useRef<HTMLDivElement>(null)
  const scroll = useRef<HTMLDivElement>(null)
  const content = useRef<HTMLDivElement>(null)
  const [overflow, setOverflow] = useState(false)
  const [atEnd, setAtEnd] = useState(false)
  const syncPosition = () => {
    const scroller = scroll.current
    if (scroller) setAtEnd(scroller.scrollLeft + scroller.clientWidth >= scroller.scrollWidth - 2)
  }
  useEffect(() => {
    const row = outer.current, inner = content.current, scroller = scroll.current
    if (!row || !inner || !scroller) return
    const measure = () => {
      setOverflow(inner.scrollWidth > row.clientWidth + 1)
      syncPosition()
    }
    const observer = new ResizeObserver(measure)
    observer.observe(row)
    observer.observe(inner)
    observer.observe(scroller)
    measure()
    return () => observer.disconnect()
  }, [items.length])
  const advance = () => {
    const scroller = scroll.current
    if (!scroller) return
    if (atEnd) scroller.scrollTo({ left: 0 })
    else scroller.scrollBy({ left: Math.max(80, scroller.clientWidth - 24) })
  }
  if (!items.length) return <div class="sr-chips"><span class="sr-muted sr-small">ничего не выбрано</span></div>
  return (
    <div class="sr-rule-service-strip sr-above" ref={outer} onClick={(e) => {
      // Строка ловит указатель ради прокрутки, но клик по ней — это клик по плитке: открыть правило.
      if ((e.target as Element).closest('.sr-rule-service-next')) return
      ;((e.currentTarget as Element).closest('.sr-tile')?.querySelector('.sr-open') as HTMLElement | null)?.click()
    }}>
      <div class="sr-rule-service-scroll" ref={scroll} role={overflow ? 'region' : undefined}
        aria-label={overflow ? 'Сервисы правила' : undefined} tabIndex={overflow ? 0 : undefined} onScroll={syncPosition}>
        <div class="sr-rule-service-items" ref={content}>
          {items.map((item) => <span class="sr-chip" key={item.id}><SvcIco sm color={item.color} mark={item.mark} />{item.label}</span>)}
        </div>
      </div>
      {overflow && <button class="sr-icon-btn sr-rule-service-next" type="button"
        aria-label={atEnd ? 'В начало списка сервисов' : 'Прокрутить сервисы вправо'} onClick={advance}>
        <Icon name={atEnd ? 'back' : 'chevron'} size={15} />
      </button>}
    </div>
  )
}

function channelBytes(r: Obj, _i: number, st: ReturnType<typeof useStore>) {
  const name = str(r.name)
  if (!name) return null
  const saved = st.live?.traffic?.channels
  if (saved) {
    let down = 0, up = 0, any = false
    for (const c of st.live?.status?.channels ?? []) {
      if (!c.channels?.includes(name)) continue
      any = true
      const t = saved[c.name]
      down += t ? t.d : (c.down_bytes ?? 0)
      up += t ? t.u : (c.bytes ?? 0)
    }
    if (any) return { down, up }
  }
  return sumBytes(st.live, (c) => !!c.channels?.includes(name))
}

function Explain() {
  const [q, setQ] = useState('')
  const [res, setRes] = useState<{ text: string } | { error: string } | null>(null)
  const [busy, setBusy] = useState(false)
  const wrap = useRef<HTMLDivElement>(null)
  useDismiss(!!res, () => setRes(null), wrap)
  const run = async (e: Event) => {
    e.preventDefault()
    if (!q.trim()) return
    setBusy(true)
    try { setRes(await rpc.explain(q.trim())) } catch (err) { setRes({ error: err instanceof Error ? err.message : String(err) }) }
    setBusy(false)
  }
  return (
    <div ref={wrap} style={{ position: 'relative' }}>
      <form class="sr-explain" onSubmit={run} title="Какое правило и подключение сработают для сайта или IP (по применённой настройке)">
        <div class="sr-search"><Icon name="search" size={16} /><input value={q} onInput={(e) => { setQ((e.target as HTMLInputElement).value); setRes(null) }} placeholder="Сайт или IP" aria-label="Куда пойдёт сайт или IP" /></div>
        <Btn type="submit" disabled={busy || !q.trim()}>Проверить</Btn>
      </form>
      {res && (
        <div class="sr-explain-pop" role={'error' in res ? 'alert' : 'status'}>
          <IconBtn icon="x" label="Закрыть" onClick={() => setRes(null)} />
          <pre class="sr-mono sr-explain-res" style={{ color: 'error' in res ? 'var(--an-danger-ink)' : undefined }}>{'error' in res ? res.error : res.text}</pre>
        </div>
      )}
    </div>
  )
}
