# Управление плагинами: OpenWrt 24.10.8, Steer 2.3.0, IPK 0.1.0-r3

## Рабочий объект ubus

После `opkg install --force-reinstall` и перезапуска rpcd. Для `state` оставлены только `mode` и `plugins_available`. На этом стенде нет каталога семени и официальных ключей; пустой список — не синтетическая ошибка. Запросы записи с недопустимым именем не запускают менеджер.

```text
'steer-ui' @dfbf67ef
	"state":{}
	"live":{}
	"diag":{}
	"explain":{"target":"String"}
	"dns_log":{}
	"catalog":{}
	"plugin_job":{"job":"String"}
	"plugin_install":{"id":"String"}
	"plugin_remove":{"id":"String"}
	"plugin_get":{"id":"String"}
	"warp":{"cmd":"String","args":"Table"}
	"apply":{"rev":"String","patch":"Array","files":"Array"}
	"plugin_set":{"id":"String","settings":"Table"}
	"fetch_lists":{}
	"engine":{"action":"String"}
$ ubus call steer-ui state | jsonfilter -e '@.mode' -e '@.plugins_available'
write
[ ]
$ ubus call steer-ui plugin_install '{"id":"--file"}'
{"ok": false, "code": "invalid_args", "message": "Недопустимый идентификатор плагина."}
$ ubus call steer-ui plugin_remove '{"id":"../vless"}'
{"ok": false, "code": "invalid_args", "message": "Недопустимый идентификатор плагина."}
$ ubus call steer-ui plugin_job '{"job":"00000000-0000-0000-0000-000000000000"}'
{"ok": false, "code": "job_not_found", "message": "Задание не найдено или срок его хранения истёк."}
```

## Успешные операции с настоящим менеджером на том же роутере

Это вызовы функций установленного ucode-бэкенда, **не** ответы рабочего ubus-объекта. Для проверки использовался временный подписанный архив без исполняемого кода, хуков, сетевых видов и системных зависимостей. Каталоги модулей, ключей, состояния, семени, tmp и сокет изолированы под `/tmp`; настроенных репозиториев и демона там нет. Закрытый тестовый ключ на роутер не копировался. После установки ядро само очистило использованный архив.

```text
seed: [ { "id": "steer-ui-smoke", "name": "SteerKA test", "version": "1.0.0", "source": "seed", "needs_network": false, "installed": false } ]
install: { "ok": true, "job": "ba4dbacf-cfe9-4d3a-a0a6-6563ec2caa6a" }
job: { "ok": true, "state": "done", "version": "1.0.0", "log_tail": "steer-ui-smoke из сети не встал (плагина steer-ui-smoke нет ни в одном репозитории) — ставлю из семени\nпроверка подписи steer-ui-smoke\nsteer-ui-smoke 1.0.0 на месте\nпроверка здоровья steer-ui-smoke\nсемя: убраны архивы стоящих плагинов (steer-ui-smoke 1.0.0) — освобождено 1 КБ" }
remove: { "ok": true, "job": "96bbc2bc-3475-46e6-b86c-4a2cec864d86" }
job: { "ok": true, "state": "done", "log_tail": "Готово." }
```

SHA-256 рабочей `/etc/steer/spec.yaml` непосредственно перед и после изолированной проверки: `bda9ae0cbe4102570c9b9172dcde3997eaff2fe80070e5e25b7dbce5690f7597`. Сеть и рабочие плагины в этих операциях не изменялись. Установка реального kmod или tgws из Интернета на стенде не проверялась.
