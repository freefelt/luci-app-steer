import { Fragment, type ComponentChildren } from 'preact'
import { useEffect, useMemo, useRef, useState } from 'preact/hooks'
import { Icon } from '../icons'
import { addFile, canWrite, edit, getStore, useStore } from '../store'
import { CATEGORIES, countryName, arr, narrowOf, catalogServices, hasContent, clientLabel, isConnection, isGenerated, kindLabel, listLabel, listNameFor, listObjFor, outState, outTitle, ruleOn, safeId, serviceOfList, str, uniqueKey, type Svc } from '../model'
import { hasMethod, rpc, RpcError, type NodePingResult, type Obj, type Spec, type XsNode, errText } from '../rpc'
import { connections, ensureLoc, fitsLatency, isLocation, locBase, locName, matchesWords, routeOf, setRoute, type Mode, type Route } from '../route'
import { flagOf, splitFlag, useNodes, variantCount, variantsText } from '../nodes'
import { Words } from '../ui/Words'
import { Num } from '../ui/Num'
import { exitsOf, rttTone } from './ConnCard'
import { Countries } from '../ui/Countries'
import { Block, Btn, Dot, Field, Group, ListText, Modal, Seg, Spin, State, SvcIco, Switch } from '../ui/kit'
import { Select } from '../ui/Select'
import { allowedSvc, useSubServices } from '../xsServices'
import { ListEditor } from './ListEditor'

export default function RuleEditor({ index, onBack, onIndex }: { index: number | 'new'; onBack: () => void; onIndex: (i: number) => void }) {
  const st = useStore()
  // Где создано новое правило и сколько правил было после этого: по ним уход из редактора убирает пустое
  // правило, даже если ушли через меню разделов, и не трогает чужое, если правила с тех пор удаляли.
  const created = useRef<{ at: number; total: number } | null>(null)
  useEffect(() => {
    if (index !== 'new') return
    const d = getStore().draft
    const firstConn = Object.entries(d?.outputs ?? {}).find(([n, o]) => isConnection(o) && !isGenerated(n))?.[0] ?? 'direct'
    edit((s) => { s.rules ??= []; s.rules.push({ name: 'Новое правило', to: [], out: firstConn }) })
    const total = getStore().draft?.rules?.length ?? 1
    created.current = { at: total - 1, total }
    onIndex(total - 1)
  }, [index])
  useEffect(() => () => {
    const c = created.current, rules = getStore().draft?.rules
    if (c && rules?.length === c.total && !arr(rules[c.at]?.to).length) edit((d) => { d.rules!.splice(c.at, 1) })
  }, [])
  if (index === 'new' || !st.draft) return null
  const rule = st.draft.rules?.[index]
  if (!rule) return <div class="sr-empty">Правила нет. <Btn onClick={onBack}>К списку</Btn></div>
  const w = canWrite()
  const set = (fn: (r: Obj, d: Spec) => void) => edit((d) => fn(d.rules![index], d))
  const leave = onBack
  const total = st.draft.rules?.length ?? 0

  return (
    <div>
      <div class="sr-page-head" style={{ alignItems: 'center' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <button type="button" class="sr-icon-btn" aria-label="Назад к правилам" onClick={leave}><Icon name="back" size={20} /></button>
          <h1 class="sr-page-title">Правило {index + 1} из {total}</h1>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <span class="sr-sec sr-small">{ruleOn(rule) ? 'включено' : 'выключено'}</span>
          <Switch on={ruleOn(rule)} label="Правило включено" disabled={!w} onChange={(v) => set((r) => { if (v) delete r.enabled; else r.enabled = false })} />
          <Btn onClick={leave}>Готово</Btn>
        </div>
      </div>

      <Body rule={rule} index={index} name={<input aria-label="Название правила" value={str(rule.name)} disabled={!w} placeholder="Например: Видео и соцсети" onInput={(e) => set((r) => { r.name = (e.target as HTMLInputElement).value })} />} />
    </div>
  )
}

type RouteCtl = { rt: Route; put: (n: Route) => void; toggleLoc: (base: string, node: string | number) => void; tagsInCore: boolean }

/** Маршрут правила живёт здесь: его меняют и «Куда», и блок вариантов подписки под колонками. */
/* Локации xsteer (своё соединение на страну) ждут ноды: сейчас вторая сессия того же устройства через
   другую ноду выбивает первую (проверено на роутере 2026-12-17). Включить, когда нода начнёт держать обе. */
export const XS_LOCATIONS = false

/* «Вручную» и «Самый быстрый» из одного варианта дают в спеке одно и то же — само подключение.
   Выбор человека помним в браузере, иначе при следующем открытии правило показывало бы «Самый быстрый». */
const MODE_KEY = 'steer-ui-route-mode'
const modeKey = (rule: Obj, out: string) => `${str(rule.name)}\u0000${out}`
function memoModes(): Record<string, Mode> { try { return JSON.parse(localStorage.getItem(MODE_KEY) || '{}') } catch { return {} } }
function rememberMode(rule: Obj, rt: Route) {
  try {
    const m = memoModes(), k = modeKey(rule, rt.members[0] ?? '')
    if (rt.mode === 'manual' && rt.members.length === 1) m[k] = 'manual'; else if (rt.members.length === 1) delete m[k]
    localStorage.setItem(MODE_KEY, JSON.stringify(m))
  } catch { /* приватный режим браузера */ }
}
function initialRoute(spec: Spec | null, rule: Obj): Route {
  const r = routeOf(spec, str(rule.out))
  return r.mode === 'fast' && r.members.length === 1 && memoModes()[modeKey(rule, r.members[0])] === 'manual' ? { ...r, mode: 'manual' } : r
}

function useRoute(rule: Obj, index: number): RouteCtl {
  const st = useStore()
  const w = canWrite()
  // Ядро объявляет умения в status.features (output_tags — теги выходов и members_tags у групп).
  const tagsInCore = (st.live?.status?.features ?? []).includes('output_tags')
  const [rt, setRt] = useState<Route>(() => initialRoute(st.draft, rule))
  useEffect(() => { setRt(initialRoute(getStore().draft, rule)) }, [index])
  const put = (n: Route) => { setRt(n); rememberMode(rule, n); if (w) edit((d) => { setRoute(d, index, n, tagsInCore) }) }
  /* Вариант подписки: отметка заводит служебное подключение `loc_…` с одним узлом (одна правка черновика). */
  const toggleLoc = (base: string, node: string | number) => {
    const b = getStore().draft?.outputs?.[base]
    if (!w || !b) return
    const name = locName(b, node, base)
    const on = rt.members.includes(name)
    // Локация xsteer уточняет само подключение: отмеченная, она заменяет «как в подписке».
    const narrowed = str(b.kind) === 'xsteer' && !on ? rt.members.filter((x) => x !== base) : rt.members
    const members = on ? rt.members.filter((x) => x !== name) : [...narrowed, name]
    const weights = rt.mode === 'bal' ? members.map((m) => rt.weights[rt.members.indexOf(m)] ?? 1) : []
    const n = { ...rt, members, weights }
    setRt(n)
    edit((d) => { if (!on) ensureLoc(d, base, node); setRoute(d, index, n, tagsInCore) })
  }
  return { rt, put, toggleLoc, tagsInCore }
}

function Body({ rule, index, name }: { rule: Obj; index: number; name: ComponentChildren }) {
  const st = useStore()
  const route = useRoute(rule, index)
  const picking = ['fast', 'bal', 'manual'].includes(route.rt.mode)
  const subs = picking ? connections(st.draft).filter(([, o]) => str(o.kind) === 'tunnel' && !!str(o.subscription) && (route.rt.mode !== 'fast' || fitsLatency(o))) : []
  const xs = XS_LOCATIONS && picking ? connections(st.draft).filter(([, o]) => str(o.kind) === 'xsteer' && (route.rt.mode !== 'fast' || fitsLatency(o))) : []
  return (
    <>
      <div class="sr-cols">
        <div class="sr-stack">
          <Block title="Название">{name}</Block>
          <Who rule={rule} index={index} />
          <Where rule={rule} index={index} route={route} />
          <Advanced rule={rule} index={index} />
        </div>
        <What rule={rule} index={index} />
      </div>
      {subs.map(([n, o]) => <Variants key={n} base={n} o={o} members={route.rt.members} disabled={!canWrite()} onToggle={(node) => route.toggleLoc(n, node)} />)}
      {xs.map(([n, o]) => <XsLocations key={n} base={n} o={o} members={route.rt.members} disabled={!canWrite()} onToggle={(node) => route.toggleLoc(n, node)} />)}
    </>
  )
}

/* ── Кого касается ───────────────────────────────────────────────────────── */
function Who({ rule, index }: { rule: Obj; index: number }) {
  const st = useStore()
  const w = canWrite()
  const f = arr(rule.for).filter((x) => x !== 'lan')
  const all = !f.length
  const clients = Object.keys(st.draft?.clients ?? {})
  const hosts = st.live?.hosts ?? []
  const setFor = (list: string[]) => edit((d) => { const r = d.rules![index]; if (list.length) r.for = list; else delete r.for })
  const addHost = (mac: string, name: string) => edit((d) => {
    d.clients ??= {}
    const ex = Object.entries(d.clients).find(([, c]) => arr(c.mac).map((m) => m.toLowerCase()).includes(mac.toLowerCase()))
    const id = ex ? ex[0] : uniqueKey(safeId(name || mac, 'dev'), d.clients)
    if (!ex) d.clients[id] = { mac: [mac] }
    const r = d.rules![index]; const cur = arr(r.for).filter((x) => x !== 'lan')
    if (!cur.includes(id)) r.for = [...cur, id]
  })
  const [pick, setPick] = useState(false)
  return (
    <Block title="Кого касается">
      <Seg full value={all ? 'all' : 'some'} disabled={!w} options={[{ v: 'all', label: 'Все устройства в сети' }, { v: 'some', label: 'Только выбранные' }]}
        onChange={(v) => { if (v === 'all') setFor([]); else setPick(true) }} />
      {!all && (
        <div class="sr-chips" style={{ marginTop: 12 }}>
          {f.map((c) => <span class="sr-chip" key={c}>{clientLabel(c, st.draft, st.live)}{w && <button type="button" aria-label="Убрать" onClick={() => setFor(f.filter((x) => x !== c))}><Icon name="x" size={12} /></button>}</span>)}
          {w && <Btn sm icon="plus" onClick={() => setPick(true)}>Устройство</Btn>}
        </div>
      )}
      {pick && (
        <Modal title="Какие устройства" onClose={() => setPick(false)}>
          {clients.length > 0 && <p class="sr-small sr-sec" style={{ marginBottom: 8 }}>Группы и устройства из настроек</p>}
          <div class="sr-pick">
            {clients.map((c) => (
              <button type="button" key={c} aria-pressed={f.includes(c)} onClick={() => setFor(f.includes(c) ? f.filter((x) => x !== c) : [...f, c])}>
                <span class="sr-radio" />{clientLabel(c, st.draft, st.live)}<span class="sr-pick-meta">{arr(st.draft?.clients?.[c]?.mac).join(', ') || arr(st.draft?.clients?.[c]?.ip).join(', ')}</span>
              </button>
            ))}
          </div>
          <p class="sr-small sr-sec" style={{ margin: '14px 0 8px' }}>Сейчас в сети</p>
          <div class="sr-pick">
            {hosts.length ? hosts.map((h) => (
              <button type="button" key={h.mac} aria-pressed={false} onClick={() => addHost(h.mac, h.name)}>
                <span class="sr-radio" />{h.name || h.mac}<span class="sr-pick-meta">{h.ip} · {h.mac}</span>
              </button>
            )) : <span class="sr-muted sr-small">Роутер не видит устройств (нет аренд DHCP).</span>}
          </div>
          <div style={{ marginTop: 14, textAlign: 'right' }}><Btn kind="primary" onClick={() => setPick(false)}>Готово</Btn></div>
        </Modal>
      )}
    </Block>
  )
}

/* ── Куда ────────────────────────────────────────────────────────────────── */
function Where({ rule, route }: { rule: Obj; index: number; route: RouteCtl }) {
  const st = useStore()
  const w = canWrite()
  const spec = st.draft
  const { rt, put, tagsInCore } = route
  const conns = connections(spec)
  const cur = str(rule.out)
  const incomplete = ((rt.mode === 'fast' || rt.mode === 'manual') && !rt.members.length) || (rt.mode === 'bal' && rt.members.length < 2)
  const toggle = (n: string) => {
    const on = rt.members.includes(n)
    const members = on ? rt.members.filter((x) => x !== n) : [...rt.members, n]
    const weights = rt.mode === 'bal' ? members.map((m) => rt.weights[rt.members.indexOf(m)] ?? 1) : []
    put({ ...rt, members, weights })
  }
  const candidates = conns.filter(([, o]) => rt.mode !== 'fast' || fitsLatency(o))
  const autoList = conns.filter(([n, o]) => fitsLatency(o) && matchesWords(n, o, rt.tags))
  const modes: { v: Mode; title: string; hint: string }[] = [
    { v: 'auto', title: 'Авто', hint: 'Самое быстрое из всех подходящих подключений' },
    { v: 'fast', title: 'Самый быстрый', hint: 'Самое быстрое из отмеченных' },
    { v: 'manual', title: 'Вручную', hint: 'Вы сами выбираете, через что идти' },
    { v: 'bal', title: 'Балансир', hint: 'Соединения делятся между отмеченными' },
    { v: 'direct', title: 'Напрямую', hint: 'Мимо туннелей, через провайдера' },
    { v: 'block', title: 'Блок', hint: 'Соединения не пропускаются' },
  ]
  const choose = (v: Mode) => {
    const fits = (n: string) => isLocation(n) || conns.some(([c, o]) => c === n && (v !== 'fast' || fitsLatency(o)))
    let members = ['fast', 'bal', 'manual'].includes(v) ? rt.members.filter(fits) : rt.members
    // Из «Напрямую» или «Блок» вариантов нет: без отметки правило не изменится и «Сохранить» не появится.
    if (['fast', 'manual'].includes(v) && !members.length && fits(cur)) members = [cur]
    put({ ...rt, mode: v, members })
  }
  return (
    <Block title="Куда — через что пустить">
      <div class="sr-modes" role="radiogroup" aria-label="Куда">
        {modes.map((m) => (
          <button type="button" role="radio" key={m.v} aria-checked={rt.mode === m.v} disabled={!w} class={`sr-mode${rt.mode === m.v ? ' on' : ''}`} onClick={() => choose(m.v)}>
            <span class="sr-radio" aria-hidden="true" />
            <span class="sr-mode-title">{m.title}</span>
            <span class="sr-mode-hint">{m.hint}</span>
          </button>
        ))}
      </div>

      {incomplete && <p class="sr-small sr-state warn" style={{ marginTop: 8 }}>{rt.mode === 'bal' ? 'Отметьте ниже хотя бы два подключения — пока правило ведёт туда же, куда и раньше.' : 'Отметьте ниже хотя бы одно подключение — пока правило ведёт туда же, куда и раньше.'}</p>}

      {rt.mode === 'auto' && <div class="sr-form sr-mode-body">
        <p class="sr-small sr-sec">Роутер берёт самое быстрое и переключается сам, если оно упало.</p>
        <div class="sr-form-2">
          <Countries label="Только эти страны" hint="Пусто — любые. Страну знают узлы подписок" value={rt.only} other={rt.exclude} disabled={!w} onChange={(v) => put({ ...rt, only: v })} />
          <Countries label="Кроме стран" hint="Интерфейсы и WG без страны не исключаются" value={rt.exclude} other={rt.only} disabled={!w} onChange={(v) => put({ ...rt, exclude: v })} />
        </div>
        <Words label="Только подключения со словами" value={rt.tags} disabled={!w} placeholder="Мобильный, LTE…"
          hint={tagsInCore ? 'Ищется в названии и тегах подключения. Пусто — все' : 'Ищется в названии подключения. Слова сохранятся с обновлением ядра роутера'}
          onChange={(v) => put({ ...rt, tags: v })} />
        <AutoFit list={autoList} group={isGenerated(cur) && cur.startsWith('auto_') ? cur : ''} only={rt.only} exclude={rt.exclude} />
      </div>}

      {(rt.mode === 'fast' || rt.mode === 'bal' || rt.mode === 'manual') && <div class="sr-mode-body">
        <p class="sr-small sr-sec" style={{ marginBottom: 8 }}>{rt.mode === 'fast'
          ? 'Отметьте варианты — роутер возьмёт самый быстрый живой и переключится сам. Один вариант — трафик пойдёт ровно через него.'
          : rt.mode === 'manual' ? 'Отметьте, между чем выбирать. Первый отмеченный — с него начнём; переключаете вы сами в блоке «Сейчас» ниже.'
          : 'Отметьте два и больше — новые соединения разойдутся между ними. Подписки, WG, группы — всё вместе.'}</p>
        <div class="sr-pick">
          {candidates.map(([name, o]) => {
            const on = rt.members.includes(name)
            const os = outState(name, o, st.live)
            const i = rt.members.indexOf(name)
            const xsl = XS_LOCATIONS && str(o.kind) === 'xsteer'
            const sub = (str(o.kind) === 'tunnel' && !!str(o.subscription)) || xsl
            // Отмеченные узлы подписки — тоже члены правила, хотя галочка у самой подписки пуста:
            // показываем это прямо в строке (полугалочка и число), иначе кажется, что выбрано другое.
            const locs = sub ? locsOf(spec, name, rt.members) : 0
            const part = !on && locs > 0
            return (
              <Fragment key={name}>
              <div class={`sr-pick-row${on ? ' on' : part ? ' part' : ''}`}>
                <button type="button" role="checkbox" aria-checked={on ? true : part ? 'mixed' : false} disabled={!w} onClick={() => toggle(name)}>
                  <span class="sr-tick" aria-hidden="true">{on ? <Icon name="check" size={13} /> : part ? <span class="sr-tick-part" /> : null}</span>
                  <span>{outTitle(name, o)}{sub && <span class={`sr-small sr-any${part ? '' : ' sr-muted'}`}>{locs ? `в правиле ${locs} ${xsl ? (locs === 1 ? 'локация' : 'локаций') : (locs === 1 ? 'узел' : locs < 5 ? 'узла' : 'узлов')} из «${outTitle(name, o)}»` : xsl ? 'как в подписке' : 'вся подписка'}</span>}</span><span class="sr-badge">{kindLabel(o)}</span>
                  <span class="sr-pick-meta"><State tone={os.tone} text={os.text} /></span>
                </button>
                {part && w && <Btn sm kind="ghost" onClick={() => put({ ...rt, members: rt.members.filter((m) => !(isLocation(m) && locBase(spec, spec?.outputs?.[m]) === name)), weights: [] })}>Убрать узлы</Btn>}
                {rt.mode === 'bal' && on && rt.members.length > 1 && (
                  <span class="sr-stepper sr-weight" title="Доля новых соединений">
                    <button type="button" aria-label="Меньше" disabled={!w || (rt.weights[i] ?? 1) <= 1} onClick={() => { const ww = rt.members.map((_, j) => rt.weights[j] ?? 1); ww[i] = Math.max(1, ww[i] - 1); put({ ...rt, weights: ww }) }}>−</button>
                    <b>×{rt.weights[i] ?? 1}</b>
                    <button type="button" aria-label="Больше" disabled={!w || (rt.weights[i] ?? 1) >= 100} onClick={() => { const ww = rt.members.map((_, j) => rt.weights[j] ?? 1); ww[i] = Math.min(100, ww[i] + 1); put({ ...rt, weights: ww }) }}>+</button>
                  </span>
                )}
              </div>
              </Fragment>
            )
          })}
          {!candidates.length && <span class="sr-muted sr-small">Нет подходящих подключений. Добавьте его на доске.</span>}
        </div>
        {rt.mode === 'bal' && <Group label="Как делить">
          <Seg full value={rt.by} disabled={!w} onChange={(v) => put({ ...rt, by: v })}
            options={[{ v: 'connection', label: 'Каждое соединение' }, { v: 'site', label: 'Сайт целиком' }, { v: 'site_client', label: 'Сайт у устройства' }]} />
        </Group>}
      </div>}

      {isGenerated(cur) && (rt.mode === 'auto' || rt.mode === 'fast' || rt.mode === 'manual') && <LivePick group={cur} manual={rt.mode === 'manual'} />}
      {cur && !isGenerated(cur) && outState(cur, spec?.outputs?.[cur], st.live).tone === 'bad' && <p class="sr-callout" style={{ marginTop: 10 }}>Это подключение сейчас не отвечает — трафик правила не пойдёт, пока оно не поднимется.</p>}
    </Block>
  )
}

const locsOf = (spec: Spec | null, base: string, members: string[]) =>
  members.filter((m) => isLocation(m) && locBase(spec, spec?.outputs?.[m]) === base).length

const VARIANTS_FOLD = 24

/** Варианты подписки — блок во всю ширину под колонками: отметить конкретные узлы вместо подписки целиком. */
function Variants({ base, o, members, disabled, onToggle }: { base: string; o: Obj; members: string[]; disabled: boolean; onToggle: (node: string | number) => void }) {
  const st = useStore()
  const picked = locsOf(st.draft, base, members)
  const [q, setQ] = useState('')
  const [cc, setCc] = useState('')
  const [all, setAll] = useState(false)
  const [pings, setPings] = useState<Record<number, NodePingResult>>({})
  const [pingBusy, setPingBusy] = useState(false)
  const runPing = async () => {
    if (pingBusy) return
    setPingBusy(true)
    try {
      const r = await rpc.nodePing(base)
      const map: Record<number, NodePingResult> = {}
      for (const item of r.results ?? []) map[item.index] = { ok: item.ok, rtt_ms: item.rtt_ms, method: item.method }
      setPings(map)
    } catch { /* позже */ }
    setPingBusy(false)
  }
  const hasPings = Object.keys(pings).length > 0
  const pending = !!st.files[str(o.subscription) || `sub/${base}`]
  const list = useNodes(base, !pending)
  const byName = (st.live?.status?.features ?? []).includes('node_names')
  const n = variantCount(list)
  const label = (x: { name: string; index: number }) => x.name || `Узел ${x.index + 1}`
  const nodes = (list?.nodes ?? []).filter((x) => !x.excluded).map((x) => ({ x, f: splitFlag(label(x), x.cc) }))
  const countries = [...nodes.reduce((m, { f }) => f.cc ? m.set(f.cc, (m.get(f.cc) ?? 0) + 1) : m, new Map<string, number>())].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
  const keyOf = (x: { name: string; index: number }) => byName ? x.name : x.index
  const isOn = (x: { name: string; index: number }) => members.includes(locName(o, keyOf(x)))
  const rawFound = nodes.filter(({ x, f }) => (!cc || f.cc === cc) && (!q || (label(x) + ' ' + f.cc).toLowerCase().includes(q.toLowerCase())))
  const found = hasPings ? [...rawFound].sort((a, b) => {
    const pa = pings[a.x.index], pb = pings[b.x.index]
    const sa = pa?.ok && pa.rtt_ms != null ? pa.rtt_ms : pa ? 99998 : 99999
    const sb = pb?.ok && pb.rtt_ms != null ? pb.rtt_ms : pb ? 99998 : 99999
    return sa - sb || a.x.index - b.x.index
  }) : rawFound
  const folded = !all && !q && !cc && found.length > VARIANTS_FOLD
  const shown = folded ? found.filter(({ x }, i) => i < VARIANTS_FOLD || isOn(x)) : found
  const note = <>{picked ? `Отмечено ${picked}` : 'Можно отметить конкретные'}{n !== null ? ` из ${variantsText(n)}` : ''} · без отметок правило берёт подписку целиком</>
  if (list?.ok !== false && n !== null && n <= 1) return null
  return (
    <Block class="sr-variants" title={<>Узлы подписки {outTitle(base, o)}</>} note={note}>
      {pending ? <p class="sr-small sr-muted">Подписка скачается при применении — потом здесь появятся её варианты.</p>
        : !hasMethod('nodes') ? <p class="sr-small sr-muted">Список вариантов появится с обновлением панели на роутере.</p>
        : !list ? <p class="sr-small sr-muted">Загружаю варианты…</p>
        : list.ok === false ? <p class="sr-small sr-muted">{list.code === 'no_subscription' ? 'Подписка ещё не скачана — нажмите «Сохранить и применить».' : list.message}</p>
        : <>
          <div class="sr-variants-tools">
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
              <input aria-label="Найти узел" class="sr-nodes-q" style={{ flex: 1, minWidth: 160 }} value={q} placeholder="Найти: страна, слово…" onInput={(e) => setQ((e.target as HTMLInputElement).value)} />
              {hasMethod('node_ping') && (
                <Btn sm kind="ghost" disabled={pingBusy} onClick={() => void runPing()}>
                  {pingBusy ? <Spin size={13} decorative /> : <Icon name="refresh" size={14} />}
                  TCP-ping
                </Btn>
              )}
            </div>
            {countries.length > 1 && <div class="sr-cat-bar" role="group" aria-label="Страна">
              <button type="button" aria-pressed={!cc} onClick={() => setCc('')}>Все</button>
              {countries.map(([c, k]) => (
                <button type="button" key={c} aria-pressed={cc === c} onClick={() => setCc(cc === c ? '' : c)}>
                  <span class="sr-flag" aria-hidden="true">{flagOf(c)}</span>{c}<span class="sr-muted"> {k}</span>
                </button>
              ))}
            </div>}
          </div>
          {!byName && <p class="sr-small sr-muted" style={{ marginBottom: 8 }}>Ядро роутера помнит узлы по номеру: после обновления подписки выбор может съехать.</p>}
          <div class="sr-pick sr-variants-grid">
            {shown.map(({ x, f }) => {
              const on = isOn(x)
              const p = pings[x.index]
              return (
                <div key={x.index} class={`sr-pick-row${on ? ' on' : ''}`}>
                  <button type="button" role="checkbox" aria-checked={on} disabled={disabled} onClick={() => onToggle(keyOf(x))} title={label(x)}>
                    <span class="sr-tick" aria-hidden="true">{on && <Icon name="check" size={13} />}</span>
                    <span class="sr-flag" aria-hidden="true">{flagOf(f.cc)}</span>
                    <span class={`sr-variant-name${x.name ? '' : ' sr-muted'}`}>{f.name}</span>
                    {p && <span class={`sr-rtt ${rttTone(p.rtt_ms, p.ok)}`} title="До сервера узла: узлы подписки по отдельности через туннель не проверить">{p.ok && p.rtt_ms != null ? `${p.rtt_ms} мс` : 'таймаут'}</span>}
                    {x.type && <span class="sr-pick-meta sr-small sr-muted">{x.type}</span>}
                  </button>
                </div>
              )
            })}
          </div>
          {!found.length && <p class="sr-muted sr-small">Ничего не нашлось.</p>}
          {folded && <button type="button" class="sr-more-row" onClick={() => setAll(true)}><Icon name="down" size={14} />Показать все {found.length}</button>}
        </>}
    </Block>
  )
}

/** Локации подключения xsteer: страны нод каталога. Россия не предлагается: через неё подписка идёт сама,
 *  когда прямой путь к нодам закрыт. Нода без страны — по названию. */
function XsLocations({ base, o, members, disabled, onToggle }: { base: string; o: Obj; members: string[]; disabled: boolean; onToggle: (node: string) => void }) {
  const st = useStore()
  const [nodes, setNodes] = useState<XsNode[] | null>(null)
  const [err, setErr] = useState('')
  const can = hasMethod('xsteer_nodes')
  useEffect(() => {
    if (can) rpc.xsNodes(base).then((r) => setNodes(r.nodes), (e) => setErr(e instanceof RpcError ? e.message : 'Каталог нод недоступен.'))
  }, [base])
  const picked = locsOf(st.draft, base, members)
  const countries = [...new Set((nodes ?? []).map((n) => n.country).filter((c) => c && c !== 'RU'))].sort((a, b) => countryName(a).localeCompare(countryName(b), 'ru'))
  const loose = (nodes ?? []).filter((n) => n.name && !n.country)
  const row = (key: string, label: ComponentChildren) => {
    const on = members.includes(locName(o, key, base))
    return <div key={key} class={`sr-pick-row${on ? ' on' : ''}`}>
      <button type="button" role="checkbox" aria-checked={on} disabled={disabled} onClick={() => onToggle(key)}>
        <span class="sr-tick" aria-hidden="true">{on && <Icon name="check" size={13} />}</span>{label}
      </button>
    </div>
  }
  return (
    <Block class="sr-variants" title={<>Локации {outTitle(base, o)}</>}
      note={picked ? `Отмечено ${picked} · каждая локация — своё соединение с нодой` : 'Без отметок правило идёт через выход, выбранный в подписке'}>
      {!can ? <p class="sr-small sr-muted">Локации появятся с обновлением панели на роутере.</p>
        : err ? <p class="sr-small sr-muted">{err}</p>
        : !nodes ? <p class="sr-small sr-muted">Загружаю локации…</p>
        : <>
          <p class="sr-small sr-muted" style={{ marginBottom: 8 }}>Россия здесь не предлагается: через неё подписка идёт сама, когда прямой путь к нодам закрыт.</p>
          <div class="sr-pick sr-variants-grid">
            {countries.map((c) => row(c, <><span class="sr-flag" aria-hidden="true">{flagOf(c)}</span><span class="sr-variant-name">{countryName(c)}</span></>))}
            {loose.map((n) => row(n.name, <span class="sr-variant-name">{n.display || n.name}</span>))}
          </div>
          {!countries.length && !loose.length && <p class="sr-small sr-muted">В каталоге нет нод с выходом вне России.</p>}
          {loose.length > 0 && <p class="sr-small sr-muted" style={{ marginTop: 8 }}>У части нод не указана страна. Задайте её в панели нод xsteer — здесь появится страна вместо имени ноды.</p>}
        </>}
    </Block>
  )
}

/** Кандидаты «Авто»: страна выхода каждого и берёт ли его роутер — чтобы фильтр стран не гасил правило молча. */
function AutoFit({ list, group, only, exclude }: { list: [string, Obj][]; group: string; only: string[]; exclude: string[] }) {
  const st = useStore()
  const g = group ? (st.live?.status?.outputs?.[group] as Obj | undefined)?.group as Obj | undefined : undefined
  const coreCc = ((g?.countries as Obj | undefined)?.members ?? {}) as Record<string, string>
  const skipped = new Set(arr((g?.countries as Obj | undefined)?.skipped))
  const rows = list.map(([n, o]) => {
    const cc = coreCc[n] || exitsOf(n, st.live)[0]?.cc || ''
    const fits = g ? !skipped.has(n) : (!only.length || (!!cc && only.includes(cc))) && !(cc && exclude.includes(cc))
    const seenOnly = !coreCc[n] && !!cc
    return { n, o, cc, fits, seenOnly }
  })
  const ok = rows.filter((r) => r.fits).length
  const blindFit = g && rows.some((r) => !r.fits && r.seenOnly && (!only.length || only.includes(r.cc)) && !exclude.includes(r.cc))
  return (
    <div class="sr-autofit">
      <p class="sr-small sr-sec">Подходит сейчас: {ok} из {rows.length}</p>
      <div class="sr-chips">{rows.map((r) => (
        <span key={r.n} class={`sr-chip${r.fits ? '' : ' off'}`} title={r.fits ? 'Роутер берёт' : 'Роутер не берёт: страна не подходит или неизвестна'}>
          <Dot tone={r.fits ? 'ok' : 'idle'} label={r.fits ? 'подходит' : undefined} />{outTitle(r.n, r.o)}{r.cc ? <span class="sr-muted"> {r.cc}</span> : null}
        </span>))}
      </div>
      {(only.length > 0 || exclude.length > 0) && ok === 0 && <p class="sr-callout" style={{ marginTop: 8 }}>{blindFit
        ? 'Подключения с подходящей страной есть, но ядро роутера пока знает страну только у узлов подписок — измеренную страну выхода (wan, WARP) оно в фильтре не учитывает. Уберите фильтр стран, пока не обновится ядро.'
        : 'Ни одно подключение сейчас не выходит в нужную страну — трафик правила не пойдёт. Уберите фильтр стран или выберите узлы этой страны в подписке.'}</p>}
    </div>
  )
}

/** Живой выбор группы: кто сейчас несёт трафик, задержки; закрепить член вручную или вернуть автовыбор (как Clash). */
function LivePick({ group, manual }: { group: string; manual?: boolean }) {
  const st = useStore()
  const g = (st.live?.status?.outputs?.[group] as Obj | undefined)?.group as Obj | undefined
  const [busy, setBusy] = useState('')
  const [err, setErr] = useState('')
  if (!g) return <p class="sr-small sr-muted" style={{ marginTop: 10 }}>После «Сохранить и применить» здесь будет видно, какое подключение выбрано, и его можно будет закрепить.</p>
  const can = hasMethod('select') && canWrite() && (st.live?.status?.features ?? []).includes('group_pin')
  const alive = new Set(arr(g.alive))
  const lat = (g.latency ?? {}) as Record<string, number>
  const sel = str(g.selected)
  const pinned = str(g.pinned)
  const pick = async (m: string | null) => {
    setBusy(m ?? 'auto'); setErr('')
    try { await rpc.select(group, m) } catch (e) { setErr(errText(e)) }
    setBusy('')
  }
  return (
    <div class="sr-livepick">
      <div class="sr-livepick-head"><span>Сейчас</span>{manual ? <span class="sr-muted sr-small">выбираете вы</span> : pinned
        ? <><span class="sr-badge">закреплено вручную</span>{can && <Btn sm kind="ghost" disabled={!!busy} onClick={() => void pick(null)}>Вернуть авто</Btn>}</>
        : <span class="sr-muted sr-small">выбирает роутер</span>}</div>
      {arr(g.members).map((m) => (
        <div key={m} class={`sr-livepick-row${m === sel ? ' on' : ''}`}>
          <Dot tone={alive.has(m) ? 'ok' : 'bad'} label={alive.has(m) ? 'отвечает' : 'не отвечает'} />
          <span class="sr-livepick-name">{outTitle(m, st.draft?.outputs?.[m])}</span>
          <span class="sr-muted sr-small">{lat[m] != null ? `${lat[m]} мс` : alive.has(m) ? '' : 'не отвечает'}</span>
          {m === sel ? <span class="sr-badge">{manual ? 'выбрано' : pinned === m ? 'закреплён' : 'сейчас'}</span>
            : can && <Btn sm kind="ghost" disabled={!!busy || (!manual && !alive.has(m))} onClick={() => void pick(m)}>{busy === m ? '…' : manual ? 'Выбрать' : 'Закрепить'}</Btn>}
        </div>
      ))}
      {(!hasMethod('select') || !(st.live?.status?.features ?? []).includes('group_pin')) && <p class="sr-small sr-muted">Ручное переключение появится с обновлением панели и ядра роутера.</p>}
      {err && <p class="sr-small sr-state bad">{err}</p>}
    </div>
  )
}

/* ── Расширенное ─────────────────────────────────────────────────────────── */
function Advanced({ rule, index }: { rule: Obj; index: number }) {
  const st = useStore()
  const w = canWrite()
  const set = (k: string, v: unknown) => edit((d) => { const r = d.rules![index]; if (v === undefined || v === '') delete r[k]; else r[k] = v as never })
  const ups = Object.keys((st.draft?.dns?.upstreams as Obj | undefined) ?? {})
  const dns = typeof rule.dns === 'string' ? rule.dns : ''
  const [inline, setInline] = useState(!!rule.dns && typeof rule.dns === 'object')
  // Ядро пока не умеет отдельную политику торрентов для правил со списками каталога (srs).
  const srs = arr(rule.to).some((n) => !!(st.draft?.lists?.[n] as Obj | undefined)?.srs)
  // DNS ноды (xdns): у выхода xsteer с подпиской по сервисам его ставит панель при применении,
  // у остальных выходов xsteer его можно выбрать — порт панель поправит сама.
  const xdns = !!rule.dns && typeof rule.dns === 'object' && /^udp:\/\/127\.0\.0\.1:535[45]\d$/.test(str((rule.dns as Obj).url))
  const xsOut = (st.draft?.outputs?.[str(rule.out)] as Obj | undefined)?.kind === 'xsteer'
  return (
    <Block>
      <details class="sr-details">
        <summary><Icon name="chevron" size={16} />Расширенное <span class="sr-muted sr-small">— торренты, QUIC, IPv6, DNS, область</span></summary>
        <div class="sr-form" style={{ marginTop: 14 }}>
          <div class="sr-form-2">
            <Field label="Торренты" hint={srs && !rule.torrent ? 'Недоступно со списками каталога: ядро пока различает торренты только в своих списках и в «Весь трафик»' : 'Что делать с BitTorrent этого правила'}>
              <Select disabled={!w || (srs && !rule.torrent)} value={str(rule.torrent)} onChange={(e) => set('torrent', (e.target as HTMLSelectElement).value)}>
                <option value="">как весь трафик правила</option><option value="direct">напрямую</option><option value="block">блокировать</option>
              </Select>
            </Field>
            <Field label="QUIC (HTTP/3)" hint="Блок заставляет браузер перейти на TCP">
              <Select disabled={!w} value={str(rule.quic)} onChange={(e) => set('quic', (e.target as HTMLSelectElement).value)}>
                <option value="">пропускать</option><option value="block">блокировать</option>
              </Select>
            </Field>
            <Field label="Семейство IP">
              <Select disabled={!w} value={str(rule.family)} onChange={(e) => set('family', (e.target as HTMLSelectElement).value ? Number((e.target as HTMLSelectElement).value) : undefined)}>
                <option value="">IPv4 и IPv6</option><option value="4">только IPv4</option><option value="6">только IPv6</option>
              </Select>
            </Field>
            <Field label="Если семейства нет у выхода">
              <Select disabled={!w} value={str(rule.on_family_unavailable)} onChange={(e) => set('on_family_unavailable', (e.target as HTMLSelectElement).value)}>
                <option value="">по умолчанию</option><option value="drop">не пускать</option><option value="direct">напрямую</option>
              </Select>
            </Field>
            <Field label="Режим доменов" hint="Пусто — общий режим со страницы DNS">
              <Select disabled={!w} value={str(rule.resolve)} onChange={(e) => set('resolve', (e.target as HTMLSelectElement).value)}>
                <option value="">как в DNS</option><option value="fakeip">точнее по доменам (fake-IP)</option><option value="realip">настоящие адреса (real-IP)</option>
              </Select>
            </Field>
            <Field label="Область" hint="«Устройство» — весь трафик выбранных устройств мимо остальных правил">
              <Select disabled={!w} value={str(rule.scope)} onChange={(e) => set('scope', (e.target as HTMLSelectElement).value)}>
                <option value="">обычная</option><option value="device">устройство</option>
              </Select>
            </Field>
          </div>
          <Field label="DNS для имён этого правила" hint={xsOut ? 'DNS ноды xsteer отвечает так, как видит сеть ноды. Подписке с сервисами он нужен обязательно: панель ставит его сама' : undefined}>
            <Select disabled={!w} value={xdns ? '__xdns' : inline ? '__inline' : dns} onChange={(e) => {
              const v = (e.target as HTMLSelectElement).value
              if (v === '__inline') setInline(true)
              else if (v === '__xdns') { setInline(false); set('dns', { url: 'udp://127.0.0.1:53540' }) }
              else { setInline(false); set('dns', v) }
            }}>
              <option value="">общий (страница DNS)</option>
              {(xsOut || xdns) && <option value="__xdns">DNS ноды xsteer</option>}
              {ups.map((u) => <option key={u} value={u}>{u}</option>)}
              <option value="__inline">свой сервер только для этого правила</option>
            </Select>
          </Field>
          {inline && !xdns && <InlineDns index={index} dns={rule.dns && typeof rule.dns === 'object' ? rule.dns as Obj : null} />}
        </div>
      </details>
    </Block>
  )
}

/* DNS-сервер, вписанный прямо в правило: { url, out, ips }. В спеку попадает, когда адрес верный. */
const DNS_URL = /^(https|tls|quic|h3|tcp|udp):\/\/\S+$|^\d{1,3}(\.\d{1,3}){3}$/
function InlineDns({ index, dns }: { index: number; dns: Obj | null }) {
  const st = useStore(), w = canWrite()
  const [url, setUrl] = useState(str(dns?.url))
  const ips = arr(dns?.ips)
  const conns = Object.entries(st.draft?.outputs ?? {}).filter(([n, o]) => isConnection(o) && !isGenerated(n))
  const put = (patch: Obj) => edit((d) => {
    const r = d.rules![index]; const cur: Obj = r.dns && typeof r.dns === 'object' ? { ...(r.dns as Obj) } : {}
    for (const [k, v] of Object.entries(patch)) if (v === undefined || v === '' || (Array.isArray(v) && !v.length)) delete cur[k]; else cur[k] = v
    if (cur.url) r.dns = cur; else delete r.dns
  })
  const enc = !/^(udp|tcp):|^\d/.test(url)
  const needBoot = enc && DNS_URL.test(url) && !ips.length && !arr(dns?.bootstrap).length && !arr(st.draft?.dns?.bootstrap).length
  return (
    <div class="sr-form sr-inline-dns">
      <Field label="Адрес сервера" hint="https://, tls://, quic://, h3://, udp:// или IP">
        <input class="sr-mono" disabled={!w} value={url} placeholder="https://dns.example/dns-query" onInput={(e) => { const v = e.currentTarget.value.trim(); setUrl(v); if (DNS_URL.test(v)) put({ url: v }) }} />
      </Field>
      {url && !DNS_URL.test(url) && <p class="sr-small sr-callout bad">Не похоже на адрес DNS-сервера</p>}
      <div class="sr-form-2">
        <Field label="Каким путём ходить">
          <Select disabled={!w || !dns} value={str(dns?.out)} onChange={(e) => put({ out: (e.target as HTMLSelectElement).value })}>
            <option value="">напрямую</option>{conns.map(([n]) => <option key={n} value={n}>через {n}</option>)}
          </Select>
        </Field>
        {enc && <Field label="IP сервера" hint="Тогда bootstrap не нужен">
          <ListText class="sr-mono" disabled={!w || !dns} value={ips} placeholder="1.1.1.1" onChange={(v) => put({ ips: v ?? [] })} />
        </Field>}
      </div>
      {needBoot && <p class="sr-small sr-callout bad">Укажите IP сервера или общий Bootstrap DNS на странице DNS — иначе steer не узнает адрес сервера.</p>}
    </div>
  )
}

/* ── Что перенаправляем: чипы, плитки ZM, свой список, по URL ─────────────── */
function What({ rule, index }: { rule: Obj; index: number }) {
  const st = useStore()
  const w = canWrite()
  const spec = st.draft!
  const catalog = useMemo(() => catalogServices(st.catalog), [st.catalog])
  /* Подключение из подписки xsteer с сервисами: нода пропустит только их, поэтому и выбирать даём только их. */
  const only = useSubServices(spec, str(rule.out))
  const ok = useMemo(() => (only ? allowedSvc(only, st.catalog) : null), [only, st.catalog])
  const svcs = useMemo(() => (ok ? catalog.filter(ok) : catalog), [catalog, ok])
  const to = arr(rule.to)
  const all = to.includes('all')
  const onSvc = (s: Svc) => to.some((t) => serviceOfList(t, spec.lists?.[t], catalog)?.id === s.id)
  const [cat, setCat] = useState('all')
  const [q, setQ] = useState('')
  const [showAll, setShowAll] = useState(false)
  const [find, setFind] = useState(false)
  const [open, setOpen] = useState<string | null>(null)
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); setFind(true) } }
    window.addEventListener('keydown', k); return () => window.removeEventListener('keydown', k)
  }, [])

  const toggle = (s: Svc) => {
    if (onSvc(s)) {
      edit((d) => {
        const r = d.rules![index]
        r.to = arr(r.to).filter((t) => serviceOfList(t, d.lists?.[t], catalog)?.id !== s.id)
        cleanupLists(d)
      })
      return
    }
    const e = s.entry!
    const name = listNameFor(s)
    edit((d) => {
      d.lists ??= {}
      if (!d.lists[name]) d.lists[name] = listObjFor(e)
      const r = d.rules![index]
      r.to = [...arr(r.to).filter((t) => t !== 'all'), name]
    })
    if (!e.present && e.url) addFile({ path: 'lists/' + e.file, url: e.url })
  }
  const remove = (t: string) => edit((d) => { const r = d.rules![index]; r.to = arr(r.to).filter((x) => x !== t); cleanupLists(d) })

  const filtered = svcs.filter((s) => (cat === 'all' || s.category === cat) && (!q || s.name.toLowerCase().includes(q.toLowerCase())))
  const sorted = [...filtered.filter(onSvc), ...filtered.filter((s) => !onSvc(s))]
  const visible = showAll || q || cat !== 'all' ? sorted : sorted.slice(0, 16)
  const cats = CATEGORIES.filter((c) => svcs.some((s) => s.category === c.id))

  /* «Весь трафик» — отдельный режим, а не ещё один чип: выбор сервисов запоминается и возвращается. */
  const saved = useRef<string[]>([])
  const setMode = (v: string) => {
    if (v === 'all' && !all) { saved.current = to; edit((d) => { d.rules![index].to = ['all'] }) }
    // Выбор в памяти страницы пропадает при перезагрузке, а списки в спеке остаются: тогда возвращаем
    // те, что не нужны ни одному правилу. Раньше правило возвращалось пустым, и свои сайты терялись.
    if (v === 'some' && all) edit((d) => { d.rules![index].to = saved.current.length ? saved.current.filter((t) => t !== 'all') : orphanLists(d) })
  }
  const orphans = spec ? orphanLists(spec) : []
  const adopt = (t: string) => edit((d) => { const r = d.rules![index]; r.to = [...arr(r.to).filter((x) => x !== 'all'), t] })
  const drop = (t: string) => edit((d) => { delete d.lists?.[t] })
  const picked = to.filter((t) => t !== 'all')

  return (
    <div class="sr-stack">
      <Block title="Что перенаправляем" note={all ? 'Весь трафик выбранных устройств' : picked.length ? `выбрано: ${picked.length}` : undefined}
        actions={!all && <Btn sm icon="search" onClick={() => setFind(true)}>Найти сайт или IP <span class="sr-kbd">Ctrl+K</span></Btn>}>
        <Seg full value={all ? 'all' : 'some'} disabled={!w} onChange={setMode}
          options={[{ v: 'some', label: 'Выбранные сервисы и сайты' }, { v: 'all', label: 'Весь трафик' }]} />
        {only && <p role="note" class="sr-small sr-callout" style={{ marginTop: 12 }}>
          Подписка этого подключения выходит только к сервисам: {only.map((s) => s.name).join(', ')}. Остальное нода xsteer не пропустит, поэтому в каталоге ниже только они.
        </p>}
        {all ? (
          <p class="sr-small sr-sec" style={{ marginTop: 12 }}>Всё, что идёт от устройств этого правила, уходит в выбранное подключение. Сервисы не нужны.</p>
        ) : <>
          <div class="sr-chips" style={{ margin: '12px 0 14px' }}>
            {picked.map((t) => {
              const l = listLabel(t, spec, catalog); const svc = serviceOfList(t, spec.lists?.[t], catalog)
              const blocked = !!ok && !(svc && ok(svc))
              return <span class={'sr-chip' + (blocked ? ' sr-chip-bad' : '')} key={t} title={blocked ? 'Подписка не пропускает этот адрес' : undefined}>
                <SvcIco sm color={l.color} mark={l.mark} />
                {hasContent(spec.lists?.[t]) ? <button type="button" class="sr-chip-label" title={`Состав списка «${l.label}»`} onClick={() => setOpen(t)}>{l.label}</button> : <span class="sr-chip-text" title={l.label}>{l.label}</span>}
                {blocked && <span class="sr-small"> · нода не пропустит</span>}
                {w && <button type="button" aria-label={`Убрать ${l.label}`} onClick={() => remove(t)}><Icon name="x" size={12} /></button>}
              </span>
            })}
            {!picked.length && <span class="sr-muted sr-small">Пока ничего — отметьте сервисы ниже или добавьте свои сайты.</span>}
          </div>
          {w && orphans.length > 0 && <div class="sr-callout sr-small" role="note" style={{ margin: '0 0 14px' }}>
            <div style={{ marginBottom: 8 }}>Эти списки есть на роутере, но не входят ни в одно правило, поэтому не работают:</div>
            <div class="sr-chips">{orphans.map((t) => {
              const l = listLabel(t, spec, catalog)
              return <span class="sr-chip" key={t}><SvcIco sm color={l.color} mark={l.mark} />{hasContent(spec.lists?.[t]) ? <button type="button" class="sr-chip-label" title={`Состав списка «${l.label}»`} onClick={() => setOpen(t)}>{l.label}</button> : <span class="sr-chip-text" title={l.label}>{l.label}</span>}
                <button type="button" class="sr-chip-label" onClick={() => adopt(t)}>В правило</button>
                <button type="button" aria-label={`Удалить список ${l.label}`} title="Удалить список" onClick={() => drop(t)}><Icon name="x" size={12} /></button></span>
            })}</div>
          </div>}

          <div class="sr-search" style={{ marginBottom: 10 }}><Icon name="search" size={16} /><input aria-label="Фильтр сервисов" value={q} placeholder={`Фильтр по названию — ${svcs.length} в каталоге`} onInput={(e) => setQ((e.target as HTMLInputElement).value)} /></div>
          <div class="sr-cat-bar" style={{ marginBottom: 12 }}>
            <button type="button" aria-pressed={cat === 'all'} onClick={() => setCat('all')}>Все</button>
            {cats.map((c) => <button type="button" key={c.id} aria-pressed={cat === c.id} onClick={() => setCat(c.id)}>{c.label}</button>)}
            {svcs.some((s) => s.category === 'other') && <button type="button" aria-pressed={cat === 'other'} onClick={() => setCat('other')}>Другое</button>}
          </div>
          {!st.catalog ? <p class={st.catalogError ? 'sr-state bad' : 'sr-muted sr-small'}>{st.catalogError ? `Каталог списков не загрузился: ${st.catalogError}. Обновите его в «Настройки → Списки» или проверьте доступ роутера к GitHub.` : 'Каталог списков загружается…'}</p> : (
            <div class="sr-svc-grid">
              {visible.map((s) => <SvcTile key={s.id} s={s} on={onSvc(s)} disabled={!w} onToggle={() => toggle(s)} />)}
            </div>
          )}
          {!showAll && !q && cat === 'all' && sorted.length > visible.length && (
            <div style={{ marginTop: 10 }}><Btn sm kind="ghost" onClick={() => setShowAll(true)}>Показать весь каталог ({sorted.length})</Btn></div>
          )}
        </>}
      </Block>
      {!all && <OwnList index={index} rule={rule} />}
      {find && <FindModal svcs={svcs} onSvc={onSvc} toggle={toggle} onClose={() => setFind(false)} />}
      {open && <ListEditor name={open} onClose={() => setOpen(null)} />}
    </div>
  )
}

/** Плитка сервиса: иконка · читаемое название · галочка. Вся плитка — переключатель. */
function SvcTile({ s, on, disabled, onToggle }: { s: Svc; on: boolean; disabled: boolean; onToggle: () => void }) {
  return (
    <button type="button" role="checkbox" aria-checked={on} class={`sr-svc${on ? ' on' : ''}`} disabled={disabled} title={s.qual ? `${s.name} — ${s.qual}` : s.name} onClick={onToggle}>
      <SvcIco sm color={s.color} mark={s.mark} />
      <span class="sr-svc-name">{s.name}{s.qual && <span class="sr-svc-qual"> · {s.qual}</span>}</span>
      <span class="sr-tick" aria-hidden="true">{on && <Icon name="check" size={13} />}</span>
    </button>
  )
}

function FindModal({ svcs, onSvc, toggle, onClose }: { svcs: Svc[]; onSvc: (s: Svc) => boolean; toggle: (s: Svc) => void; onClose: () => void }) {
  const [q, setQ] = useState('')
  const ref = useRef<HTMLInputElement>(null)
  useEffect(() => { ref.current?.focus() }, [])
  const needle = q.trim().toLowerCase().replace(/^https?:\/\//, '').replace(/\/.*$/, '')
  const hits = needle ? svcs.filter((s) => {
    const dom = (s.entry as unknown as { domains?: string[] })?.domains ?? []
    return s.name.toLowerCase().includes(needle) || dom.some((d) => needle === d || needle.endsWith('.' + d) || d.includes(needle))
  }) : []
  return (
    <Modal title="Найти сайт или IP" onClose={onClose}>
      <div class="sr-search"><Icon name="search" size={16} /><input aria-label="Сайт или IP" ref={ref} value={q} placeholder="discord.com, youtube или IP" onInput={(e) => setQ((e.target as HTMLInputElement).value)} /></div>
      <p class="sr-small sr-muted" style={{ margin: '10px 0' }}>{needle ? `Найдено: ${hits.length}` : 'Ищу по названию сервиса и по известным доменам каталога.'}</p>
      <div class="sr-svc-grid">
        {hits.map((s) => <SvcTile key={s.id} s={s} on={onSvc(s)} disabled={!canWrite()} onToggle={() => toggle(s)} />)}
      </div>
    </Modal>
  )
}

/** Строка своего списка — адрес или подсеть (иначе домен). */
const isIp = (l: string) => /^[0-9a-f:.]+(\/\d+)?$/i.test(l) && /[.:]/.test(l) && !/[a-z]{2,}/i.test(l.replace(/[a-f]/gi, ''))
/** Путь файла списка на роутере: от /etc/steer или абсолютный, до 255 байт, без «|» и управляющих. */
export const listPathOk = (p: string) => !!p && p.length <= 255 && !/[|\x00-\x1f]/.test(p) && !p.startsWith('dns:') && !/(^|\/)\.\.(\/|$)/.test(p)

/* Свой список и списки по URL */
function OwnList({ index, rule }: { index: number; rule: Obj }) {
  const w = canWrite()
  const [text, setText] = useState('')
  const [url, setUrl] = useState('')
  const [proto, setProto] = useState<'' | 'tcp' | 'udp'>('')
  const [portText, setPortText] = useState('')
  const [override, setOverride] = useState<number | undefined>(undefined)
  const [local, setLocal] = useState('')
  const [localKind, setLocalKind] = useState<'domains_file' | 'prefixes_file'>('domains_file')
  const ports = portsOf(portText)
  const st = useStore()
  const fakeip = (str(rule.resolve) || str(st.draft?.dns?.mode) || 'fakeip') === 'fakeip'
  const lines = text.split(/[\s,]+/).filter(Boolean)
  const mine = narrowOf({ ...(lines.length ? {} : { all: true }), ...(proto ? { proto } : {}), ...(ports.list.length ? { ports: ports.list } : {}) })
  const clash = arr(rule.to).filter((t) => t !== 'all').some((t) => narrowOf(st.draft?.lists?.[t]) !== mine) && (lines.length > 0 || !!proto || ports.list.length > 0)
  const name = `user_${safeId(str(rule.name) || `rule${index + 1}`, 'r')}`
  const addText = () => {
    const lines = text.split(/[\s,]+/).map((x) => x.trim()).filter(Boolean)
    if ((!lines.length && !ports.list.length && !proto) || ports.error) return
    const ip = lines.filter(isIp)
    const dom = lines.filter((l) => !ip.includes(l))
    edit((d) => {
      d.lists ??= {}
      const id = uniqueKey(name, d.lists)
      const l: Obj = {}
      if (dom.length) { l.domains_file = [`lists/user/${id}.lst`]; addFile({ path: `lists/user/${id}.lst`, text: dom.join('\n') + '\n' }) }
      if (ip.length) { l.prefixes_file = [`lists/user/${id}.ip.lst`]; addFile({ path: `lists/user/${id}.ip.lst`, text: ip.join('\n') + '\n' }) }
      if (!lines.length) l.all = true
      if (proto) l.proto = proto
      if (ports.list.length) l.ports = ports.list
      if (override && dom.length && !ip.length) l.override_port = override
      d.lists[id] = l
      const r = d.rules![index]; r.to = [...arr(r.to).filter((t) => t !== 'all'), id]
    })
    setText(''); setPortText(''); setProto(''); setOverride(undefined)
  }
  const addLocal = () => {
    const pth = local.trim(); if (!listPathOk(pth)) return
    const srs = /\.srs$/i.test(pth)
    edit((d) => {
      d.lists ??= {}
      const id = uniqueKey(`file_${safeId(pth.split('/').pop()!.replace(/\.(srs|lst|txt)$/i, ''), 'f')}`, d.lists)
      d.lists[id] = srs ? { srs: [pth] } : { [localKind]: [pth] }
      const r = d.rules![index]; r.to = [...arr(r.to).filter((t) => t !== 'all'), id]
    })
    setLocal('')
  }
  const addUrl = () => {
    const u = url.trim()
    if (!/^https:\/\/\S+$/.test(u)) return
    const srs = /\.srs(\?|$)/.test(u)
    edit((d) => {
      d.lists ??= {}
      const id = uniqueKey(`url_${safeId(u.split('/').pop()!.replace(/\.(srs|lst|txt)$/, ''), 'u')}`, d.lists)
      const path = `lists/url/${id}${srs ? '.srs' : '.lst'}`
      d.lists[id] = srs ? { srs: [path] } : { domains_file: [path] }
      addFile({ path, url: u })
      const r = d.rules![index]; r.to = [...arr(r.to).filter((t) => t !== 'all'), id]
    })
    setUrl('')
  }
  return (
    <Block title="Свой список">
      <details class="sr-details">
        <summary><Icon name="chevron" size={16} />Свои домены, адреса и порты</summary>
        <div class="sr-form" style={{ marginTop: 10 }}>
          <textarea aria-label="Свои домены, адреса и порты" rows={5} disabled={!w} value={text} placeholder={'example.com\nchat.example.org\n203.0.113.0/24'} onInput={(e) => setText((e.target as HTMLTextAreaElement).value)} />
          <span class="sr-small sr-muted">Домены и подсети — по одному в строке; поддомены входят сами. Пусто — любые адреса, тогда список задают протокол и порты.</span>
          <div class="sr-form-2">
            <Group label="Протокол"><Seg full disabled={!w} value={proto} onChange={setProto} options={[{ v: '', label: 'Любой' }, { v: 'tcp', label: 'TCP' }, { v: 'udp', label: 'UDP' }]} /></Group>
            <Field label="Порты" hint="Например 443, 50000-65535. Пусто — любые"><input class="sr-mono" disabled={!w} value={portText} placeholder="любые" onInput={(e) => setPortText(e.currentTarget.value)} /></Field>
          </div>
          {fakeip && lines.length > 0 && lines.every((l) => !isIp(l)) && <Num label="Подменить порт" hint="Соединения к этим сайтам уйдут на этот порт настоящего адреса. Пусто — не менять" min={1} max={65535} placeholder="не менять" disabled={!w} value={override} onChange={setOverride} />}
          {ports.error && <p role="alert" class="sr-small sr-callout bad">{ports.error}</p>}
          {clash && <p role="alert" class="sr-small sr-callout bad">В этом правиле уже есть списки с другими портами или протоколом. Ядро не смешивает их в одном правиле — сделайте для портов отдельное правило.</p>}
          {!text.trim() && (ports.list.length > 0 || proto) && <p class="sr-small sr-callout">Без доменов и адресов правило заберёт <b>весь</b> {proto ? proto.toUpperCase() + '-' : ''}трафик{ports.list.length ? ` на порты ${ports.list.join(', ')}` : ''}.</p>}
          <div><Btn sm kind="primary" disabled={!w || (!text.trim() && !ports.list.length && !proto) || !!ports.error || clash} onClick={addText}>Добавить в правило</Btn></div>
        </div>
      </details>
      <details class="sr-details" style={{ marginTop: 8 }}>
        <summary><Icon name="chevron" size={16} />Список по ссылке</summary>
        <div class="sr-form" style={{ marginTop: 10 }}>
          <div style={{ display: 'flex', gap: 8 }}>
            <input aria-label="Ссылка на список" disabled={!w} value={url} placeholder="https://…/list.lst или …/rules.srs" onInput={(e) => setUrl((e.target as HTMLInputElement).value)} />
            <Btn sm kind="primary" disabled={!w || !/^https:\/\/\S+$/.test(url.trim())} onClick={addUrl}>Добавить</Btn>
          </div>
          <span class="sr-small sr-muted">Только https. Роутер скачает список при применении.</span>
        </div>
      </details>
      <details class="sr-details" style={{ marginTop: 8 }}>
        <summary><Icon name="chevron" size={16} />Файл на роутере</summary>
        <div class="sr-form" style={{ marginTop: 10 }}>
          <div style={{ display: 'flex', gap: 8 }}>
            <input aria-label="Файл на роутере" class="sr-mono" disabled={!w} value={local} placeholder="lists/my.srs или /etc/steer/lists/my.lst" onInput={(e) => setLocal(e.currentTarget.value)} />
            <Btn sm kind="primary" disabled={!w || !listPathOk(local.trim())} onClick={addLocal}>Добавить</Btn>
          </div>
          {!/\.srs$/i.test(local.trim()) && <Seg disabled={!w} value={localKind} onChange={setLocalKind} options={[{ v: 'domains_file', label: 'Домены' }, { v: 'prefixes_file', label: 'Адреса и подсети' }]} />}
          <span class="sr-small sr-muted">Файл, который уже лежит на роутере: .srs sing-box или текстовый список по строке. Относительный путь — от /etc/steer.</span>
        </div>
      </details>
    </Block>
  )
}

/** Порты списка: `443`, `50000-65535`; не больше 16 диапазонов, без пересечений (ядро отвергает такие). */
export function portsOf(t: string): { list: string[]; error: string } {
  const list = t.split(/[\s,]+/).map((x) => x.trim()).filter(Boolean)
  const spans: [number, number][] = []
  for (const p of list) {
    const m = /^(\d{1,5})(?:-(\d{1,5}))?$/.exec(p)
    const a = m ? Number(m[1]) : 0, b = m ? Number(m[2] ?? m[1]) : 0
    if (!m || a < 1 || b > 65535 || a > b) return { list, error: `Не порт: ${p}. Нужно число 1–65535 или диапазон 50000-65535` }
    if (spans.some(([x, y]) => a <= y && x <= b)) return { list, error: `Порты пересекаются: ${p}` }
    spans.push([a, b])
  }
  if (spans.filter(([a, b]) => a !== b).length > 16) return { list, error: 'Не больше 16 диапазонов' }
  return { list, error: '' }
}

/** Списки, на которые не ссылается ни одно правило и ничто другое в спеке (DNS, выходы). */
export function orphanLists(d: Spec): string[] {
  const used = new Set((d.rules ?? []).flatMap((r) => arr(r.to)))
  const rest = JSON.stringify({ ...d, lists: undefined, rules: undefined })
  return Object.keys(d.lists ?? {}).filter((k) => !used.has(k) && !rest.includes(JSON.stringify(k)))
}

/** Списки каталога (cat_*), на которые больше не ссылается ни одно правило, убираются из спеки. */
function cleanupLists(d: Spec) {
  const used = new Set((d.rules ?? []).flatMap((r) => arr(r.to)))
  for (const k of Object.keys(d.lists ?? {})) if (k.startsWith('cat_') && !used.has(k)) delete d.lists![k]
}
