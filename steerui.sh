#!/bin/sh
# Установка форка Steer и SteerKA на OpenWrt одной командой:
#   sh -c "$(wget -qO- https://raw.githubusercontent.com/freefelt/luci-app-steer/main/steerui.sh)"
# Флаги: --core-only, --ui-only, --yes, --check.
set -eu

CORE_RAW=https://raw.githubusercontent.com/freefelt/steer/main/dist
UI_RAW=https://raw.githubusercontent.com/freefelt/luci-app-steer/main/dist

G='\033[1;32m'; C='\033[1;36m'; Y='\033[1;33m'; R='\033[1;31m'; N='\033[0m'
say() { printf "${C}==>${N} %s\n" "$*"; }
ok() { printf "   ${G}✓${N} %s\n" "$*"; }
warn() { printf "   ${Y}!${N} %s\n" "$*"; }
die() { printf "${R}Ошибка:${N} %s\n" "$*" >&2; exit 1; }

want_core=1; want_ui=1; yes=0; check=0
for a in "$@"; do
	case "$a" in
		--core-only) want_ui=0 ;;
		--ui-only) want_core=0 ;;
		--yes|-y) yes=1 ;;
		--check) check=1 ;;
		*) die "неизвестный флаг $a (есть --core-only, --ui-only, --yes, --check)" ;;
	esac
done

[ "$(id -u)" = 0 ] || die "запустите от root"
[ -f /etc/openwrt_release ] && command -v uci >/dev/null 2>&1 || die "это не OpenWrt"
. /etc/openwrt_release
ARCH=${DISTRIB_ARCH:-}
[ -n "$ARCH" ] || die "не удалось узнать архитектуру (DISTRIB_ARCH)"
if command -v apk >/dev/null 2>&1; then PM=apk; EXT=apk
elif command -v opkg >/dev/null 2>&1; then PM=opkg; EXT=ipk
else die "нет менеджера пакетов apk или opkg"; fi
command -v sha256sum >/dev/null 2>&1 || die "нет sha256sum"

TMP=$(mktemp -d /tmp/steerui-fork.XXXXXX)
trap 'rm -rf "$TMP"' EXIT INT TERM

get1() { # url файл [секунды]
	if command -v curl >/dev/null 2>&1; then
		curl -fsSL -m "${3:-120}" -o "$2" "$1" 2>/dev/null && [ -s "$2" ] && return 0
	fi
	wget -4 -q -T "${3:-60}" -O "$2" "$1" 2>/dev/null && [ -s "$2" ] && return 0
	rm -f "$2"; return 1
}
fetch() { get1 "$1" "$2" 120 || die "не скачался $1"; }
installed_ver() {
	if [ "$PM" = apk ]; then apk list -I "$1" 2>/dev/null | sed -n "s/^$1-\([0-9][^ ]*\) .*/\1/p" | head -n1
	else opkg list-installed "$1" 2>/dev/null | sed -n "s/^$1 - //p" | head -n1; fi
}
newer_or_same() {
	[ "$(printf '%s\n%s\n' "$1" "$2" | sort -t. -k1,1n -k2,2n -k3,3n | tail -n1)" = "$1" ]
}

printf "${G}Steer + SteerKA (форк freefelt) — установка${N}\n\n"
say "Роутер: OpenWrt ${DISTRIB_RELEASE:-?}, $ARCH, пакеты $PM"
[ -z "$(installed_ver splify2)" ] || warn "Стоит splify2: SteerKA будет работать только на чтение, пока вы не перейдёте."

files=""
if [ "$want_core" = 1 ]; then
	say "Ядро Steer"
	ver=$(fetch "$CORE_RAW/VERSION" "$TMP/CORE_VERSION" && tr -d ' \r\n' < "$TMP/CORE_VERSION")
	printf '%s' "$ver" | grep -Eq '^[0-9]+\.[0-9]+\.[0-9]+(\.[0-9]+)*$' || die "странная версия ядра: $ver"
	name="steer-core-$ver-1_$ARCH.$EXT"
	have=$(installed_ver steer-core)
	expected=""
	case "$ver" in *ka*) expected="${ver%%ka*}.${ver##*ka}-r1" ;; *) expected="$ver-r1" ;; esac
	if [ "$check" = 0 ] && [ -n "$have" ] && { [ "$have" = "$ver" ] || [ "$have" = "$expected" ] || [ "$have" = "$ver-r1" ]; }; then
		ok "ядро уже стоит $have — оставляю"
	else
		fetch "$CORE_RAW/SHA256SUMS" "$TMP/CORE_SUMS"
		fetch "$CORE_RAW/$name" "$TMP/$name"
		sum=$(awk -v f="$name" '$2==f {print $1}' "$TMP/CORE_SUMS")
		[ -n "$sum" ] && echo "$sum  $TMP/$name" | sha256sum -c -s || die "SHA-256 у $name не совпал или файла нет в SHA256SUMS"
		ok "$name скачан, сумма сошлась"
		files="$files $TMP/$name"
	fi
fi

if [ "$want_ui" = 1 ]; then
	say "Панель SteerKA"
	uv=$(fetch "$UI_RAW/VERSION" "$TMP/UI_VERSION" && tr -d ' \r\n' < "$TMP/UI_VERSION")
	case "$uv" in [0-9]*.*-r[0-9]*) ;; *) die "странная версия SteerKA: $uv" ;; esac
	if [ "$PM" = apk ]; then uname="luci-app-steer-$uv.apk"; else uname="luci-app-steer_${uv}_all.ipk"; fi
	have=$(installed_ver luci-app-steer)
	if [ "$check" = 0 ] && [ "$have" = "$uv" ]; then
		ok "SteerKA уже стоит $uv — оставляю"
	else
		fetch "$UI_RAW/SHA256SUMS" "$TMP/UI_SUMS"
		fetch "$UI_RAW/$uname" "$TMP/$uname"
		sum=$(awk -v f="$uname" '$2==f {print $1}' "$TMP/UI_SUMS")
		[ -n "$sum" ] && echo "$sum  $TMP/$uname" | sha256sum -c -s || die "SHA-256 у $uname не совпал или файла нет в SHA256SUMS"
		ok "$uname скачан, сумма сошлась"
		files="$files $TMP/$uname"
	fi
fi

if [ "$check" = 1 ]; then say "Проверка: всё скачалось и сошлось, ничего не устанавливаю"; exit 0; fi
if [ -z "$files" ]; then say "Всё уже установлено"; else
	if [ "$yes" = 0 ] && [ -t 0 ]; then
		printf "\nУстановить:%s\nПродолжить? [Y/n] " "$(for f in $files; do printf ' %s' "${f##*/}"; done)"
		read -r ans || ans=y
		case "$ans" in n|N|no|нет) die "отменено" ;; esac
	fi
	say "Обновляю список пакетов (для зависимостей)"
	$PM update >/dev/null 2>&1 || warn "список пакетов не обновился — проверьте интернет"
	say "Устанавливаю"
	if [ "$PM" = apk ]; then apk add --allow-untrusted $files || die "apk не смог установить пакеты"
	else opkg install $files || die "opkg не смог установить пакеты"; fi
	ok "пакеты установлены"
fi

say "Перечитываю панель LuCI"
/etc/init.d/rpcd reload >/dev/null 2>&1 || true
rm -f /tmp/luci-indexcache* /tmp/luci-modulecache/* 2>/dev/null || true

v=$(steer version 2>/dev/null | head -n1 || true)
[ -n "$v" ] && ok "$v"
[ -n "$(installed_ver luci-app-steer)" ] && ok "SteerKA $(installed_ver luci-app-steer)"
ip=$(uci -q get network.lan.ipaddr | cut -d/ -f1)
printf "\n${G}Готово.${N} Откройте http://%s/ → «Службы» → «SteerKA».\n" "${ip:-192.168.1.1}"
