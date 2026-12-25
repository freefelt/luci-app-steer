# SteerUI — форк

Это форк [splify2/luci-app-steer](https://github.com/splify2/luci-app-steer). Оригинал — [splify2/luci-app-steer](https://github.com/splify2/luci-app-steer), ядро — [splify2/steer](https://github.com/splify2/steer).

## Чем отличается

- Загрузка как в Andromeda: шапка и меню показываются сразу, данные догружаются скелетонами; глобального сплеша нет.
- «Устройства» переименованы в «Клиенты»; один клиент может иметь несколько MAC/IP. Источники перехвата перенесены в настройки, фильтр «Только эти адреса» убран.
- Отдельные страницы «Подключения» и «Правила»; карточки стали уже, «Показать ещё» убран.
- «Запросы» с вкладками Имена / Соединения / Трафик; «Диагностика» и журнал ядра — отдельные страницы.
- WARP: список туннелей на главной, создание и генератор — на отдельном экране.
- Удалённый доступ перенесён в настройки.
- В настройках есть кнопка «Проверить обновления» для этого форка.
- Узлы подписки не показываются, если у подписки один узел.
- Убран плагин `awg` и упоминания plain WireGuard / `kmod-wireguard`.
- В настройках добавлены уведомления в Telegram: токен, Chat ID, имя роутера и выбор событий. События ядра (недоступен/переключился/ошибка, Steer, перезагрузка) приходят сразу через `steer subscribe`; раз в 5 минут их не опрашиваем. Наличие обновлений проверяется в фоне раз в 6 часов и присылается отдельным событием; кнопка проверки остаётся.
- **DNS Guard — новая функция форка.** Позволяет оставить AdGuard Home (или другой DNS) основным DNS-сервером и не даёт клиентам обходить его через произвольные DNS: такие запросы можно перенаправлять на основной DNS, блокировать или пропускать. Есть общий белый список DNS-серверов, отдельные разрешённые DNS для конкретных клиентов, исключения для локальных и внутренних DNS и блокировка шифрованного DNS (DoT). Настраивается в панели, раздел DNS.

## Установка

```sh
sh -c "$(wget -qO- https://raw.githubusercontent.com/freefelt/luci-app-steer/main/steerui.sh)"
```

Скрипт скачивает последние пакеты из `dist/` форков [freefelt/steer](https://github.com/freefelt/steer) и [freefelt/luci-app-steer](https://github.com/freefelt/luci-app-steer), сверяет SHA-256 и ставит их через `apk`/`opkg`. Флаги: `--core-only`, `--ui-only`, `--yes`, `--check`.

Вручную: установите `dist/luci-app-steer-*.apk` (или `.ipk`) из этого форка и пакет ядра из [freefelt/steer/dist](https://github.com/freefelt/steer/tree/main/dist), затем `/etc/init.d/rpcd reload`.

## Оригинальная документация

- [splify2/luci-app-steer](https://github.com/splify2/luci-app-steer)
- [splify2/steer](https://github.com/splify2/steer)
- [splify2/steer/docs](https://github.com/splify2/steer/tree/main/docs)
