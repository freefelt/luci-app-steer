# SteerKA: ключи WARP как в Zapret Manager для steer-ui-warp-zm.
# Подключается через «.»; сама ничего не выполняет.
#
# Логика перенесена из ZapretManager_LuCI.sh (_awg_cf_register, _awg_keys_main, _awg_genkey):
#   Zapret Manager, Copyright 2026 StressOzz, https://github.com/StressOzz/Zapret-Manager
#   Licensed under the Apache License, Version 2.0 (http://www.apache.org/licenses/LICENSE-2.0).
#
# Итог любой функции получения — в G_PRIV G_PUB G_PEER G_V4 G_V6 G_ID G_TOK G_API.
# Нужны: curl, jsonfilter; для своего ключа — awg или wg. Временные файлы — в $WK_TMP (по умолчанию /tmp).
# wk_say — куда писать ход работы (по умолчанию stderr).

WK_SANTA="https://santa-atmo.ru/warp/warp.php"
WK_API="https://api.cloudflareclient.com/v0a4005/reg https://api.cloudflareclient.com/v0i1909051800/reg https://api.cloudflareclient.com/v0a2158/reg https://api.cloudflareclient.com/v0a1922/reg"
WK_RELAY="https://edge-client-api.vercel.app/v0a4005/reg"
WK_CF_VER="a-6.11-2223"
WK_UA="okhttp/3.12.1"
WK_WARP_PEER="bmXOC+F1FxEMF9dyiK2H5/1SUtzH0JuVo51h2wPfgyo="
WK_BOOT_PRIV="4OnO86dDLpqJ2U10ODwX3tarx6xlRGLfkmbSBtMgaHg="
WK_BOOT_IP="172.16.0.3"
WK_BOOT_IF="suwboot"
WK_BOOT_HOSTS="188.114.96.3 162.159.192.1 188.114.97.1"
WK_BOOT_PORTS="2408 500 4500 1701"
WK_NO_I1=0

command -v wk_say >/dev/null 2>&1 || wk_say() { printf '%s\n' "$*" >&2; }

wk_reset() { G_PRIV=""; G_PUB=""; G_PEER=""; G_V4=""; G_V6=""; G_ID=""; G_TOK=""; G_API=""; }

# Пара ключей X25519 на роутере: awg, иначе wg (как _awg_genkey).
wk_genkey() {
	local g
	for g in awg wg; do
		command -v "$g" >/dev/null 2>&1 || continue
		G_PRIV="$("$g" genkey 2>/dev/null)" && G_PUB="$(printf '%s\n' "$G_PRIV" | "$g" pubkey 2>/dev/null)" &&
			[ -n "$G_PRIV" ] && [ -n "$G_PUB" ] && return 0
	done
	return 1
}

# Ответ сервера похож на ключ: base64 X25519 — 44 знака, адрес IPv4 без маски. Чужое в uci не пишем.
wk_valid() {
	case "$G_PRIV$G_PEER" in *[!A-Za-z0-9+/=]*) return 1 ;; esac
	[ ${#G_PRIV} -eq 44 ] && [ ${#G_PEER} -eq 44 ] || return 1
	G_V4=${G_V4%/*}; G_V6=${G_V6%/*}
	case "$G_V4" in ''|*[!0-9.]*) return 1 ;; esac
	case "$G_V6" in *[!0-9A-Fa-f:]*) return 1 ;; esac
	[ ${#G_ID} -lt 64 ] && [ ${#G_TOK} -lt 128 ] && [ ${#G_V6} -lt 64 ]
}

# Регистрация своего ключа: Cloudflare напрямую (несколько версий API), затем реле edge-client-api.
# После выдачи ключа WARP включается запросом PATCH warp_enabled, без него туннель не пускает трафик.
# $1 — необязательно: интерфейс, через который идти (уже поднятый туннель WARP, когда WAN душит API).
wk_cf_register() {
	local via="${1:-}" reg="${WK_TMP:-/tmp}/wk-reg.$$.${WK_SLOT:-0}.json" api code pre host lbl dead="" throttled=""
	wk_reset
	wk_genkey || { wk_say "   нет утилиты awg или wg — свой ключ не создать"; return 1; }
	for api in $WK_API "$WK_RELAY"; do
		host="${api#https://}"; host="${host%%/*}"
		[ -n "$throttled" ] && [ "$api" != "$WK_RELAY" ] && continue
		case " $dead " in *" $host "*) continue ;; esac
		lbl="$host"; [ "$api" = "$WK_RELAY" ] && lbl="реле $host"
		[ -n "$via" ] && lbl="$lbl через $via"
		rm -f "$reg"
		code=$(curl -s ${via:+--interface "$via"} --connect-timeout 6 --max-time 25 -X POST \
			-H 'Content-Type: application/json' -H "User-Agent: $WK_UA" -H "CF-Client-Version: $WK_CF_VER" -H 'Accept-Encoding: identity' \
			-d "{\"key\":\"$G_PUB\",\"install_id\":\"\",\"fcm_token\":\"\",\"tos\":\"$(date -u +%Y-%m-%dT%H:%M:%S.000Z)\",\"type\":\"Android\",\"model\":\"\",\"locale\":\"en_US\"}" \
			-o "$reg" -w '%{http_code}' "$api" 2>/dev/null)
		case "$code" in
			200|201) ;;
			''|000) wk_say "   $lbl: нет связи"; dead="$dead $host"; continue ;;
			429) wk_say "   $lbl: слишком много запросов (HTTP 429) — пробуем только реле"; throttled=1; continue ;;
			*) wk_say "   $lbl: ответ $code"; continue ;;
		esac
		G_PEER=""; G_V4=""; G_V6=""; G_ID=""; G_TOK=""
		for pre in '@.result' '@'; do
			G_PEER="$(jsonfilter -i "$reg" -e "$pre.config.peers[0].public_key" 2>/dev/null)"
			[ -n "$G_PEER" ] || continue
			G_V4="$(jsonfilter -i "$reg" -e "$pre.config.interface.addresses.v4" 2>/dev/null)"
			G_V6="$(jsonfilter -i "$reg" -e "$pre.config.interface.addresses.v6" 2>/dev/null)"
			G_ID="$(jsonfilter -i "$reg" -e "$pre.id" 2>/dev/null)"; G_TOK="$(jsonfilter -i "$reg" -e "$pre.token" 2>/dev/null)"
			break
		done
		rm -f "$reg"
		if ! wk_valid; then wk_say "   $lbl: в ответе нет ключа сервера"; continue; fi
		if [ -n "$G_ID" ] && [ -n "$G_TOK" ]; then
			code=$(curl -s ${via:+--interface "$via"} --connect-timeout 6 --max-time 15 -X PATCH \
				-H 'Content-Type: application/json' -H "User-Agent: $WK_UA" -H "CF-Client-Version: $WK_CF_VER" -H 'Accept-Encoding: identity' -H "Authorization: Bearer $G_TOK" \
				-d '{"warp_enabled":true}' -o /dev/null -w '%{http_code}' "${api}/$G_ID" 2>/dev/null)
			case "$code" in
				2??) ;;
				*) wk_say "   $lbl: ключ выдан, но WARP не включился (ответ ${code:-нет связи})"; dead="$dead $host"; continue ;;
			esac
		fi
		G_API="$host"
		wk_say "   ключи выданы ($lbl)"
		return 0
	done
	wk_reset
	return 1
}

# Готовый ключ у внешнего генератора santa-atmo.ru (как _awg_keys_main). Ответ проверяется wk_valid.
wk_santa() {
	local reg="${WK_TMP:-/tmp}/wk-santa.$$.${WK_SLOT:-0}.json"
	wk_reset
	rm -f "$reg"
	curl -fsSL --connect-timeout 10 --max-time 30 "$WK_SANTA" -o "$reg" 2>/dev/null || { rm -f "$reg"; return 1; }
	if [ "$(jsonfilter -i "$reg" -e '@.result.warp_enabled' 2>/dev/null)" = false ]; then rm -f "$reg"; return 1; fi
	G_PRIV="$(jsonfilter -i "$reg" -e '@.result.key' 2>/dev/null)"
	G_PEER="$(jsonfilter -i "$reg" -e '@.result.config.peers[0].public_key' 2>/dev/null)"
	G_V4="$(jsonfilter -i "$reg" -e '@.result.config.interface.addresses.v4' 2>/dev/null)"
	G_V6="$(jsonfilter -i "$reg" -e '@.result.config.interface.addresses.v6' 2>/dev/null)"
	rm -f "$reg"
	G_API="santa-atmo.ru"
	wk_valid || { wk_reset; return 1; }
}

# Доступен ли API регистрации Cloudflare (напрямую или через интерфейс $1), как _awg_api_ok.
wk_api_ok() {
	local via="${1:-}" code
	code=$(curl -s --connect-timeout 5 --max-time 8 ${via:+--interface "$via"} -o /dev/null -w '%{http_code}' "https://api.cloudflareclient.com/v0a4005/reg/" 2>/dev/null)
	[ -n "$code" ] && [ "$code" != 000 ]
}

# Найти любой живой amneziawg-интерфейс (suwarp* первыми), через который отвечает API Cloudflare.
wk_find_via() {
	local skip="${1:-}" all su="" rest="" i hs now
	command -v awg >/dev/null 2>&1 || return 1
	command -v uci >/dev/null 2>&1 || return 1
	all="$(uci -q show network 2>/dev/null | sed -n "s/^network\.\([^.=]*\)\.proto='*amneziawg'*\$/\1/p")"
	for i in $all; do
		case "$i" in
			suwarp*) su="${su:+$su }$i" ;;
			*) rest="${rest:+$rest }$i" ;;
		esac
	done
	now="$(date +%s)"
	for i in $su $rest; do
		[ -n "$i" ] && [ "$i" != "$skip" ] || continue
		[ -d "/sys/class/net/$i" ] || continue
		hs="$(awg show "$i" latest-handshakes 2>/dev/null | awk '{ print $2; exit }')"
		[ "${hs:-0}" -gt 0 ] 2>/dev/null && [ $((now - hs)) -lt 180 ] || continue
		if wk_api_ok "$i"; then
			printf '%s\n' "$i"
			return 0
		fi
	done
	return 1
}

# Временный туннель на общих ключах только как транспорт для регистрации свежей пары X25519 (как do_awg_gen ZM).
# Общий ключ никогда не сохраняется как ключ пользователя.
wk_bootstrap_register() {
	local conf="${WK_TMP:-/tmp}/wk-boot.$$.${WK_SLOT:-0}.conf" t0 now host port m tries=0 ok=0 w hs rc=1
	local m1="${1:-}" m2="${2:-}" m3="${3:-}"
	command -v awg >/dev/null 2>&1 && command -v ip >/dev/null 2>&1 || return 1
	[ -d /sys/module/amneziawg ] || modprobe amneziawg >/dev/null 2>&1 || :
	WK_NO_I1=0
	t0="$(date +%s)"
	for host in $WK_BOOT_HOSTS; do
		for port in $WK_BOOT_PORTS; do
			for m in "$m1" "$m2" "$m3"; do
				now="$(date +%s)"
				[ "$tries" -ge 12 ] && break 3
				[ $((now - t0)) -ge 32 ] && break 3
				[ "$WK_NO_I1" = 1 ] && [ "$m" != "$m1" ] && continue
				tries=$((tries + 1))
				ip link del "$WK_BOOT_IF" >/dev/null 2>&1
				ip link add dev "$WK_BOOT_IF" type amneziawg >/dev/null 2>&1 || { rm -f "$conf"; return 1; }
				ip link set "$WK_BOOT_IF" mtu 1280 >/dev/null 2>&1
				ip addr add "$WK_BOOT_IP/32" dev "$WK_BOOT_IF" >/dev/null 2>&1
				ip link set "$WK_BOOT_IF" up >/dev/null 2>&1
				(
					umask 077
					printf '%s\n' \
						"[Interface]" "PrivateKey = $WK_BOOT_PRIV" \
						"Jc = 16" "Jmin = 40" "Jmax = 70" "S1 = 0" "S2 = 0" \
						"H1 = 1" "H2 = 2" "H3 = 3" "H4 = 4" \
						${m:+"I1 = $m"} "" \
						"[Peer]" "PublicKey = $WK_WARP_PEER" "AllowedIPs = 0.0.0.0/0" \
						"Endpoint = $host:$port" "PersistentKeepalive = 5" > "$conf"
				)
				if ! awg setconf "$WK_BOOT_IF" "$conf" >/dev/null 2>&1; then
					if [ -n "$m" ] && sed -i '/^I1 = /d' "$conf" && awg setconf "$WK_BOOT_IF" "$conf" >/dev/null 2>&1; then
						WK_NO_I1=1
					else
						rm -f "$conf"
						ip link del "$WK_BOOT_IF" >/dev/null 2>&1
						continue
					fi
				fi
				rm -f "$conf"
				w=0; ok=0
				while [ "$w" -lt 4 ]; do
					hs="$(awg show "$WK_BOOT_IF" latest-handshakes 2>/dev/null | awk '{ print $2; exit }')"
					if [ "${hs:-0}" -gt 0 ] 2>/dev/null; then ok=1; break; fi
					w=$((w + 1))
					sleep 1
				done
				if [ "$ok" = 1 ] && wk_api_ok "$WK_BOOT_IF"; then
					wk_say "   временный туннель регистрации: $host:$port"
					if wk_cf_register "$WK_BOOT_IF"; then rc=0; fi
					break 3
				fi
				ip link del "$WK_BOOT_IF" >/dev/null 2>&1
			done
		done
	done
	rm -f "$conf"
	ip link del "$WK_BOOT_IF" >/dev/null 2>&1
	return $rc
}
