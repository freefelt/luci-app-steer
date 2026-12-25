# RPC `steer-ui` v2 — контракт панели luci-app-steer

Объект ubus `steer-ui` (rpcd, ucode). Все ответы — объект с `ok: true|false`. При отказе:
`{ ok: false, code: "<машинный код>", message: "<по-русски, для человека>", detail?: "<текст ядра>" }`.
Никаких произвольных путей и shell-команд из параметров. ACL: `luci-app-steer` read — все методы
чтения; write — `apply`, `awg_install`, `plugin_install`, `plugin_remove`, `plugin_update`, `plugin_migrate`, `fetch_lists`, `lists_source`, `sub_set`, `sub_refresh`, `engine`, `select`, `xsteer_import`, `xsteer_enroll`, `xsteer_cleanup`, `xsteer_sub_import`, `xsteer_sub_reenroll`, `xsteer_select`, `xsteer_probe`, `xsteer_rebuild`, `amnezia_preview`, `amnezia_import`, `amnezia_cleanup`.

Модель: панель держит **исходное дерево спеки** (то, что лежит в `/etc/steer/spec.yaml`, через
`steer spec source --json`) и правит его точечно. Неизвестные ключи никогда не теряются: бэкенд
не «пересобирает» спеку, а накладывает патч на текущий файл.

## xsteer 1 и 2

SteerKA 0.1.0-r45. Для второй версии нужны ядро и плагин xsteer от 2.6.0, net1 от 1.12.0.
Панель проверяет версию ядра и плагина, зависимость от net1 проверяет менеджер плагинов.
Старая или неизвестная версия ядра даёт `upgrade` для операций второй версии.

| Метод | ACL | Аргументы | Результат |
|---|---|---|---|
| `xsteer_pending` | read | `{}` | `outputs` — имена сохранённых заявок |
| `xsteer_import` | write | `{out,data,pin,draft?}` | `pending:true` или `pending:false,conf,protocol,draft` |
| `xsteer_enroll` | write | `{out,draft?}` | тот же формат, одна попытка выдачи сертификата |
| `xsteer_cleanup` | write | `{drafts:string[]}` | `ok`, удаление черновиков по идентификаторам или поиск устаревших при пустом массиве |
| `xsteer_status` | read | `{out}` | `protocol`, доступные поля профиля и живого состояния |
| `xsteer_nodes` | read | `{out}` | `nodes[]` с полями `selected,name,country,display,transports,load,rtt_us` |
| `xsteer_select` | write | `{out,choice,rev}` | с 2.7.0 подтверждение пути, на 2.6.0 результат `apply` |
| `xsteer_probe` | write | `{out}` | `results[]` с полями `transport,rate_kbps,rtt_us` |
| `xsteer_rebuild` | write | `{out,rev}` | с 2.7.0 подтверждение пути, на 2.6.0 новая ревизия после `apply` и возможное `warn` |

Каждая запись проходит проверку права на свой метод, режима панели и общего замка. Замер вызывает
сетевой обмен и тоже требует write. При импорте, очистке и продолжении заявки разрешён проверенный чистый
роутер до первого `apply`. Остальные команды работают с `kind: xsteer` из сохранённой спеки.
Путь берётся из `conf` или из умолчания `xsteer/<out>.conf`. Для чтения через RPC нужен обычный
файл root с правами 0600 под `/etc/steer`, без симлинков и дополнительных жёстких ссылок.

### Импорт профиля

В `data` передают одну строку приглашения `xs2://2/` (до 174856 байт), ссылку `xs://` или текст
клиентского файла версии 1 (до 131067 байт). PIN до 128 байт, без управляющих символов, по умолчанию
пустой. Клиент передаёт эти данные в теле запроса. Для связи с роутером используйте HTTPS.
Ввод поступает через stdin. При bootstrap дочерняя оболочка читает первую строку как `XSTEER_PIN`
и передаёт оставшийся ввод плагину. Для старой ссылки `xsteer-link -` пишет профиль в закрытый
файл, для текста используется `xsteer-check --config -`. Вывод команд с ключами отбрасывается.

При коде 2 у `xsteer-bootstrap` и наличии файла заявка сохраняется как
`/etc/steer/xsteer/.<out>.pending`. Повторный импорт с тем же именем заблокирован.
`xsteer-enroll` читает эту заявку и пишет в новый файл. При ожидании или отказе исходный ключ
остаётся на роутере. После успеха заявка удаляется. Готовый профиль публикуется без перезаписи,
при занятом имени или замене выхода к имени добавляется суффикс. Создаваемый каталог имеет права
0700, файлы — 0600.

До запроса браузер сохраняет в `sessionStorage` случайный номер `draft` из 32 шестнадцатеричных
знаков нижнего регистра. Это позволяет отменить импорт даже при потере ответа. Клиент без
`draft` получает номер от роутера при успешном импорте. В спеку попадает только путь к профилю.
Перед публикацией файла панель создаёт рядом закрытую отметку `.steer-ui-draft-<номер>`
с относительным путём, номером inode и SHA-256. После подтверждённого сохранения профиля в спеке
панель снимает отметку. Последующее удаление сохранённого выхода оставляет файл на месте.

При отмене, замене черновика или ошибке импорта панель удаляет неподтверждённый профиль.
`xsteer_cleanup` принимает до 128 номеров. Под замком записи панель сверяет отметку и файл,
проверяет свежую спеку, в том числе неявный `conf` и другие выходы. Удалять можно только обычный
файл `xsteer/<имя>.conf` непосредственно в доверенном каталоге, без переходов в другие каталоги,
симлинков и дополнительных жёстких ссылок. При открытии страницы панель повторяет очистку по
номерам из этой вкладки. Пустой массив запускает сбор помеченных черновиков старше суток,
чтобы новая вкладка не удаляла свежие импорты другой. Файлы без отметки и заявки `.pending`
в сбор не попадают. При ошибке применения черновик можно исправить и отправить повторно.

### Настройки и путь

У выхода доступны общие `device`, `on_fail`, `over` и поля схемы плагина. У версии 1 это `conf`,
`stream` и `stream_port` (1–65535 при включённом потоке). У версии 2 добавляются `bootstrap_file`
(файл приглашения для запуска при отсутствии профиля), `transport` (`auto`, `quic`, `tcp`), `node`,
`fixed_endpoint`, `receive_kbps` (0–10000000, ноль включает автооценку). Импорт приглашения
задаёт `transport: auto` в выходе. Для ручного подключения старого профиля к провайдеру задают
вместе `provider_root` (base64) и `certificate` (hex), а также `tls_name` с необязательными
`tls_ca_file`, `tls_mode: required` либо `tls_mode: legacy` без имени и CA. Доверие подписанного
профиля переопределять нельзя. В `state.spec` значения корня и сертификата заменены на `***`.
При точечной правке остальных полей они остаются в исходном файле. Для изменений xsteer и
спек с этими полями текст диагностики `check` и `apply` не передаётся.

`xsteer-status` читает профиль. `xsteer-peers` дополняет его данными выхода и работающего
помощника. Доступны `node`, `token_label`, `device_until` (секунды Unix), `transport`, `up`,
`active_node`, `active_transport`, `entry`, `path_summary`, `rtt_us`, `rate_kbps`,
`delivered_kbps` и `warning`. Для xsteer 1 из живого состояния берутся `hub` и `stream`.
Под управлением демона могут быть известны только состояние и
причина сбоя. Страна определяется по подписанному каталогу. Звёздочка означает выбор в файле.
Замер `xsteer-probe` использует параметры файла, включая транспорт. Команда не читает
переопределения из выхода.

### Выбор ноды в 2.6.0

Выбор по имени или коду страны проверяется по `xsteer-nodes`. Для изменения файла требуется
отдельный профиль под `/etc/steer/xsteer/`. Команда `xsteer-select` создаёт новый файл.
Панель применяет его содержимое вместе с `node` и `fixed_endpoint: true`, сверяя ревизии
спеки и профиля. При отказе ядра действуют обычные правила отката. Для общего файла можно
задать начальную ноду в редакторе выхода. При `choice: "auto"` панель удаляет оба ключа
и оставляет последнюю ноду в файле как начальную.

### Перестроение пути в 2.6.0

У CLI и управляющего сокета нет команды смены пути работающего клиента xsteer.
`xsteer-select` создаёт профиль, `xsteer-probe` измеряет путь, `helper <выход>` возвращает
состояние. Команда `select` сокета выбирает члена группы. В манифесте xsteer нет команд
с обработчиком `ctl`. Хук `xshook.c` проверяет параметры, а `xsadmin.c` отвечает за проверку
файлов, ссылки и ключи. Внутренний `supd_restart` доступен сторожу.

Панель проверяет ревизию, профиль xsteer 2 и принадлежность процесса выходу через
`steer ctl helper <выход>`. Затем штатным `check` и `apply` меняет только написание `conf`
между `xsteer/home.conf` и `./xsteer/home.conf`. Для абсолютного пути точка добавляется
после `/etc/steer/`. В 2.6.0 `sch_path` и `plugin_kind_helper` в `src/kinds/plugin.c`
сохраняют эту разницу в подписи параметров процесса. Супервизор сверяет подписи и
перезапускает процесс выхода с изменённой подписью. Файл, выбор ноды и закрепление
сохраняются. Меняется ревизия спеки. Если `changed.helpers` в ответе демона не подтверждает
перезапуск только этого выхода, UI показывает предупреждение. При отказе нет перехода
к перезапуску службы. Перезапуск процесса не гарантирует выбор другой ноды.

### Смена пути с версии 2.7.0

`xsteer_rebuild` вызывает `steer ctl xsteer-path <out>`. Без выбора клиент заново соединяется
с текущей нодой. `xsteer_select` добавляет второе слово `choice` — имя ноды до 253 знаков,
двухбуквенный код страны в верхнем регистре или `auto`. Даже повторный выбор той же ноды
вызывает рукопожатие. Действующий подписанный каталог и транспорт проверяет сам клиент.
Можно управлять несколькими выходами с общим профилем независимо.

Под общим замком панель проверяет режим записи, ревизию, источник демона и вид выхода.
Демон проверяет применённую спеку и работающий процесс xsteer 2 под управлением супервизора.
После успешного рукопожатия клиент отвечает через управляющий сокет. Адаптер проверяет
оболочку ctl версии 1, код возврата, затем JSON из `stdout`, включая совпадение `out`
и подтверждение `accepted: true`. Пример результата RPC для обеих команд

```json
{"ok":true,"rev":"sha256:…","out":"home","accepted":true,"node":"paris.test.xst","country":"FR","transport":"tcp","rtt_us":28400}
```

`country` может быть пустой строкой, `transport` равен `tcp` или `quic`, RTT указан в микросекундах.
Выбор действует в памяти процесса. Сохраняются PID, TUN, начальная нода из файла, спека и её
ревизия. Постоянный выбор задают через `node` и `fixed_endpoint` в редакторе. Плагин по-прежнему
может обновлять каталог и сертификат. При отказе, потере ответа или неверном JSON панель
не повторяет команду и не вызывает `apply`. Через 15 с ожидания клиента демон вернёт ошибку.
Попытка может завершиться позже. Перед повтором обновите состояние.

При наличии данных `xsteer_status` дополнительно возвращает число обрывов `resets`, код и номер
соединения последнего обрыва `last_down_code`, `last_down_conn`, число потерь `dropped` и счётчики
`drops.{late,duplicate,expired,decrypt,queue,kernel,tun,other}`. Текст `last_down` не передаётся.

## Подписка Steer (r46)

Подписка — ссылка `https://<панель>/sub/<id>/<секрет>` по контракту подписки v1 (редакция 2) панели xsteer. Ссылка — секрет: в ответы RPC попадают только последние 4 знака.

| Метод | Права | Аргументы | Ответ |
|---|---|---|---|
| `xsteer_sub_import` | write | `{out,url,draft}` | как у `xsteer_import`, плюс `title` и `tail` |
| `xsteer_sub_status` | read | `{out,refresh?}` | `none: true`, если у выхода нет подписки; иначе `tail`, `checked`, `profile`, `title`, `status`, `reason`, `expire`, `traffic`, `speed`, `devices`, `nodes[]` (`name,country,city,role`), `support`, `min_steer`, `outdated`, `error` |
| `xsteer_sub_reenroll` | write | `{out,rev}` | новая ревизия после `apply` |

- `xsteer_sub_import` запрашивает JSON (`?format=json`) с `X-Steer-Install` и `X-Steer-Client: steer/<ядро> openwrt/<релиз>`, берёт одноразовое `enroll` и регистрирует устройство обычным `xsteer-bootstrap`. Если роутер уже зарегистрирован в этой подписке, один раз запрашивает `reenroll=1`. Ссылка сохраняется рядом с профилем как `<conf>.sub` (0600). Отмена черновика удаляет и её.
- Идентификатор установки — `xsteer/steer-ui-install.id` (0600), один на роутер.
- `xsteer_sub_status` отдаёт сохранённое состояние и обновляет его не чаще раза в минуту: по `refresh` или раз в `update_hours`. При 429 следующий запрос — после `Retry-After`.
- `xsteer_sub_reenroll` получает новое приглашение с `reenroll=1`, регистрирует новый ключ и заменяет профиль в транзакции `apply`. Прежнее устройство панель отзывает. Не чаще раза в 10 минут.
- Загрузка идёт через curl без перенаправлений, тело ответа до 256 КиБ.

## AmneziaVPN и AWG с версии 2.7.0

| Метод | ACL | Аргументы | Результат |
|---|---|---|---|
| `amnezia_preview` | write | `{data}` | `outputs[]` только с видами и протоколами |
| `amnezia_import` | write | `{data,drafts:string[]}` | `outputs[]` с относительными путями под `/etc/steer` |
| `amnezia_cleanup` | write | `{drafts:string[]}` | `ok`, удаление отменённых или устаревших черновиков |
| `awg_options` | read | `{out,draft?}` | `editable:false` либо `editable:true,path,rev,sections[]` |

### Импорт

Для всех трёх действий импорта нужны право на соответствующий метод, режим записи и замок
панели. Допускается проверенная чистая установка перед первым применением. Панель принимает
одну ссылку `vpn://` до 1 МиБ либо содержимое одного `.conf` до 256 КиБ без нулевых байтов.
Используйте HTTPS для LuCI. Оба вызова передают `data` команде `steer amnezia-import` через stdin.
Ссылка и содержимое не попадают в argv, окружение, журнал транзакции и ответ RPC. Диагностика
преобразуется в известные сообщения. В частности, `subscription` означает ключ подписки сервиса
Amnezia. В приложении нужно экспортировать клиентскую конфигурацию. Ошибка одного контейнера
отменяет весь импорт.

Предпросмотр вызывает команду без каталога и не создаёт профилей. Возможный ответ

```json
{"ok":true,"outputs":[{"kind":"awg"},{"kind":"tunnel","protocol":"vless"},{"kind":"tunnel","protocol":"shadowsocks"}]}
```

Для подтверждения клиент передаёт тот же ввод и по одному случайному номеру из 32 строчных
hex-цифр на каждый выход в порядке предпросмотра (1–32). Сервер создаёт новый каталог 0700,
проверяет все имена и виды из JSON ядра и файлы 0600. Публикация идёт без перезаписи под
случайными именами. Для `awg` добавляется поле `conf` вида `awg/az-<id>.conf`, для `tunnel` —
`subscription` вида `sub/az-<id>.sub`. Идентификатор файла генерирует сервер независимо
от номера черновика. VLESS читает плагин vless, Shadowsocks — proxy.

Клиент добавляет выходы в черновик спеки. Импорт не вызывает `apply`. До применения в `awg/`
остаются закрытые отметки с путём, inode и SHA-256, в sessionStorage — только номера.
Отмена, потеря ответа и повторное открытие панели обрабатываются по тем же правилам,
что у xsteer. Очистка проверяет ссылку в спеке, ревизию, владельца, режим, число жёстких
ссылок, inode и хеш. До 128 номеров за вызов, пустой массив означает поиск черновиков
старше суток. При подтверждённом сохранении снимаются отметки используемых профилей.
Пути для удаления клиент не передаёт.

### Редактирование и состояние AWG

Поле выхода `userspace` принимает `auto` (по умолчанию), `required` и `off`. В первом режиме
Steer выбирает модуль Linux или TUN, во втором требует TUN, в третьем требует модуль.
Для TUN на OpenWrt нужны полная сборка, работающая служба и `/dev/net/tun`.
Устройства WARP с транспортом AWG по-прежнему требуют модуль.

`awg_options` читает профиль выхода из сохранённой спеки либо собственный черновик по номеру
`draft`. Редактируются файлы до 256 КиБ в `/etc/steer/awg/`. Секция 0 соответствует
`[Interface]`, следующие секции — `[Peer]` в порядке файла (до восьми). Поля конфигурации
остаются в файле. В ответе нет PrivateKey, PresharedKey, PublicKey. Вместо значений
HeaderProtectionKey, RelayKey, RelayPath панель получает `***`.

| Секция | Поля |
|---|---|
| Interface | Jc, Jmin, Jmax, S1–S4, H1–H4, I1–I5, HeaderProtectionKey, ContentPaddingAddition, RandomTrailers, DisableCookies, RekeyAfterTime, RekeyTimeout, RejectAfterTime, KeepaliveTimeout, MaxHandshakeAttempts |
| Peer | PersistentKeepalive, AdvancedSecurity, RelayKey, RelayPath |

Для изменений передайте в `apply.files` путь и SHA-256 из `awg_options` и массив `awg`
той же длины, что `sections`. Меняются только перечисленные поля, пустая строка удаляет
поле. Все значения — строки. H принимает число или диапазон до 4294967295, интервалы —
число или диапазон до 65535, логические поля — `true` или `false`. Пример для одного пира

```json
{"path":"awg/home.conf","rev":"sha256:…","awg":[{"H1":"100-199","I1":"<b 0xaaff><r 10>"},{"PersistentKeepalive":"off"}]}
```

Конфликт хеша прерывает применение. Для правок профилей и импортированных выходов
диагностика `check` и `apply` скрыта. Состояние приходит в `live.status.outputs[out].awg`.
У TUN доступны `live` и `impl:"userspace"`. У ядерного пути могут дополнительно быть
`peers`, `endpoint`, `handshake_ago` в секундах, `rx` и `tx` в байтах. Отсутствие счётчиков
не означает нулевой трафик.

## Связки DNS с версии 2.7.0

`dns_map` (read) вызывает `steer dns-map`. Необязательные аргументы — `name`, `ip`,
`channel`, `limit` (1–128, по умолчанию 64), `cursor`. Фильтры действуют вместе.
Домен ищется по полному имени без учёта регистра и конечной точки. IPv4 или IPv6 сравнивается
с `ip` и `backend`, канал ищется по точному имени с учётом регистра. Пример ответа

```json
{"ok":true,"schema":1,"running":true,"entries":[{"name":"media.example","ip":"198.18.0.5","family":4,"source":"fake-ip","ttl":null,"backend":"192.0.2.7","channel":"Видео","out":"vpn"}],"next":"f9"}
```

У `real-ip` поле `ttl` содержит оставшиеся секунды, `backend` равно `null`.
Если канал неизвестен, `channel` и `out` равны `null`. При `running:false` резолвер не запущен.
Передавайте строку `next` как непрозрачный `cursor` с теми же фильтрами даже после пустой
страницы. Конец обхода определяется по `next:null`. Между запросами возможны пропуски и повторы.
UI запрашивает по 32 записи только по действию пользователя. Имена раскрывают активность сети.
При `dns.export_map:false` метод возвращает `dnsmap.disabled`, панель скрывает блок.
Настройка не отключает `dns_log`. Видимость определяется по версии ядра и сохранённой спеке.

## 2.5.0

Дополнения к v2. Новые поля необязательны. Отсутствие значения у 2.4.x означает «нет данных». Длинные ответы сокращены. Каждая строка в блоке примеров — отдельный JSON-документ. Имена в скобках — методы `rpc.ts`.

### Менеджер плагинов

`state.plugins_available[]` дополнительно возвращает поля установленного плагина и `latest` из поиска, если известна. `plugin_status {}` (read, `pluginStatus()`) читает локальный `plugin status --json`, без сетевого поиска.

```json
{"ok":true,"plugins_available":[{"id":"vless","name":"VLESS","installed":true,"source":"repo","needs_network":true,"version":"2.4.10","latest":"2.5.0","state":"enabled","update":null,"bad_versions":{"2.5.0":"Таймаут проверки выхода"}}]}
{"ok":true,"plugins":[{"id":"net1","version":"1.9.10","state":"enabled","why":null,"enabled":true,"pinned":false,"pinned_version":null,"auto_update":true,"update":"1.10.0","update_security":true,"bad_versions":{},"used_by":["vless"]}],"auto":{"window":"03:00-05:00","last_check":null,"next":null},"busy":false}
```

`bad_versions` — версия → причина отката, `update` — допустимое обновление или null. Дополнительные поля при наличии в инвентаре — `unsigned` (bool), `yanked` (строка). В подробном статусе также доступны `files_ok` (bool), `files_why` (строка), `prev` (bool). При ошибке менеджера `plugin_status` возвращает `code:"plugin_status"`.

- `plugin_update {"id":"vless"}` или `plugin_update {}` (write, `pluginUpdate(id?)`) запускает ручной `steer plugin update [id] --json`. Это и есть повтор после старого группового отката. Решение о снятии пометок принимает менеджер. Одиночная блокировка может сохраниться.
- `plugin_migrate {}` (write, `pluginMigrate()`) запускает `steer plugin migrate --json` для совместного перехода библиотеки и зависимостей. Только по явному запросу.
- Оба возвращают `{"ok":true,"job":"8a12145e-f850-4bce-b83a-941839846440"}`, ошибки как у plugin_install. Опрос через `plugin_job`, затем перечитать state и plugin_status. При отказе ABI показать действие `plugin_migrate`. Пустой updated означает отсутствие замен.

```json
{"ok":true,"state":"done","log_tail":"Готово.","updated":[{"id":"net1","old":"1.9.10","version":"1.10.0"}]}
{"ok":false,"state":"failed","code":"plugin.lib_abi_breaks","message":"Несовместимый ABI библиотеки. Выполните steer plugin migrate.","action":"plugin_migrate","log_tail":"…"}
```

При обновлении ядра ошибка ABI на шаге plugins сохраняется и при успешной проверке новой версии ядра. В `plugin_job` и `update_status.job` добавляются поля `{"plugin_code":"plugin.lib_abi_breaks","action":"plugin_migrate"}`. Миграция автоматически не запускается.

### Подписки и параметры узлов

`nodes {"out":"eu"}` сохраняет нумерацию ядра для всех форматов, включая Clash/Mihomo. `skipped_other` — число пропусков сверх списка причин. Значения из неизвестного flow не раскрываются. Для HY2 доступны безопасные признаки узла.

```json
{"ok":true,"out":"eu","usable":0,"foreign":1,"skipped":3,"skipped_other":1,"nodes":[],"skipped_reasons":[{"reason":"Неизвестный flow","count":1,"example":"Paris 1"},{"reason":"pinnedPeerCertificateChainSha256: хеш цепочки не поддержан","count":1,"example":""}]}
{"ok":true,"out":"hy","usable":1,"foreign":0,"skipped":0,"skipped_reasons":[],"nodes":[{"index":0,"name":"DE 1","cc":"DE","type":"hysteria2","security":"tls","hop":true,"obfs":"gecko","pinned":true,"insecure":false}]}
```

`subs.items[]` дополнительно содержит `skipped`, `foreign` последнего успешного sub-fetch, если известны. Его `nodes` считает только VLESS. Для количества HY2 используйте `nodes({out}).usable`. Если sub-fetch отклонил все узлы, `apply` и `sub_refresh` могут вернуть `{"ok":false,"code":"download","message":"В подписке нет пригодных узлов. Пропущено 4. Неизвестный flow","rejected":4,"reason":"Неизвестный flow"}`. После неудачного обновления `rejected` и `reason` также доступны в `subs.items[]` до следующей попытки. Счётчики сохранённой подписки не меняются.

Схемы steer 2.5.0 запрещают ключи узла непосредственно в `outputs.*` (`additionalProperties:false`). В спеке остаётся `{"kind":"tunnel","protocol":"vless","subscription":"sub/eu"}`. Настройки хранятся в самом файле узлов. Для локальных файлов до 1 МиБ доступен `node_settings {"out":"eu"}` (read, `nodeSettings(out)`). Форматы редактирования — Xray JSON с VLESS (`format:"xray"`) и строки vless://, hy2:// или hysteria2:// (`format:"uri"`). У других форматов и файлов с URL ответ `{"ok":true,"editable":false}`. Для импорта всех форматов остаётся `apply.files[].text` или `url`. При неверном имени выхода возвращается `invalid_args`, при отсутствии стабильной спеки — `no_source`.

```json
{"ok":true,"editable":true,"format":"xray","path":"sub/eu","rev":"sha256:…","profiles":[{"packetEncoding":"xudp","streamSettings":{"network":"xhttp","security":"tls","tlsSettings":{"serverName":"example.org"},"xhttpSettings":{"mode":"packet-up","xmux":{"maxConcurrency":4,"cMaxReuseTimes":10,"hMaxRequestTimes":"600-900","hMaxReusableSecs":"1800-3000","hKeepAlivePeriod":45},"scMinPostsIntervalMs":"30-50","xPaddingBytes":"100-1000","headers":{"X-Test":"one"},"downloadSettings":{"address":"example.org","port":443,"network":"xhttp","security":"tls","tlsSettings":{"serverName":"example.org"},"xhttpSettings":{"path":"/down","xmux":{"maxConnections":2}}}}}}]}
{"rev":"sha256:…","patch":[],"files":[{"path":"sub/eu","rev":"sha256:…","patch":[{"op":"set","path":[0,"streamSettings","xhttpSettings","xmux","maxConcurrency"],"value":6}]}]}
{"ok":true,"editable":true,"format":"uri","path":"sub/hy","rev":"sha256:…","profiles":[{"ports":"443,2000-3000","hopInterval":30,"initStreamReceiveWindow":16384,"maxStreamReceiveWindow":8388608,"initConnReceiveWindow":65536,"maxConnReceiveWindow":16777216,"maxIdleTimeout":30,"keepAlivePeriod":10,"fastOpen":true,"lazy":true,"disablePathMTUDiscovery":false,"congestion":"reno","obfs":"gecko","pinSHA256":["abababababababababababababababababababababababababababababababab"]}]}
```

Внешний rev — ревизия спеки. Внутренний rev — ревизия файла из node_settings. Внутренний patch принимает set/del относительно `profiles` по индексу в файле среди профилей данного протокола, включая непригодные. Это отдельная нумерация от `nodes.index`. Патч затрагивает все выходы с этим файлом. Один внутренний патч относится к одному протоколу. При set объекта сливаются только переданные поля. При del удаляется указанный ключ с его содержимым. Остальные ключи сохраняются. Заголовки Authorization, Proxy-Authorization, Cookie, Set-Cookie, X-Api-Key доступны только на запись. Ответ как у apply, `conflict` при смене ревизии, `patch` при ошибке поля или значения, `file` при недоступном файле. В одном элементе files только один из patch, text, url.

- VLESS — `packetEncoding` равен `"xudp"` или `""`, удаление возвращает автовыбор. В `streamSettings` также доступны `grpcSettings:{"serviceName":"svc","authority":"example.org","multiMode":true,"user_agent":"client"}`, `tlsSettings.echConfigList` (base64), `realitySettings:{"serverName":"example.org","publicKey":"…","shortId":"ab12","fingerprint":"chrome"}`. У REALITY также password (синоним publicKey), mldsa65Verify. В 2.5.0 для XHTTP предусмотрен включённый по умолчанию xmux. У пустого объекта xmux значения Xray — maxConnections 3, hMaxRequestTimes 600–900, hMaxReusableSecs 1800–3000. Пропущенное поле при чтении не создаётся. Лимиты и интервал — целые 0…2147483647 или строки «от-до», hKeepAlivePeriod — целое со знаком. Нельзя два положительных maxConnections и maxConcurrency. xPaddingBytes до 65535. Заголовки строковые, без Host и управляющих символов. Суммарно до 191 байта, включая двоеточие и перевод строки каждой пары и служебную метку. У downloadSettings обязателен адрес, порт 1–65535 и network xhttp или splithttp. Запрещены вложенное скачивание и stream-one со скачиванием.
- Для VLESS в Xray JSON используйте путь из ответа. При наличии `xhttpSettings.extra` параметры xmux, интервал, набивка, заголовки и скачивание задаются внутри extra. При `format:"uri"` правьте отдельные поля действующего транспорта и защиты. В ссылке у gRPC доступны serviceName, authority и multiMode. user_agent, смена транспорта или защиты, а также псевдонимы password и pqv на верхнем уровне доступны в JSON. В ссылке параметры XHTTP проецируются непосредственно в xhttpSettings, при записи кодируются в extra.
- HY2 — до восьми портов или диапазонов 1–65535, hopInterval 5–3600 с (целое либо строка «от-до»), окна 16384–67108864 байт, начальное ≤ максимального, maxIdleTimeout 4–120 с, keepAlivePeriod 2–60 с (ядро ограничит третью простоя), congestion bbr/reno. obfs plain/salamander/gecko, `obfs-password` 4–128 байт только на запись. Также доступны maxHopInterval (5–3600 с при числовом hopInterval), disableGSO (bool), minPacketSize и maxPacketSize Gecko (1–2048 байт). pinSHA256 — 1–4 отпечатка листа по 32 байта в hex. Удаление поля возвращает умолчание.

### Демон и DNS

`live.status` и `dns_log` сохраняют поля ядра без фильтрации, включая сведения об устаревании замеров, если они есть. Отдельной настройки conntrack в схеме нет.

## Чтение

### `state` → состояние для первого экрана
```jsonc
{ "ok": true,
  "mode": "write" | "readonly_splify2" | "readonly_unverified" | "no_core" | "no_source",
  "reasons": ["…по-русски…"],          // почему не write
  "rev": "sha256:…" | "absent" | null,  // хеш байтов, подтверждённое отсутствие или нет ревизии
  "spec": { …исходное дерево… } | null, // null — нет подтверждённого источника
  "spec_error": "…",                    // если spec не прочитан
  "core": { "version": "2.3.0", "running": true, "enabled": true },
  "plugins": { "awg": "…", "vless": "…", … }, // установленные плагины ядра
  "plugins_available": [{ "id":"vless", "name":"VLESS", "version":"2.3.0", "source":"seed", "needs_network":false, "installed":false }],
  "kinds": ["direct","block","interface","awg","group","tunnel", …] // steer spec-schema: доступные виды выходов
}
```
`mode: write` — только когда splify2 точно не установлен, ядро умеет `spec source`, файл — стандартный
`/etc/steer/spec.yaml`. Если лежит только `spec.json` — `no_source` с причиной (миграцию не делаем).

На чистой установке `state` возвращает `mode:"write"`, `rev:"absent"`, `spec:{"version":2}`.
Это исходное дерево **только для первого `apply`**: само чтение не создаёт файл и не включает службу.
Нужны исполняемый клиент, доверенный `/etc/steer`, подтверждённое отсутствие splify2, обоих файлов
спеки и `.steer-ui-pending`, остановленная служба и недоступный сокет. Если это нельзя подтвердить,
панель остаётся в режиме просмотра и указывает причину в `reasons`.

`plugins_available` — массив, отсортированный по `id`. `id`, `name`, `version` — строки;
`source` — `seed` или `repo`; `needs_network` и `installed` — логические значения. `version` — версия
кандидата; точная установленная версия — в `plugins[id]`. Установленный плагин остаётся в списке
для снятия, даже если его репозитория уже нет (тогда версия установленная, `needs_network:true`,
источник `seed` для происхождения из семени, иначе `repo`; это **не гарантия** повторной установки).
`seed` у неустановленного означает, что под совместимую версию есть локальный архив ожидаемого размера;
менеджер проверяет подпись и целостность при установке. `needs_network` учитывает системные пакеты
(в частности kmod у `awg`) и ещё не установленные зависимости. Для `repo` значение всегда `true`.
Недоступный/несовместимый кандидат не добавляется по одному только имени; при недоступности
менеджера массив пуст. Неполученный сетевой каталог не мешает показать проверенное семя.

### `live` → опрос каждые ~3 с (один вызов на весь экран)
```jsonc
{ "ok": true, "at": 1796323416,
  "status": { …`steer status --json` как есть… },   // outputs{name:{up,failed,unavail,reason,…}}, channels[{name,out,bytes,down_bytes,…}]
  "diag": { "warn": 0, "fail": 1 },                   // счётчики из последнего diag (кэш бэкенда ≤ 60 с)
  "hosts": [ { "mac": "aa:…", "ip": "192.168.1.50", "name": "Pixel-7" } ], // DHCP-аренды + /etc/ethers
  "ifaces": [ { "name": "wg0", "up": true, "kind": "wireguard" } ]       // netifd/ip link: для выбора устройства у interface
}
```

### `diag` → `steer diag --json` как есть (`checks[{id,verdict,what,why}]`, `warn`, `fail`).
### `explain` `{ target }` → `{ ok, text, rule?, output?, dns? }` — `steer explain`: target — домен (ASCII/IDN) или IP, валидировать.
### `dns_log` → `steer ctl dns-log` как есть (апстримы: name,url,proto,via,state,ok,fail,last_ms; последние имена).
### `nodes` `{out: string}` → узлы подписки (read)

`out` — ключ в `state.spec.outputs`, у которого `kind: tunnel`. Это **имя выхода**, не протокол, файл или URL. Используется сохранённая `spec.yaml`. Таймаут команды списка — 5 с, без скачивания и probe.

```json
{"ok":true,"out":"europe","usable":1,"skipped":2,"foreign":3,
 "skipped_reasons":[{"reason":"reality без pbk","count":2,"example":"Paris 1"}],
 "nodes":[{"index":0,"name":"Berlin 2","cc":"DE","type":"ws","security":"tls","excluded":true}]}
```

Счётчики и `index` — целые числа. Нумерация с 0 среди пригодных узлов; исключённые сохраняют номер и получают `excluded:true`, иначе ключ отсутствует. `cc` — двухбуквенный код или `""`; `name`, `type`, `security`, `reason`, `example` — строки. Если у узла нет безопасной подписи, `name:""`: показывайте «Узел №…» по `index`. Небезопасный пример тоже заменяется пустой строкой; причины, в которые ядро подставляет данные подписки, обобщаются. Пустой список при прочитанной подписке — успех. Не добавлять `host`, `port`, пути, ссылки, ключи или сырой вывод в эту форму, в том числе в ошибки.

`vless` → `vless-nodes`, `hysteria2` → `hysteria2-nodes`, `trojan|shadowsocks|socks|http|vmess` → `proxy-nodes`. Команда получает `out` и `--spec /etc/steer/spec.yaml`. Все отказы — ровно `{ok:false,code,message}`. При непрочитанной подписке — `no_subscription`: «Не удалось прочитать подписку выхода. Возможно, она ещё не скачана.» Другие коды: `invalid_args` (не имя туннельного выхода), `no_source` (нет стабильной спеки), `unsupported_protocol` (нет команды), `nodes` (например, таймаут или некорректный ответ).

### `subs {}` → подписки из текущей спеки (read)

Одна строка на `sub/…`, даже если файл используют несколько выходов. `host` — только хост с необязательным портом и маской. Ни путь URL, ни параметры, ни ответ панели/HWID не возвращаются.

```json
{"ok":true,"items":[{"path":"sub/eu","outputs":["de","nl"],"known":true,"host":"panel.example.net/…","every":86400,"at":1796323416,"ok":true,"code":"updated","message":"Подписка обновлена.","nodes":3}]}
```

`every` — секунды, `at` — время последней попытки (Unix, в том числе при отказе); `ok/code/message` относятся к этой попытке, а не к доступности узлов. `nodes` — `usable` (пригодные VLESS-узлы) из `sub-fetch`, не число живых серверов; `null`, если неизвестно. Для старого или вручную введённого файла: `known:false, host:"", every:0, at:0, ok:null, code:"", message:"", nodes:null`.

### `sub_set {path, every}` и `sub_refresh {path}` (write)

- `sub_set` → `{ok:true}`. Интервал строго `0` (выкл.), `21600`, `43200` или `86400`. Оба метода принимают только точный путь `sub/…` из `outputs.*.subscription`. Отказы: `invalid_args`, `no_url` (нужно один раз применить файл со ссылкой), `readonly`, `busy`.
- `sub_refresh` → `{ok:true,changed:0|1}`. Синхронно, даже если `every:0`; до 40 с на загрузку и 20 с на `ctl reload`. При `download` прежний файл не меняется. При подтверждённом отказе `reload` замена откатывается; потеря ответа — `unknown`, см. журнал ниже.
- `apply` хранит ссылки отдельно от спеки, в `/etc/steer/ui-subs.json` (0600), в той же транзакции, что и файл подписки. Новая ссылка включает интервал 86400, повтор той же ссылки сохраняет интервал. Ввод текста вместо ссылки и удаление последней ссылки на файл из спеки убирают запись.
- Cron раз в 30 минут запускает `/usr/libexec/steer-ui-sub-refresh`. Он берёт общий flock с RPC/apply, пропускает выключенные подписки и те, для которых интервал ещё не истёк. Один файл скачивается один раз независимо от числа выходов. Сравнение — SHA-256; только при изменениях отправляется один `steer ctl --socket /etc/steer/steer.sock reload` за проход, без `apply` и без перезапуска службы. Ядро включает содержимое `subscription` (`x-watch` в схемах плагинов) в подпись запуска помощника и обновляет затронутые туннели.
- Используется `steer sub-fetch URL --out ВРЕМЕННЫЙ_ФАЙЛ`; общий загрузчик (curl → uclient-fetch → wget) используется только при отсутствии команды, а не после отказа панели или проверки узлов. Данные попадают на место через `rename`. Установка пакета и `sub_set` идемпотентно устанавливают помеченную строку в `/etc/crontabs/root`; снятие пакета удаляет только её.

### `catalog` → каталог списков splify2-lists
```jsonc
{ "ok": true, "version": "2026-12-03_02-07", "base_url": "…", "source": "https://…/lists.json", "default_source": "https://…/lists.json",
  "entries": [ { "id":"itdoginfo:youtube", "name":"YouTube", "category":"video", "file":"itdoginfo/youtube.srs",
                 "format":"srs"|"domains"|"prefixes", "url":"https://…", "present": true, "count": 412 } ] }
```
Источник — `lists.json` релиза splify2/splify2-lists или свой манифест того же формата (`lists_source`; кэш на
роутере `/etc/steer/lists/lists.json`, обновляется `fetch_lists`). `source` — откуда сейчас скачивается манифест,
`default_source` — исходный адрес. `present` — файл лежит в `/etc/steer/lists/<file>`. Категория — поле каталога или
сопоставление бэкенда (video, social, messengers, ai, games, cloud, other).

### `plugin_job` `{ job }` — состояние задания (read)

`job` — непрозрачная строка из ответа `plugin_install`/`plugin_remove`. Возможные ответы:

```jsonc
{ "ok": true,  "state": "running", "log_tail": "Проверка подписи…" }
{ "ok": true,  "state": "done",    "log_tail": "…", "version": "2.3.0" }
{ "ok": false, "state": "failed",  "log_tail": "…", "code": "plugin.no_space_root", "message": "Нет места для установки плагина." }
```

`log_tail` — строка до 4096 байт; пока нет вывода, содержит название операции. `version` необязательна:
только на успехе, если ядро сообщило версию именно этого плагина. Удаление её не возвращает.
`failed` может содержать `detail`. Некорректный токен → `invalid_args`, неизвестный или уже вытесненный
→ `job_not_found`: обычный отказ **без** `state`. При `done` **или** `failed` прекратить опрос и
заново запросить `state`, не вычислять виды вручную. Таймаут не повод автоматически повторять установку.

## Запись

### `apply` `{ rev, patch, files? }`
```jsonc
patch: [
  { "op": "set",    "path": ["rules", 2, "enabled"], "value": false },
  { "op": "del",    "path": ["dns", "upstreams", "cf"] },
  { "op": "insert", "path": ["rules", 0], "value": { …правило… } },   // вставка в массив по индексу
  { "op": "move",   "path": ["rules", 3], "to": 0 }                   // перестановка в массиве
]
files: [                                  // необязательно; пути ТОЛЬКО внутри белого списка каталогов
  { "path": "lists/user/my-sites.lst", "text": "example.com\n…" },   // свой список
  { "path": "lists/itdoginfo/youtube.srs", "url": "https://github.com/…" }, // каталог: докачать, если нет
  { "path": "awg/home.conf", "text": "[Interface]…" },               // замена AWG/WG до 2.7.0
  { "path": "sub/nl", "url": "https://panel/sub/…" }                 // подписка туннеля
]
```
Белый список: `lists/`, `awg/`, `xsteer/`, `sub/` под `/etc/steer`; без `..`, без симлинков наружу; лимиты
(текст ≤ 1 МиБ, скачивание общим загрузчиком ≤ 8 МиБ, через sub-fetch ≤ 64 МиБ, только https, таймаут). Порядок: замок → сверить `rev` с текущим файлом
(не совпал — `{ok:false, code:"conflict", rev:<текущая>}`) → `steer spec source --json` текущего файла →
применить патч (неверный путь/тип — `code:"patch"`) → записать файлы во временные → JSON-текстом во
временный `spec.yaml` рядом → `steer ctl check` (отказ — `code:"check"`, `detail` — текст ядра, ничего не
меняется) → переименовать файлы и спеку атомарно (бэкап прежней `spec.yaml.prev`) → `steer ctl apply`
(отказ — откат к бэкапу и `code:"apply"`) → `{ ok:true, rev:<новая>, warn? }`.
При `mode != write` — `code:"readonly"`.

**Первая запись (`rev:"absent"`).** Под тем же `flock` патч накладывается на `{"version":2}`;
даже пустой патч создаёт спеку. Проверка — `steer apply --dry-run --spec <кандидат>` без демона.
После повторной проверки условий бэкенд записывает `.steer-ui-pending`, атомарно создаёт
`spec.yaml` (root, `0600`) без замены существующего имени, публикует вложения, вызывает
`/etc/init.d/steer enable` и `start`. Успех требует ответа `ctl version` со стандартным `spec_path`
в течение примерно 15 с после старта. Возвращается обычная `sha256:…`; `spec.yaml.prev` не создаётся.
Если спеку раньше создал другой писатель, результат — `conflict`: его файл, вложения и служба
не меняются. При отказе проверки или запуска первая запись отменяется, служба остаётся
остановленной и без автозапуска. Если откат подтвердить нельзя — `unknown`, журнал сохраняется.

После сбоя питания восстановление ручное, как у обычного `apply` (см. ниже). Строка `spec.yaml`
с `bootstrap:true` и `old:null` обозначает первое создание. Сверьте `tmp` и `dst`: при публикации
это жёсткие ссылки на один inode. **Не удаляйте чужой `dst`**: журнал мог появиться до публикации.
Для отката опубликованного кандидата остановите и отключите службу перед восстановлением файлов;
при подтверждении успеха проверьте `enabled`, `running`, путь демона и содержимое файлов.

### `select` — выбор члена группы без `apply` (write)

`{ "group":"eu", "member":"nl" }` → `steer ctl select eu nl`; `{ "group":"eu", "auto":true }` → `steer ctl select eu --auto`.
В исходной спеке `outputs[group].kind` должен быть `group`, а `member` — непосредственно в `members`.
`manual` принимает только выбор члена; `order` (включая умолчание) и `latency` также принимают `auto`; `balance` не поддерживается.
Ровно одна из двух форм. Успех: `{ "ok":true }`; новое фактическое состояние читать через `live`.
Неверная форма/чужой член: `invalid_args`; недоступная команда или отказ ядра (в том числе старой версии): `select`, с `detail` при наличии. Действуют обычные `readonly`, `busy` и проверка права записи.

### `plugin_install` / `plugin_remove` `{ id }` — установка / снятие (write)

Только идентификатор из `state.plugins_available`, без версии, URL, пути и флагов. При приёме обе
операции отвечают `{ "ok":true, "job":"<UUID>" }`. Это квитанция, не подтверждение установки.
До завершения повтор **той же операции для того же id** вернёт ту же квитанцию; другая операция
или запись панели — `busy`. Читать состояние и опрашивать `plugin_job` можно во время работы.
Установка установленного → `already_installed`, снятие известного, но не установленного →
`not_installed`; чужой id → `unavailable`, недопустимое имя → `invalid_args`.

Если вид установленного плагина нужен текущей спеке, удаление **не запускается**:
`{ "ok":false, "code":"in_use", "message":"Плагин нужен выходам текущей спеки.", "detail":"nl, de" }`.
Сверяются `kinds` установленного манифеста, в том числе `tunnel:<protocol>`; без достоверной спеки
или сведений о видах снятие запрещено. Финальную проверку, в том числе зависимых плагинов, делает
сам менеджер. Настройки плагина не удаляются (`--force` и `--purge` не применяются).

### `fetch_lists` → обновить `lists.json` и уже используемые файлы каталога; `{ ok, updated, failed[] }`.
Исходники правленых списков тоже обновляются, а сами списки пересобираются с теми же правками; имя списка,
который не пересобрался, попадает в `failed`.
### `lists_source` `{ url?: "https://…", reset?: true }` → `{ ok, source, default_source }` (write).
Свой манифест каталога хранится в `/etc/steer/ui-lists-source.json`; `reset` или исходный адрес возвращают
splify2-lists. Без параметров — только читает. Каталог по новому адресу скачивает следующий `fetch_lists`.
### `list_view` `{ name, list, q?, limit? }` → состав списка (read).
`list` — объект списка из черновика спеки. Читаются только файлы под `/etc/steer/lists` (`.srs` — через
`steer srs-read`). Ответ: `{ ok, base, edit, missing[], total:{domains,prefixes}, found, truncated, domains[], prefixes[] }`,
не больше 5000 строк; `q` ищет подстроку. Если список уже собран из правок, `base` — его исходник, а
`edit` — `{ base, add[], remove[] }`.

**Правка списка.** Исходник (каталог, ссылка, свой файл) не меняется. Панель кладёт правки в
`lists/ui-edit/<имя>.json` (`{ base, add, remove }`) обычным вложением `apply`, а спека ссылается на
`lists/ui-edit/<имя>.lst` и `<имя>.ip.lst`: их собирает бэкенд при применении и после каждого `fetch_lists`
(исходник − `remove` + `add`). Сами эти файлы прислать нельзя. Если часть опустела, в файле остаётся заглушка,
которая ничего не совпадает (`empty.steer-ui.invalid`, `192.0.2.255/32`): пустой файл ядро не примет.
### `engine` `{ action: "start"|"stop"|"restart" }` → `/etc/init.d/steer …`; `{ ok, running }`.

### `awg_status {}` (read) и `awg_install {}` (write)

`awg_status` возвращает `{ok, loaded, installed:{kmod,tools,luci}, board:{version,arch,target}, available, url_host:"github.com", reason?, job}`. `loaded` проверяет `/sys/module/amneziawg`; `installed.luci` означает `luci-proto-amneziawg`. `target` сохраняет вид `mediatek/filogic`. Проверка наличия kmod — HTTPS HEAD с таймаутом 5 с, результат кэшируется на час в закрытом каталоге заданий в `/tmp`, только для того же ассета. `false` означает отсутствие сборки или неподдерживаемую прошивку (включая SNAPSHOT); `null` — не удалось проверить GitHub. Чтение не запускает установку.

`awg_install` не принимает URL, имён пакетов и параметров платы. При загруженном модуле — `{ok:true,unchanged:true}`, иначе — `{ok:true,job}`. Вне режима записи — `readonly`. На подтверждённо чистой установке (`state.rev:"absent"`) можно подготовить модуль до первого применения; спеку и состояние запуска службы это не меняет. Опрос через `plugin_job {job}`: `running` с текущим шагом, `done` либо `failed` с русской причиной. `awg_status.job` позволяет восстановить опрос при возврате на страницу, пока последняя операция в очереди — установка AmneziaWG. Блокировка общая с `apply` и заданиями плагинов.

По явному запросу панель обновляет индекс apk/opkg, скачивает **не подписанные OpenWrt** пакеты только из `Slava-Shchipunov/awg-openwrt` (релиз `v<version>`, точное совпадение архитектуры, target и subtarget). Исходный URL — только HTTPS; лимиты — 8 МиБ и 45 с на пакет. Curl запрещает переход на HTTP. Без curl редиректами управляет uclient-fetch или wget: тот же запрет не гарантирован. При наличии `luci-base` дополнительно ставятся протокол LuCI и русский перевод. Для APK используется `add --allow-untrusted` с локальными файлами, для IPK — `opkg install`. Если opkg отказал только из-за `kernel (= …)` (прошивка собрана не как официальная) и `amneziawg.ko` в пакете лежит ровно под `uname -r`, модуль ставится с `--force-depends`; под другое ядро — отказ `kernel` без попытки. Если `modprobe` не прошёл, а `kmod-udptunnel4/6` или `kmod-crypto-lib-chacha20poly1305/curve25519` не стоят, они доставляются и `modprobe` повторяется. После `modprobe` проверяется наличие модуля; только работающая служба Steer получает `reload`. Первый выбор транспорта в «Включить WARP» также считается запросом установки; открытие раздела или редактирование конфига — нет.

## Отличия реализации

- **Доступ.** Единственная ACL-группа — `luci-app-steer`. `engine` управляет службой и требует **write**. Изменяющий метод rpcd асинхронно проверяет у `session.access` право на запись той же сессии. Переданные клиентом флаги прав не принимаются. Без веб-сессии изменение доступно локальному peer `root`. Ошибки типов параметров верхнего уровня или незнакомые параметры самого ubus могут быть отклонены rpcd **до** обработчика (`Invalid argument`, без JSON-конверта). В `state.spec` маскируются ключ и сертификат xsteer. Остальная спека может содержать секреты. Выдавайте read только доверенным пользователям.
- **Источник и ядро.** Используется только `spec source --json`, без `convert`. Вне описанного чистого состояния при отсутствии читаемого исходника `spec:null`, при отсутствии проверяемого файла `rev:null`. Одновременные `spec.json` и `spec.yaml`, чужой путь работающего демона, сомнительные права каталогов/БД или незавершённая транзакция не дают права на запись. Стандартную спеку можно прочитать при остановленной службе; для `apply` требуется подтверждение `spec_path` от живого демона. `start` при уже работающем демоне и `stop` при уже остановленном — идемпотентные ответы без перезапуска.
- **Чтение.** В ядре 2.3.0 отдельный `diag --json` может отсутствовать: читаем JSON в `stdout` из конвертов `ctl status`, `ctl diag`, `ctl dns-log`. Ненулевой `fail` в валидной диагностике — не ошибка RPC. Свежие счётчики хранятся в памяти rpcd; перезапуск сбрасывает кэш. Для Unicode-доменов используется `idn2` перед передачей ASCII-имени в ctl. В арендах без имени `name:""`, в `/etc/ethers` с именем без известного адреса `ip:""`.
- **Патч и файлы.** Пути непустые, ключ объекта — строка, индекс массива — целое число. `set` создаёт конечный ключ, но не промежуточный контейнер; `insert` допускает индекс длины массива. Пустые `patch` и `files` при совпавшем хеше не меняют ревизию и спеку; из реестра подписок удаляются осиротевшие записи. Лимиты: тело спеки 1 МиБ (предел ctl), 4096 операций, глубина пути до 64, до 32 вложений. Компоненты имён файлов — ASCII, без скрытых имён и **любых** симлинков; каталоги и существующие файлы должны принадлежать root и не допускать запись группы/остальных. `lists/lists.json` зарезервирован для `fetch_lists`. Загрузка существующего списка через `apply` пропускается; подписка через `sub/` может обновляться. Ссылка должна быть HTTPS; для curl допускаются только HTTPS-редиректы (не более четырёх), у uclient-fetch и wget используются штатные редиректы в пределах общего таймаута, у sub-fetch их обрабатывает ядро; общий бюджет скачивания `apply` — 20 с. Сам транспорт ubus/uhttpd может ограничить размер запроса ниже теоретического предела вложений.
- **Проверка и фиксация.** `ctl check` не принимает карту вложений. Поэтому в копии кандидата **только для проверки** строковые ссылки, точно совпадающие с `path`, `./path` или `/etc/steer/path`, подменяются путями подготовленных файлов. На диск и в `ctl apply` передаётся исходная пропатченная спека **без этих замен**; ядро повторно проверяет её по конечным путям. Публикация атомарна для каждого файла, а не для нескольких каталогов одновременно. Замок сериализует записи панели, но не сторонние редакторы. Предсказуемый отказ `check` не публикует ничего; подтверждённый отказ `apply` откатывает и спеку, и файлы. Замок `steer-ui.lock` остаётся на диске: не удаляйте его для разблокировки, блокировка привязана к дескриптору.
- **Потеря подтверждения.** Таймаут не означает, что ядро остановилось. При неподтверждённом `apply`/`reload` возвращается `unknown`: повторная запись блокируется, `.steer-ui-pending` и временные файлы оставляются на роутере. Это журнал для ручной сверки, не автоматический откат при потере питания. Сначала убедитесь, что демон закончил запрос, сопоставьте активные файлы и состояние ядра. В журнале `dst` — назначение, `old` — сохранённый прежний файл (`null` означает, что его не было); `spec.yaml.prev` — прежняя спека после успешной публикации. До восстановления не удаляйте резервные файлы и не отправляйте команду повторно. Только после сверки и восстановления удаляйте маркер и оставшиеся временные файлы.
- **Каталог.** До первой загрузки используется упакованный снимок релиза. Повреждённый кэш не маскируется снимком. Для бинарных SRS из манифеста `*.srs.lst` локальное имя оканчивается на `.srs`; `url` остаётся издательским. `count:null`, если издатель не сообщил число записей. `fetch_lists` обновляет манифест и сверяет только файлы, на которые ссылается текущая спека. `updated` — число изменившихся файлов данных, без манифеста; совпадающие байты не переписываются. `failed` содержит id не обновлённых записей; отказ получения/разбора манифеста — `ok:false` и `failed:["lists.json"]`. Предыдущие данные сохраняются при отказе загрузки; сеть не перезапускается.

- **Источники плагинов в 2.3.0.** Команды — `steer plugin list --json` (установленные), `steer plugin search --json` (совместимые строки подключённых репозиториев). Отдельной команды списка семени нет. Для семени вызывается тот же `search` с временным представлением `repos.d`: официальный `splify2` без сетевого URL, отдельный кэш и ссылка на актуальное состояние менеджера. CLI сам проверяет подпись индекса и совместимость. Панель сверяет наличие архива из `/usr/share/steer/seed/index.json`: после установки ядро удаляет `.s2p`, но не запись в индексе. Сетевой поиск ограничен 5 с на вызов; недоступные строки не подменяются статическим каталогом.
- **Установка и доверие.** Для сетевого кандидата — `steer plugin install <id> --json`; для семени — `steer plugin ensure <id> --json`: если репозиторий не дал установку, эта команда повторяет её по подписанному локальному индексу вместе с зависимостями. При доступной сети менеджер вправе выбрать версию из репозитория: `needs_network:false` означает «можно без сети», а не запрет попытки подключения. Если из семени уже удалена зависимость, может потребоваться сеть. Сторонний источник подключают командой `steer plugin repo add <url> <16-hex-id> --key-file <pub>`; она привязывает **один** ключ к индексу и архивам. Панель не загружает ключи, не разрешает `--unsigned` и не принимает репозиторий от клиента.
- **Задания.** В ядре `--job` поддерживается для установки/ensure, но не для удаления. Чтобы формы ответов и таймаут были одинаковы, панель запускает обе команды в своём фоновом задании; снятие — `steer plugin remove <id> --json`. Менеджер сам делает `plugin-reload`/проверку здоровья там, где это предусмотрено; панель не перезапускает сеть или службу. `state` перечитывает `spec-schema --json`; вид, встроенный в ядро (например `awg`) или общий для нескольких протоколов (`tunnel`), не обязан исчезнуть при снятии одного плагина. Ход и результат хранятся в закрытом каталоге `/tmp/steer-ui-plugins` (до 16 квитанций, переживают перезапуск rpcd, не перезагрузку роутера). Файловый замок действует и без опроса. Таймаут CLI — 600 с, затем 2 с до принудительной остановки; `timeout`/`job_lost` требуют сверки `state`. Код ошибки менеджера сохраняется, например `plugin.busy` (занят менеджер плагинов), `plugin.package_failed` / `plugin.packages_failed` (отказ apk/opkg), `plugin.no_space_root`, `plugin.archive_download`; UI показывает русское `message`, а не интерпретирует stderr.

## Зона fw4

`firewall.steer_ui_zone` (`zone`): `type=luci-app-steer` (метка владельца), `name=steer`, `input=REJECT`, `output=ACCEPT`, `forward=REJECT`, `masq=0`, `mtu_fix=1`. `list device` — отсортированная разность без повторов: `steer outputs --devices` минус `steer outputs --devices --kind interface` (точные имена), в обоих случаях с `--spec /etc/steer/spec.yaml`. Это устройства **развёрнутой спеки**, а не снимок поднятых линков: пересозданный линк с тем же именем уже покрыт правилами. `network` и `masq6` не задаются. `firewall.steer_ui_lan` (`forwarding`): `type=luci-app-steer`, `src=lan`, `dest=steer`. Direct и block не имеют устройства, group не создаёт своего. IPv4 masquerade для WARP/AWG ставит Steer (`out_nat4_by_steer`). Для VLESS, Hysteria2 и proxy адрес клиента не выходит за пределы локального прокси, поэтому `nat:false` нормально; в xsteer NAT скрыл бы пир от AllowedIPs. Зона нужна для forwarding, а не для второго NAT.

Для выходов `kind: interface` панель создаёт отдельную зону `steer_if` (`firewall.steer_ui_ifzone`) и forwarding `lan` → `steer_if` (`firewall.steer_ui_iflan`). Политики и `mtu_fix` те же, но `masq=1` для IPv4; `masq6` не включается. По `ubus call network.interface dump` панель сопоставляет устройство с `l3_device` или `device` и указывает имя интерфейса в `list network`; если соответствия нет — использует `list device`. Loopback и устройства, уже входящие в пользовательскую зону через `network`, `device` или `subnet`, пропускаются. Когда непокрытых выходов не остаётся, обе секции `steer_if` удаляются.

Сверка — после подтверждённого непустого `apply`, при установке/обновлении и загрузке (`S99steer-ui-firewall`), а также при `net` hotplug `add`, `remove`, `move`. Последние два пути проверяют режим записи и ждут замок спеки. Отдельный `flock` сериализует изменение fw4, включая удаление. Без устройств зона `steer` впервые не создаётся; уже созданная очищается от устаревших `device`. Ошибка любой команды инвентаризации сохраняет прежний список. Чужие секции (в том числе с именем зоны `steer` или `steer_if`) не присваиваются. Изменения готовятся в закрытом каталоге UCI; при незавершённых `uci changes firewall` сверка отказывает, чтобы не закоммитить их за пользователя.

`fw4 reload` выполняется при изменении конфигурации либо для повтора ранее неудавшейся перезагрузки. После подтверждения ядра ошибка зоны не откатывает `apply`: ответ остаётся `{ok:true,rev,warn}`. После исправления причины можно повторить `/etc/init.d/steer-ui-firewall start`. Панель не скрывает проверки из `diag`. При удалении `prerm` и идемпотентный `postrm` (APK: `pre-deinstall` / `post-deinstall`) чистят только свои помеченные секции обеих зон и их forwarding; снимите или сохраните отложенные изменения `firewall` до удаления.

### Установка ядра на чистом роутере (`mode: "no_core"`)

- `core_status {}` (read) → `{ok, installed, arch, mgr, version?, latest?, job?}`. `mgr` — `apk` или `opkg`, `arch` — `DISTRIB_ARCH` либо `null`. `latest` — версия из `dist/VERSION`, результат проверки кэшируется на час; без сети это поле может отсутствовать.
- `core_install {}` (write) → `{ok:true, job:"<id>"}`. Ставит только `steer-core`. Пока установка идёт, повторный запрос возвращает тот же ID, даже если бинарник уже распакован. После установки отказ — `installed`.
- `plugin_job {job:"<id>"}` → обычная квитанция задания плюс `phase` (`download`, `install`, `start`, `done` или `failed`) и `message`. `core_status.job`, если есть, содержит `{id,state,phase,message}`. Фаза `start` включает автозапуск, **не запускает службу**: спеку создаёт первое применение с `rev:"absent"`.

## Обновление ядра и панели

### `update_status` `{ "force"?: bool }` (read)

```json
{
  "ok": true,
  "core": {"installed": true, "version": "2.9.9", "latest": "2.10.0", "available": true},
  "ui": {"version": "0.1.0-r9", "latest": "0.1.0-r10", "available": true},
  "job": null
}
```

`version` и `latest` равны `null`, если версию не удалось определить. `available`
требует двух известных версий и строго более новой `latest`; для ядра также
требуется `installed:true`. Компоненты `x.y.z` и ревизия пакета `rN` сравниваются
численно. Версия панели читается из локальной базы `apk` или `opkg`; запись
`0.1.0-9` из `opkg` возвращается как `0.1.0-r9`. Файлы `VERSION` ядра и панели
кэшируются независимо на час, включая неудачную проверку. При `force:true`
версии запрашиваются заново и кэши перезаписываются, кроме записей моложе
15 секунд. Без `force` или при `force:false` действует обычный часовой кэш. `job` содержит
`{id,state,step,message}`, если последнее задание в общей очереди — обновление.

### `update_run` `{ "target": "core" | "ui" }` (write)

Запрос `{"target":"core"}` или `{"target":"ui"}` быстро запускает фоновую
проверку и установку; версию, URL и имя пакета клиент не передаёт.

```json
{"ok":true,"job":"8a12145e-f850-4bce-b83a-941839846440"}
```

Повтор для того же активного `target` возвращает тот же ID, другой запрос
установки или обновления — `busy`. `core` без установленного ядра возвращает
`not_installed`; неверный `target` — `invalid_args`. Ошибка запуска имеет форму
`{"ok":false,"code":"busy","message":"Другая запись ещё выполняется."}`.

Опрос: `plugin_job {"job":"8a12145e-f850-4bce-b83a-941839846440"}`. У обновлений
`state` — `running`, `done` или `failed`, а `step` — текущий или последний
выполненный этап: `download`, `install`, для ядра также `plugins` и `verify`.
Воркер читает актуальный `VERSION` перед скачиванием пакета; без более новой
версии квитанция содержит `state:"failed", code:"no_update"` и пакет не скачивается.
Для ядра отказ `steer plugin update` не отменяет обновление: если версия ядра
подтверждена, квитанция будет `done` с предупреждением в `message`.

При обновлении панели устанавливается `luci-app-steer-<version>.apk` или
`luci-app-steer_<version>_all.ipk`. После успешной установки сначала записывается
квитанция, затем примерно через две секунды отдельно запускается перезапуск
`rpcd`. Опрос может кратковременно прерваться; после восстановления связи
квитанцию можно прочитать по тому же ID. `done` подтверждает установку, а не
завершение перезапуска `rpcd`.

Мастер импорта ZapretManager (`migrate_zm`, `zm_migrate_*`): [контракт и ограничения](zm-migrate.md).

## Zapret2

Все методы — `steer-ui.zapret2_*`. Чтение: `zapret2_status`, `zapret2_results`; остальное — запись.
Тест, автоподбор и установка идут фоновым заданием (`steer-ui-zapret2`), одно за раз: второе получает `busy`.

- `zapret2_status {}` → `{ ok, installed, zapret1, busy, format: "none"|"sections"|"legacy", version?, service?,
  groups: { main[], youtube[] } (кандидаты: name, source, on, missing?), gvideo[], gvideo_on, discord?, game?,
  catalog, tester, progress (ход задания), results (сводка по ключам), auto { time, mode, youtube, nochange, log, last_main, last_youtube },
  domains, custom_domains, custom }`. Заодно снимает зависшее задание (`recover`).
- `zapret2_results { key }` → `{ ok, results | null }` — полный результат теста по ключу режима (`v`, `youtube_ipid_gv3`…).
- `zapret2_test { mode, extra?, domains?, custom? }` — `mode` из `current, domain, v, flowseal, v_flowseal, youtube,
  custom, custom_dom, custom_yt, gvonly`; `extra` — `ipid`, `gvN`/`gvall` для YouTube и `<база>[,ipid]` для `gvonly`.
  `domains` (для `domain`/`custom_dom`) и `custom` (строки `#имя` и аргументы nfqws2) сохраняются в настройках.
- `zapret2_stop {}` — остановить идущий тест; без теста — `idle`.
- `zapret2_apply { name, key? | group? }` — применить стратегию из результатов (`key`) или из конфига (`group`: `main`/`youtube`).
  После применения — контрольная проба; открылось меньше прежнего — откат.
- `zapret2_auto { time, mode, youtube, nochange }` — расписание автоподбора (`time` ЧЧ:ММ или пусто — снять);
  `{ run: true }` — запустить автоподбор сейчас.
- `zapret2_install { update? }` — установить zapret2 из выпуска `alex0310/zapret2-openwrt` (API GitHub, при отказе — страница выпусков),
  отказ при установленном zapret (`zapret1`) или уже стоящем zapret2 (`installed`). `update: true` — обновить стоящий тем же
  установщиком (в ходе задания `progress.update: true`); если выпуск не новее — задание завершается без установки.
- `zapret2_latest { force? }` → `{ ok, installed, latest, checked, newer }` — последний выпуск, кеш 6 часов (`force` — проверить сейчас).
- `zapret2_service { action: start|stop|restart }` → `{ ok, running, fw?, warn? }` — служба zapret2. `start`/`restart` включают
  автозапуск и ждут подъёма; `fw: false` — служба работает, но таблицы `inet zapret2` нет. `stop` и выключает автозапуск.
  Не поднялась — `code: service`, в `detail` последние строки `logread -e zapret2`.
- `zapret2_log {}` → `{ ok, lines }` — до 40 последних строк системного журнала по zapret2.
- `zapret2_exclude {}` → `{ ok, exists, text, count }` и `zapret2_exclude_set { text } | { fetch: true }` — список исключений
  `/opt/zapret2/ipset/zapret_hosts_user_exclude.txt`: свой текст (домены по строке, `#` — комментарии) или список Zapret Manager.
  Прежний файл остаётся как `.old`; работающий zapret2 перезапускается.
- `zapret2_conf { action: default|undo }` — заменить `/etc/config/zapret2` стандартным конфигом Zapret Manager или вернуть
  прежний (`/etc/steer-ui/zapret2.prev`, `no_backup` — его нет). Скачанный файл должен начинаться с `config zapret2 'main'`.
- `zapret2_clear { key? }` — удалить результаты одного режима или все вместе с журналом автоподбора.
- `zapret2_game { variant: "1".."4"|"off", fake?, xtreme? }` и `zapret2_discord { on }` — игровой профиль и голос Discord.

## Удалённый доступ и уведомления

`remote_*` есть только в группе `luci-app-steer`; помощник удалённого доступа их запрещает. Роли удалённых
устройств — группы `steer-remote-view` и `steer-remote-full`.

- `remote_status {}` (чтение) → `{ ok, enabled, label, host, profile, profiles[], link { state, since, error }, fingerprint,
  devices[] { id, name, role, created, expires, expired, online }, pairings[] { id, expires, pending { sas, at, name } } }`.
- `remote_journal { limit }` (чтение) — последние вызовы удалённых устройств.
- `remote_set { enabled, label, host, profile }` — включатель, имя роутера, вход и профиль xsteer для служебной сессии.
- `remote_pair {}` → одноразовая ссылка привязки на 10 минут; `remote_confirm { id, sas, role: "view"|"full", days, name }` —
  принять заявку по коду сверки; `remote_cancel { id }` — отменить; `remote_revoke { id }` — отозвать устройство сразу.
- `home_url {}` — адрес мобильной панели в домашней сети (для приложения).
- `push_set { endpoint?, p256dh?, auth?, off? }` — **только для удалённых устройств**: `dev` подставляет помощник,
  устройство меняет лишь свою подписку. В правах LuCI метода нет. Без `endpoint` и `off` — узнать, включено ли.

## Перехват управления

- `takeover_scan {}` (чтение) → `{ can, mode, reason?, items[] { id, fix, text } }` — что мешает записи
  (splify2, Zapret Manager, чужой spec.json, права каталога) и что перехват с этим сделает. Ничего не меняет.
- `takeover_apply { confirm: true }` — перехватить: сначала резервная копия в `/etc/steer-ui/takeover-<время>/`, затем правки; `{ ok, mode, log[], items }`.
- `takeover_reset { confirm: true }` — сбросить конфигурацию steer к чистой, с той же резервной копией.

## WARP как в Zapret Manager

- `warp_zm_status {}` (чтение) → `{ ok, keys, tunnels[], job }`.
- `warp_zm { cmd: "up", count: 1..3, repick? }`, `{ cmd: "down" }`, `{ cmd: "forget" }` — поднять туннели (ключи, разведка
  портов и точек), убрать интерфейсы или убрать вместе с ключами. Фоновое задание, опрос — `plugin_job`.
