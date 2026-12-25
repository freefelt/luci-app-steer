/* Транспорт к объекту ubus `steer-ui` (контракт — docs/rpc-v2.md). Мост даёт LuCI-загрузчик
 * (view/steer/index.js): метод → функция с объектом параметров. Вне LuCI — dev-заглушка. */

export type Json = null | boolean | number | string | Json[] | { [k: string]: Json }
export type Obj = { [k: string]: Json }
export type Spec = Obj & { version?: number; rules?: Obj[]; outputs?: Record<string, Obj>; lists?: Record<string, Obj>; clients?: Record<string, Obj>; dns?: Obj; lan?: Obj }
export type Mode = 'write' | 'readonly_splify2' | 'readonly_unverified' | 'no_core' | 'no_source' | 'migrate_zm'

export interface PluginInfo {
  id: string; version?: string; latest?: string; state?: string; why?: string | null; enabled?: boolean
  pinned?: boolean; pinned_version?: string | null; auto_update?: boolean; update?: string | null; update_security?: boolean
  bad_versions?: Record<string, string>; used_by?: string[]; yanked?: string | null; unsigned?: boolean; prev?: boolean; files_ok?: boolean; files_why?: string
}
export interface State {
  mode: Mode; reasons: string[]; rev: string; spec: Spec | null; spec_error?: string
  core: { version: string | null; running: boolean; enabled: boolean }
  plugins: Record<string, string>; kinds: string[]
  /** Названия подписок xsteer по имени выхода (из файлов .sub). */
  xs_titles?: Record<string, string>
  plugins_available?: { id: string; name?: string; version?: string; source?: 'seed' | 'repo'; needs_network?: boolean; installed?: boolean
    latest?: string; state?: string; update?: string | null; bad_versions?: Record<string, string> }[]
}
export type XsImport = { pending: true } | { pending: false; conf: string; protocol: 1 | 2 }
export interface XsService { id: string; name: string; lists: string[] }
export interface XsSubNode { name: string; country: string; city: string; role: '' | 'exit' | 'relay' }
export interface XsSub {
  none?: true; tail?: string; checked?: number; retry_at?: number; reenroll_at?: number; profile?: boolean; error?: string
  title?: string; status?: 'active' | 'expired' | 'blocked' | 'revoked' | 'quota' | 'throttled' | 'unknown'; reason?: string; expire?: number
  traffic?: { used: number; limit: number; reset: string; reset_at: number }; speed?: { down_mbps: number; up_mbps: number }
  devices?: { used: number; limit: number }; enrolled?: boolean; nodes?: XsSubNode[]; services?: XsService[]; support?: string; update_hours?: number
  min_steer?: string; outdated?: boolean
}
export interface XsRate { transport: 'tcp' | 'quic'; rate_kbps: number; rtt_us: number }
export interface XsStatus {
  resets?: number; dropped?: number; drops?: Record<string, number>; last_down_code?: number; last_down_conn?: number
  protocol: 1 | 2; up?: boolean; node?: string; active_node?: string; country?: string; token_label?: string; device_until?: number
  transport?: 'auto' | XsRate['transport']; active_transport?: XsRate['transport']; hub?: string; stream?: boolean
  rtt_us?: number; rate_kbps?: number; delivered_kbps?: number; path_summary?: string; entry?: string; warning?: string
}
export interface XsNode {
  name: string; country: string; display: string; selected: boolean; transports: string[]; load: number; rtt_us: number
}
export type XsAction = { rev: string; warn?: string; accepted?: false } | {
  rev: string; accepted: true; out: string; node: string; country: string; transport: XsRate['transport']; rtt_us: number
}
export interface DnsFilters { name?: string; ip?: string; channel?: string; limit?: number; cursor?: string }
export interface DnsMap {
  schema: 1; running: boolean; next: string | null
  entries: { name: string; ip: string; family: 4 | 6; source: 'real-ip' | 'fake-ip'; ttl: number | null
    backend: string | null; channel: string | null; out: string | null }[]
}
export type AmneziaKind = { kind: 'awg' } | { kind: 'tunnel'; protocol: 'vless' | 'shadowsocks' }
export type AmneziaProfile = { kind: 'awg'; conf: string } | { kind: 'tunnel'; protocol: 'vless' | 'shadowsocks'; subscription: string }
export type AmneziaMethod = 'amnezia_preview' | 'amnezia_import' | 'amnezia_cleanup'
export type AwgSections = Record<string, string>[]
export type AwgOptions = { editable: false } | { editable: true; path: string; rev: string; sections: AwgSections }
export interface AwgLive {
  live: boolean; impl?: string; peers?: number; rx?: number; tx?: number; handshake_ago?: number | null; endpoint?: string | null
}
export interface OutStatus { awg?: AwgLive; up?: boolean; failed?: boolean; unavail?: boolean; reason?: string; kind?: string; device?: string; [k: string]: unknown }
export interface Channel { name: string; out: string; bytes?: number; down_bytes?: number; channels?: string[]; live?: boolean }
export interface TrafficCounters { d: number; u: number }
export interface TrafficSnapshot {
  since: number
  outputs: Record<string, TrafficCounters>
  channels: Record<string, TrafficCounters>
  series: Record<string, [number, number, number][]>
}
export interface NodePingResult { ok: boolean; rtt_ms: number | null; method?: string }
export interface NodePingReply {
  ok: true
  out?: string
  outputs?: Record<string, NodePingResult>
  results?: ({ index: number; name: string } & NodePingResult)[]
}
export interface Live {
  at: number
  status: { outputs?: Record<string, OutStatus>; channels?: Channel[]; features?: string[] } | null
  traffic?: TrafficSnapshot
  diag: { warn: number; fail: number }
  hosts: { mac: string; ip: string; name: string }[]
  ifaces: { name: string; up: boolean; kind?: string }[]
}
export type CorePhase = 'download' | 'install' | 'start' | 'done' | 'failed'
export interface CoreStatus {
  ok: true; installed: boolean; version?: string; arch: string | null; mgr: 'apk' | 'opkg'; latest?: string
  job?: { id: string; state: 'running' | 'done' | 'failed'; phase: CorePhase; message: string }
}
export interface AwgStatus {
  loaded: boolean; installed: { kmod: boolean; tools: boolean; luci: boolean }
  board: { version: string | null; arch: string | null; target: string | null }
  available: boolean | null; reason?: string; url_host: 'github.com'; job?: string | null
}
export interface Check { id: string; verdict: 'ok' | 'note' | 'warn' | 'fail' | string; what?: string; why?: string }
export interface Diag { checks: Check[]; warn: number; fail: number }
export interface CatalogEntry { id: string; name: string; category?: string; file: string; format: 'srs' | 'domains' | 'prefixes'; url?: string; present?: boolean; count?: number; source?: string }
export interface Catalog { version: string; entries: CatalogEntry[]; source?: string; default_source?: string }
/** Правки списка (lists/ui-edit/<имя>.json): исходник и что к нему добавлено / из него убрано. */
export interface ListEdit { base: Obj; add: string[]; remove: string[] }
export interface ListView {
  base: Obj; edit: ListEdit | null; missing: string[]; total: { domains: number; prefixes: number }
  found: number; truncated: boolean; domains: string[]; prefixes: string[]
}
export interface DnsUp { name: string; url?: string; proto?: string; via?: string | null; state?: string; ok?: number; fail?: number; last_ms?: number }
export interface DnsName { name: string; channel?: string | null; out?: string | null; count?: number; last?: number; ago?: number; rule?: string }
export interface DnsLogReply { upstreams?: DnsUp[]; names?: DnsName[]; running?: boolean; size?: number }
export interface ConnRow { family?: string; proto?: string; src?: string; sport?: number; dst?: string; dport?: number; mark?: string; out?: string | null; state?: string; packets?: number; bytes?: number; reply_packets?: number; reply_bytes?: number }
export interface ConnsReply { conns?: ConnRow[]; shown?: number; total?: number; truncated?: boolean }
export interface JournalReply { lines?: string }
export type TelegramEvents = Record<'core' | 'core_up' | 'down' | 'up' | 'switch' | 'error' | 'update' | 'boot', boolean>
export interface TelegramConfig { ok: true; enabled: boolean; chat: string; name: string; token_set: boolean; events: TelegramEvents }
export type PatchOp = { op: 'set'; path: (string | number)[]; value: Json } | { op: 'del'; path: (string | number)[] }
  | { op: 'insert'; path: (string | number)[]; value: Json } | { op: 'move'; path: (string | number)[]; to: number }
export type FileOp = { path: string; rev: string; awg: AwgSections } | { path: string; text: string } | { path: string; url: string } | { path: string; rev: string; patch: PatchOp[] }

export interface TakeoverItem { id: string; fix: boolean; text: string }
export interface TakeoverScan { mode: Mode; reason: string | null; items: TakeoverItem[]; can: boolean }

export class RpcError extends Error {
  constructor(readonly code: string, message: string, readonly detail?: string, readonly rev?: string) { super(message) }
}

export type Bridge = Record<string, (args?: Record<string, unknown>) => Promise<unknown>>
let bridge: Bridge | null = null
let remote = false
/** remoteMode — панель открыта снаружи через ноду: управление удалённым доступом скрыто. */
export function setBridge(b: Bridge, remoteMode = false) { bridge = b; remote = remoteMode }
export const isRemote = () => remote

async function call<T>(method: string, args?: Record<string, unknown>, keep?: (r: Record<string, unknown>) => boolean): Promise<T> {
  const fn = bridge?.[method]
  if (!fn) throw new RpcError('transport', `Метод ${method} недоступен`)
  let r: unknown
  try { r = await fn(args) } catch (e) {
    // ubus 3: страница панели новее обработчика в rpcd — пакет поставили, а rpcd не перезапустился.
    if (/ubus code 3|Method not found/i.test(String(e)))
      throw new RpcError('stale', 'Панель обновилась, а служба rpcd на роутере ещё старая. Выполните на роутере /etc/init.d/rpcd reload (или перезагрузите роутер) и обновите страницу.', String(e))
    // Transport errors can echo the request body, including a PIN or a spec patch.
    if (method.startsWith('xsteer_') || method.startsWith('amnezia_') || method === 'dns_map' || method === 'apply') {
      if (/-32002|Access denied/i.test(String(e))) throw new RpcError('denied', 'Нет доступа. Войдите в LuCI заново.')
      throw new RpcError('transport', 'Нет ответа роутера. Обновите страницу и проверьте состояние.')
    }
    // -32002: сессия LuCI не знает метод. Так бывает сразу после обновления панели: права сессии выдаются при входе.
    if (/-32002|Access denied/i.test(String(e))) throw new RpcError('denied', 'Сессия LuCI не пускает к этому действию: скорее всего, панель обновилась после входа. Выйдите из LuCI и войдите снова.', String(e))
    // Первая строка ошибки LuCI (код ubus или таймаут) нужна, чтобы отличить падение метода от медленной сети.
    const why = String(e).split('\n')[0].replace(/^Error:\s*/, '').slice(0, 120)
    throw new RpcError('transport', `Роутер не ответил на «${method}»: ${why}. Обновите страницу; если повторится, пришлите этот текст.`, String(e))
  }
  const a = r as { ok?: boolean; code?: string; message?: string; detail?: string; rev?: string }
  if (!a || typeof a !== 'object') throw new RpcError('protocol', 'Непонятный ответ роутера')
  if (a.ok === false && !keep?.(a as Record<string, unknown>)) throw new RpcError(a.code || 'error', a.message || 'Не получилось', a.detail, a.rev)
  return r as T
}

/** Текст ошибки для человека: сообщение RpcError/Error, иначе fallback или строка. */
export const errText = (e: unknown, fallback?: string) => e instanceof Error ? e.message : fallback ?? String(e)

export const hasMethod = (m: string) => !!bridge?.[m]

export const rpc = {
  state: () => call<State>('state'),
  live: () => call<Live>('live'),
  diag: () => call<Diag>('diag'),
  explain: (target: string) => call<{ text: string; rule?: string; output?: string; dns?: string }>('explain', { target }),
  nodePing: (out?: string) => call<NodePingReply>('node_ping', out ? { out } : {}),
  dnsMap: (filters: DnsFilters) => call<DnsMap>('dns_map', { ...filters }),
  dnsLog: () => call<DnsLogReply>('dns_log'),
  conns: () => call<ConnsReply>('conns'),
  journal: (limit?: number) => call<JournalReply>('journal', limit ? { limit } : {}),
  telegramGet: () => call<TelegramConfig>('telegram_get'),
  telegramSet: (a: { enabled: boolean; token?: string; chat: string; name: string; events: TelegramEvents }) => call<TelegramConfig>('telegram_set', a),
  telegramTest: () => call<{ ok: true }>('telegram_test'),
  catalog: () => call<Catalog>('catalog'),
  coreStatus: () => call<CoreStatus>('core_status'),
  coreInstall: () => call<{ job: string }>('core_install'),
  updateStatus: (force?: boolean) => call<UpdateStatus>('update_status', force ? { force: true } : {}),
  updateRun: (target: 'core' | 'ui') => call<{ job: string }>('update_run', { target }),
  coreAccess: () => call<{ access: boolean }>('write_access', { method: 'core_install' }),
  awgOptions: (out: string, draft?: string) => call<AwgOptions>('awg_options', { out, ...(draft ? { draft } : {}) }),
  amneziaPreview: (data: string) => call<{ outputs: AmneziaKind[] }>('amnezia_preview', { data }),
  amneziaImport: (data: string, drafts: string[]) => call<{ outputs: AmneziaProfile[] }>('amnezia_import', { data, drafts }),
  amneziaCleanup: (drafts: string[]) => call<{}>('amnezia_cleanup', { drafts }),
  amneziaAccess: (method: AmneziaMethod) => call<{ access: boolean }>('write_access', { method }),
  awgStatus: () => call<AwgStatus>('awg_status'),
  awgInstall: () => call<{ job: string } | { unchanged: true }>('awg_install'),
  specHistory: () => call<{ items: { id: string; at: number; outputs: number; rules: number }[] }>('spec_history'),
  specHistoryGet: (id: string) => call<{ spec: Spec }>('spec_history_get', { id }),
  warpZmStatus: () => call<import('./sections/WarpZm').ZmStatus>('warp_zm_status'),
  warpZm: (cmd: 'up' | 'down' | 'forget', count: number, repick?: boolean) => call<{ job: string }>('warp_zm', { cmd, count, repick: !!repick }),
  warpZmFix: (n: number, keys?: boolean) => call<{ job: string }>('warp_zm', { cmd: 'fix', cfg: { n, keys: !!keys } }),
  warpZmAutofix: (minutes: 0 | 5 | 15 | 30) => call<{ ok: boolean }>('warp_zm', { cmd: 'autofix', minutes }),
  warpZmAutofixReset: () => call<{ ok: boolean }>('warp_zm', { cmd: 'autofix_reset' }),
  warpZmConfig: (cfg: Partial<import('./sections/WarpZm').ZmConfig>) => call<{ ok: boolean }>('warp_zm', { cmd: 'config', cfg: cfg as Record<string, unknown> }),
  warpZmGenKey: () => call<{ ok: boolean; priv: string; pub: string; peer: string; v4: string; v6: string; source: string }>('warp_zm', { cmd: 'genkey' }),
  warpZmPin: (n: number, endpoint: string, colo?: string) => call<{ ok: boolean }>('warp_zm', { cmd: 'pin', cfg: { n, endpoint, ...(colo ? { colo } : {}) } }),
  awgAccess: () => call<{ access: boolean }>('write_access', { method: 'awg_install' }),
  xsPending: () => call<{ outputs: string[] }>('xsteer_pending'),
  xsAccess: (method: 'xsteer_import' | 'xsteer_enroll' | 'xsteer_select' | 'xsteer_probe' | 'xsteer_rebuild' | 'xsteer_cleanup' | 'xsteer_sub_import' | 'xsteer_sub_reenroll') => call<{ access: boolean }>('write_access', { method }),
  xsImport: (out: string, data: string, pin: string, draft: string) => call<XsImport>('xsteer_import', { out, data, pin, draft }),
  xsEnroll: (out: string, draft: string) => call<XsImport>('xsteer_enroll', { out, draft }),
  xsCleanup: (drafts: string[]) => call<{}>('xsteer_cleanup', { drafts }),
  xsStatus: (out: string) => call<XsStatus>('xsteer_status', { out }),
  xsNodes: (out: string) => call<{ nodes: XsNode[] }>('xsteer_nodes', { out }),
  xsSelect: (out: string, choice: string, rev: string) => call<XsAction>('xsteer_select', { out, choice, rev }),
  xsRebuild: (out: string, rev: string) => call<XsAction>('xsteer_rebuild', { out, rev }),
  xsSubImport: (out: string, url: string, draft: string) => call<XsImport & { title?: string; tail?: string }>('xsteer_sub_import', { out, url, draft }),
  xsSubStatus: (out: string, refresh?: boolean) => call<XsSub>('xsteer_sub_status', { out, ...(refresh ? { refresh: true } : {}) }),
  xsSubReenroll: (out: string, rev: string) => call<{ rev: string; warn?: string }>('xsteer_sub_reenroll', { out, rev }),
  xsProbe: (out: string) => call<{ results: XsRate[] }>('xsteer_probe', { out }),
  apply: (rev: string, patch: PatchOp[], files: FileOp[]) => call<{ rev: string; warn?: string }>('apply', { rev, patch, files }),
  takeoverScan: () => call<TakeoverScan>('takeover_scan'),
  takeoverApply: () => call<{ mode: Mode; backup?: string; log: string[] }>('takeover_apply', { confirm: true }),
  takeoverReset: () => call<{ mode: Mode; backup?: string; log: string[] }>('takeover_reset', { confirm: true }),
  zmMigrateScan: () => call<ZmMigrateScan>('zm_migrate_scan'),
  zmMigratePreview: () => call<ZmMigratePreview>('zm_migrate_preview'),
  zmMigrateApply: (plan: string, confirm: boolean) => call<{ backup: string; rev: string; running: boolean }>('zm_migrate_apply', { plan, confirm }),
  zmMigrateUndo: (backup: string, confirm: boolean) => call<{ backup: string; running: boolean }>('zm_migrate_undo', { backup, confirm }),
  zmMigrateAccess: (method: 'zm_migrate_apply' | 'zm_migrate_undo') => call<{ access: boolean }>('write_access', { method }),
  fetchLists: () => call<{ updated: number; failed: string[] }>('fetch_lists'),
  listsSource: (a: { url: string } | { reset: true } | Record<string, never>) => call<{ source: string; default_source: string }>('lists_source', a),
  listView: (name: string, list: Obj, q?: string) => call<ListView>('list_view', { name, list, ...(q ? { q } : {}) }),
  engine: (action: 'start' | 'stop' | 'restart') => call<{ running: boolean }>('engine', { action }),
  nodeSettings: (out: string) => call<{ editable: false } | { editable: true; format: 'xray' | 'uri'; path: string; rev: string; profiles: Obj[] }>('node_settings', { out }),
  /* Узлы подписки выхода-туннеля (бэкенд nodes): без адресов серверов. */
  nodes: (out: string) => call<NodeList>('nodes', { out }, () => true),
  /* Автообновление подписок (бэкенд astra-subs): ссылка наружу не отдаётся — только хост. */
  subs: () => call<{ items: SubInfo[] }>('subs'),
  subSet: (path: string, every: number) => call<{}>('sub_set', { path, every }),
  subRefresh: (path: string) => call<{ changed?: boolean; nodes?: number; rejected?: number; reason?: string }>('sub_refresh', { path }, () => true),
  /* Закрепить член группы (как Clash) или вернуть автовыбор: бэкенд astra-fw-zone, ctl select. */
  select: (group: string, member: string | null) => call<{}>('select', member ? { group, member } : { group, auto: true }),
  pluginStatus: () => call<{ plugins: PluginInfo[]; busy?: boolean; auto?: { window?: string; last_check?: string | null; next?: string | null } }>('plugin_status'),
  pluginUpdate: (id?: string) => call<{ job: string }>('plugin_update', id === undefined ? {} : { id }),
  pluginMigrate: () => call<{ job: string }>('plugin_migrate'),
  pluginInstall: (id: string) => call<{ job: string }>('plugin_install', { id }),
  pluginRemove: (id: string) => call<{ job?: string }>('plugin_remove', { id }),
  /* Провал задания приходит как {ok:false, state:"failed", code, message, log_tail} — это ответ, а не исключение: журнал нужен человеку. */
  /* steer 2.5.0: локальное состояние менеджера плагинов, ручной повтор обновления и совместный переход. */
  nodeApply: (rev: string, file: { path: string; rev: string; patch: PatchOp[] }) => call<{ rev: string; warn?: string }>('apply', { rev, patch: [], files: [file] }),
  /* Вкладка Zapret2: тест стратегий и автоподбор (бэкенд steer_ui.zapret2). Долгие задания идут в фоне. */
  z2Status: () => call<Z2Status>('zapret2_status'),
  z2Results: (key: Z2Key) => call<{ results: Z2Results | null }>('zapret2_results', { key }),
  z2Test: (a: { mode: Z2Mode; extra?: string; domains?: string[]; custom?: string }) => call<{}>('zapret2_test', a),
  z2Stop: () => call<{}>('zapret2_stop'),
  z2Apply: (a: { key: Z2Key; name: string } | { group: Z2Group; name: string }) => call<{}>('zapret2_apply', a),
  z2Auto: (a: { time: string; mode: Z2AutoMode; youtube: boolean; nochange: boolean } | { run: true }) => call<{}>('zapret2_auto', a),
  z2Install: (update?: boolean) => call<{}>('zapret2_install', update ? { update: true } : {}),
  z2Service: (action: 'start' | 'stop' | 'restart') => call<{ running: boolean; fw?: boolean; warn?: string }>('zapret2_service', { action }),
  z2Log: () => call<{ lines: string[] }>('zapret2_log'),
  z2Latest: (force?: boolean) => call<{ installed: string | null; latest: string; checked: number; newer: boolean }>('zapret2_latest', force ? { force: true } : {}),
  z2Exclude: () => call<{ exists: boolean; text: string; count: number }>('zapret2_exclude'),
  z2ExcludeSet: (a: { text: string } | { fetch: true }) => call<{ count: number; restarted?: boolean; warn?: string }>('zapret2_exclude_set', a),
  z2Conf: (action: 'default' | 'undo') => call<{ restarted?: boolean; warn?: string }>('zapret2_conf', { action }),
  z2Clear: (key?: Z2Key) => call<{}>('zapret2_clear', key ? { key } : {}),
  z2Game: (a: { variant: Z2GameVariant | 'off'; fake?: string; xtreme?: boolean }) => call<{}>('zapret2_game', a),
  z2Discord: (on: boolean) => call<{ discord: boolean }>('zapret2_discord', { on }),
  z2Access: () => call<{ access: boolean }>('write_access', { method: 'zapret2_test' }),
  /* Удалённый доступ через ноду xsteer (бэкенд steer_ui.remote): только из домашней сети. */
  remoteStatus: () => call<RemoteStatus>('remote_status'),
  remoteSet: (a: { enabled?: boolean; label?: string; host?: string; profile?: string }) => call<RemoteStatus>('remote_set', a),
  remotePair: () => call<RemotePairStart>('remote_pair'),
  remoteConfirm: (a: { id: string; sas: string; role: RemoteRole; days: number; name?: string }) => call<{ device: { id: string; name: string; role: RemoteRole; expires: number } }>('remote_confirm', a),
  remoteCancel: (id: string) => call<{}>('remote_cancel', { id }),
  remoteRevoke: (id: string) => call<{}>('remote_revoke', { id }),
  remoteJournal: (limit?: number) => call<{ rows: RemoteJournalRow[] }>('remote_journal', limit ? { limit } : {}),
  remoteAccess: () => call<{ access: boolean }>('write_access', { method: 'remote_set' }),
  pluginJob: (job: string) => call<{ state: 'running' | 'done' | 'failed'; phase?: CorePhase; log_tail?: string; version?: string; code?: string; message?: string; detail?: string; action?: string; plugin_code?: string; updated?: { id: string; old?: string; version: string }[] }>('plugin_job', { job }, (r) => r.state === 'failed'),
}

/** Обновления: ядро steer и сама панель (update_status). */
export interface UpdateStatus {
  core?: { installed?: boolean; version?: string; latest?: string; available?: boolean }
  ui?: { version?: string; latest?: string; available?: boolean }
  job?: { id: string; target?: 'core' | 'ui'; state: 'running' | 'done' | 'failed'; step?: string; message?: string; plugin_code?: 'plugin.lib_abi_breaks'; action?: 'plugin_migrate' } | null
}
/** Подписка и её автообновление: every — секунды (0 — выключено), at — последнее скачивание (unix). */
export interface SubInfo { path: string; outputs: string[]; known: boolean; host?: string; every: number; at?: number; ok?: boolean; code?: string; message?: string; nodes?: number | null; skipped?: number; foreign?: number; rejected?: number; reason?: string }
export interface NodeInfo { index: number; name: string; cc?: string; type?: string; security?: string; excluded?: boolean
  /* Hysteria2, 2.5.0: безопасные признаки узла. */
  hop?: boolean; obfs?: string; pinned?: boolean; insecure?: boolean }
export interface PluginRow { id: string; version?: string; state?: string; why?: string | null; enabled?: boolean; pinned?: boolean; pinned_version?: string | null
  auto_update?: boolean; update?: string | null; update_security?: boolean; bad_versions?: Record<string, string>; used_by?: string[] }
export interface PluginStatus { plugins: PluginRow[]; auto?: { window?: string; last_check?: string | number | null; next?: string | number | null }; busy?: boolean }
export type NodeProfile = { [k: string]: Json }
export interface NodeSettings { editable: boolean; path?: string; rev?: string; profiles?: NodeProfile[] }
export interface NodeList { ok?: boolean; code?: string; message?: string; out?: string; usable?: number; skipped?: number; foreign?: number; skipped_reasons?: { reason: string; count: number; example?: string }[]; skipped_other?: number; nodes?: NodeInfo[] }

/** The migration RPCs never return config text, client addresses, or subscription URLs. */
export interface ZmMigrateScan {
  source: 'zm' | 'none' | 'foreign_json' | 'yaml' | 'unverified'; detected: boolean
  spec_version: number | null; zm_version: string | null; core_version: string | null
  blocked: string | null; undo: string | null
  outputs: { id: string; kind: 'interface' | 'tunnel' | 'group' | 'direct' | 'other'; device: string | null; warp: boolean; protocol: string | null; subscription: 'url' | 'manual' | null; members: number; on_fail: 'direct' | 'drop' | null }[]
  sections: { id: string; kind: 'warp' | 'vpn' | 'iface' | 'none' | null; selected: number; devices: number; effective_rules: number; scoped_rules: number; all_rules: number; inventory_only: number }[]
  rules: { total: number; scoped: number; all: number; direct: number }; clients: number
  lists: Partial<Record<'service' | 'exclude' | 'custom', number>>
  lan: { devices: number; extra: number }
  policies: { dns_rules: number; realip_rules: number; ttl_min: number | null; torrent: Record<string, number>; quic: Record<string, number> }
  jobs: Record<'autorestart' | 'warp_repair' | 'subscriptions' | 'ping' | 'lists' | 'hotplug', boolean>
}
export interface ZmMigratePreview {
  check: 'passed' | 'failed' | 'blocked'; plan: string | null; running_before: boolean
  items: { kind: 'configuration' | 'output' | 'list' | 'rule'; id: string; status: 'kept' | 'changed' | 'skipped'; code: string }[]
  warnings: string[]
}

/** Zapret2. Режимы теста — как в Zapret Manager: основные (v), Flowseal, v+Flowseal, YouTube, только gVideo, ваши сайты,
 * свои стратегии (на сайтах, на ваших сайтах, на YouTube) и текущая настройка. Ключ результата — режим; у YouTube к нему
 * добавляются дополнения: youtube_ipid, youtube_gv3, youtube_ipid_gv3. */
export type Z2Mode = 'current' | 'domain' | 'v' | 'flowseal' | 'v_flowseal' | 'youtube' | 'custom' | 'custom_dom' | 'custom_yt' | 'gvonly'
export type Z2Key = string
export type Z2Group = 'main' | 'youtube'
export type Z2AutoMode = 'v' | 'flowseal' | 'v_flowseal' | 'youtube'
export interface Z2Member { name: string; source: 'config' | 'catalog'; on: boolean; missing?: string }
export interface Z2Progress {
  running: boolean; kind: 'test' | 'auto' | 'install'; update?: boolean; state: 'running' | 'done' | 'failed'; started?: number; finished?: number
  phase?: string; key?: Z2Key; n?: number; total?: number; name?: string; outer?: string; message?: string; code?: string; log: string[]
}
export type Z2Result = 'applied' | 'kept' | 'close' | 'ctrl' | 'nochange' | 'none' | 'rollback' | 'error'
export interface Z2LogEntry { at: number; kind: Z2Group; mode?: Z2AutoMode; best: string | null; best_ok: number; total: number; cur: string; cur_ok: number; ctrl_ok: number; result: Z2Result; message?: string }
export interface Z2Summary { at: number; done: boolean; stopped: boolean; count: number; control: { ok: number; total: number } | null; best: { name: string; ok: number; total: number } | null }
export type Z2GameVariant = '1' | '2' | '3' | '4'
export interface Z2Game { variant: Z2GameVariant | null; xtreme?: boolean; fake?: string | null; fakes: string[]; missing?: string[]; foreign: string[] }
export interface Z2Status {
  installed: boolean; zapret1: boolean; busy: boolean; format: 'sections' | 'legacy' | 'unknown' | 'none'; version?: string | null; service?: boolean
  groups: Record<Z2Group, Z2Member[]>; catalog: number; progress: Z2Progress | null; results: Record<Z2Key, Z2Summary>
  tester?: { nfqws: boolean; nft: boolean }; gvideo?: { id: string; why?: string }[]; gvideo_on?: boolean | null
  game?: Z2Game
  discord?: boolean
  auto: { time: string; mode: Z2AutoMode; youtube: boolean; nochange: boolean; log: Z2LogEntry[]; last_main: Z2LogEntry | null; last_youtube: Z2LogEntry | null }
  domains: string[]; custom_domains?: string[]; custom: string
}
export type Z2Why = 'dns' | 'ip' | 'dpi'
export interface Z2Item {
  name: string; ok: number; total: number; fail: string[]; why?: Record<string, Z2Why>; error?: 'blob' | 'start' | 'died' | 'slow'; detail?: string; probe?: boolean
  source?: 'config' | 'catalog' | 'custom' | 'flowseal' | 'gvideo'; tags?: string; names?: string[]
}
export interface Z2Results {
  key: Z2Key; mode: Z2Mode; extra: { ipid?: boolean; gv?: string | null; base?: string | null }; at: number; urls: number; names: string[]; done: boolean; stopped: boolean
  control: { ok: number; total: number; fail: string[]; why?: Record<string, Z2Why> } | null; items: Z2Item[]; current: string[]; notes?: string[]
}

export type RemoteRole = 'view' | 'full'
export interface RemoteDevice { id: string; name: string; role: RemoteRole; created?: number; expires: number; expired: boolean; online: { since: number; last: number } | null }
export interface RemotePairing { id: string; expires: number; pending: { sas: string; at: number; name: string } | null }
/** now — часы роутера при создании: срок кода считается по ним, а не по часам браузера. */
export interface RemotePairStart { id: string; token: string; url: string; expires: number; now?: number }
export interface RemoteStatus {
  enabled: boolean; label: string; host: string; profile: string; profiles: string[]; fingerprint: string
  link: { state: 'up' | 'down' | 'connecting' | 'unsupported' | 'disabled'; since: number; error: string }
  devices: RemoteDevice[]; pairings: RemotePairing[]
}
export interface RemoteJournalRow { t: number; ev: string; dev: string; name: string; m: string; ok: boolean | null; note: string }
