'use strict';
import * as fs from 'fs';
import * as ubus from 'ubus';

export const MiB = 1048576;
export function decode(s) { try { return json(s); } catch (_) { return null; } };
export function fail(code, message, detail) {
    return {ok:false, code, message, ...(detail ? {detail:substr(detail,0,4096)} : {})};
};
// Сравнение версий по числам: 1.0.10-r2 > 1.0.9-r12, 24.10 == 24.10.0. Нечисловые части — разделители.
// Числа сравниваются как строки без ведущих нулей: без переполнения и без «10 < 9».
export function version_cmp(a,b) {
    const parts=s=>map(filter(split(type(s)=='string' ? s : '',/[^0-9]+/),x=>x!==''),x=>replace(x,/^0+/,'') || '0');
    const x=parts(a), y=parts(b);
    for (let i=0;i<max(length(x),length(y));i++) {
        const u=x[i] ?? '0', v=y[i] ?? '0';
        if (length(u)!=length(v)) return length(u)-length(v);
        if (u!==v) return u>v ? 1 : -1;
    }
    return 0;
};
// Поле /etc/openwrt_release (DISTRIB_ARCH, DISTRIB_RELEASE…): значение в кавычках или без, только безопасные знаки.
export function release_field(p,name) {
    const text=fs.readfile(p?.releaseFile ?? '/etc/openwrt_release',8192) ?? '';
    for (let line in split(text,'\n')) {
        const m=match(trim(line),/^([A-Z_]+)=['"]?([A-Za-z0-9._+-]{1,96})['"]?$/);
        if (m && m[1]===name) return m[2];
    }
    return null;
};
export function since(v,minor) {
    const m=type(v)=='string' && match(v,/^([0-9]+)\.([0-9]+)\.[0-9]+(?:\.[0-9]+)*(?:[-+A-Za-z].*)?$/);
    return m && (int(m[1],10)>2 || (int(m[1],10)==2 && int(m[2],10)>=minor));
};
export function core_version(p) {
    const r=p.exec(['version','--json']);
    return r.code===0 ? decode(r.text)?.core : null;
};
function quote(s) {
    if (type(s) != 'string' || index(s, chr(0)) >= 0) die('invalid word');
    return "'" + replace(s, /'/g, "'\\''") + "'";
};
// All executable names/options are chosen by the adapter. Every word, including
// a subscription URL, is independently quoted; no shell source comes from ubus.
function run(argv, input, seconds, fileLimit, output, privateFiles) {
    let cmd = join(' ', map(argv, quote));
    if (fileLimit) cmd = 'ulimit -f ' + (fileLimit===true ? 16384 : fileLimit) + ' || exit 1; exec ' + cmd;
    if (privateFiles) cmd = 'umask 077; exec ' + cmd;
    const redirect=output==='discard' ? ' >/dev/null 2>&1' : output==='stderr' ? ' 2>&1 >/dev/null' : output==='stdout' ? ' 2>/dev/null' : ' 2>&1';
    const proc = fs.popen('exec /usr/bin/timeout -k 1 ' + (seconds ?? 5) + ' /bin/sh -c ' + quote(cmd) + ' <' + quote(input ?? '/dev/null') + redirect, 'r');
    if (!proc) return {code:-1};
    const text = proc.read(MiB+1), code = proc.close();
    return {code, text:length(text)<=MiB ? text : null};
};
export function local_text(path, max) {
    max ??= MiB;
    const st = fs.lstat(path);
    if (st?.type != 'file' || st.size > max || fs.realpath(path) != path) return null;
    return fs.readfile(path,max+1);
};
export function safe_rel(path) {
    if (type(path)!='string' || length(path)>255 || index(path,chr(0))>=0) return false;
    for (let part in split(path,'/'))
        if (!length(part) || !match(part,/^[A-Za-z0-9_-]/) || match(part,/[^a-zA-Z0-9_.-]/)) return false;
    return true;
};
export function https(url) {
    return type(url)=='string' && length(url)<=4096 && index(url,chr(0))<0 && !match(url,/[[:space:][:cntrl:]\\]/) && !!match(url,/^https:\/\/(\[[a-fA-F0-9:]+\]|[a-zA-Z0-9.-]+)(:[0-9]{1,5})?([\/?#]|$)/);
};
export function bus(object, method, args) {
    const conn = ubus.connect();
    if (!conn) return null;
    let result;
    try { result = object ? conn.call(object,method,args ?? {}) : conn.list(); } catch (_) { result=null; }
    conn.disconnect(); return result;
};
function apk_state() {
    // apk 3 checks local installed providers too. First check the database can be opened;
    // the packages are queried individually so code 1 means that one package is absent.
    if (fs.stat('/lib/apk/db/installed')?.type != 'file') return null;
    // A successful installed-only listing, which must not be empty on a router, is stronger.
    const installed = run(['/usr/bin/apk','--no-network','--repositories-file','/dev/null','info']);
    if (installed.code != 0 || !installed.text) return null;
    let uncertain = false;
    for (let name in ['splify2', 'luci-app-splify2']) {
        const result = run(['/usr/bin/apk','--no-network','--repositories-file','/dev/null','info','--installed',name]);
        if (result.code == 0 && result.text) return true;
        if (result.code != 1 || result.text != '') uncertain = true;
    }
    return uncertain ? null : false;
};

// Overrides are for local integration tests, never taken from RPC arguments.
export function adapter(opts) {
    const base=opts?.base ?? '/etc/steer', cli=opts?.cli ?? '/usr/sbin/steer', init=opts?.init ?? '/etc/init.d/steer';
    const owner=opts?.owner ?? 0;
    function trusted(dir) {
        const st=fs.lstat(dir);
        return st?.type=='directory' && st.uid===owner && !(st.mode & 18) && fs.realpath(dir)==dir;
    }
    function target(rel, dirs) {
        if (!safe_rel(rel) || !trusted(base)) return null;
        let parent=base;
        const parts=split(rel,'/'), leaf=pop(parts);
        for (let part in parts) {
            parent+='/'+part;
            if (dirs && !fs.lstat(parent) && fs.mkdir(parent,448)) push(dirs,parent);
            if (!trusted(parent)) return null;
        }
        const path=parent+'/'+leaf, st=fs.lstat(path);
        return !st || (st.type=='file' && st.uid===owner && !(st.mode & 18)) ? path : null;
    }
    /* Почему target() отказал: путь, причина и команда исправления — для текста ошибки записи. */
    function explain(rel) {
        if (!safe_rel(rel)) return sprintf('Недопустимое имя файла «%s»: только латинские буквы, цифры, точка, дефис и подчёркивание, без пробелов.',rel);
        const why=(path,st,dir)=>{
            if (!st) return null;
            if (dir && st.type!='directory') return sprintf('%s — не каталог (%s).',path,st.type);
            if (!dir && st.type!='file') return sprintf('%s — не обычный файл (%s), а панель пишет только в обычные файлы.',path,st.type);
            if (fs.realpath(path)!=path) return sprintf('%s — символическая ссылка или лежит за ней; панель пишет только по настоящему пути.',path);
            if (st.uid!==owner) return sprintf('%s принадлежит пользователю %d, а не root. Исправьте: chown -R root:root %s',path,st.uid,path);
            if (st.mode & 18) return sprintf('%s доступен на запись не только root (права %03o). Исправьте: chmod go-w %s',path,st.mode & 511,path);
            return null;
        };
        let parent=base, r=why(base,fs.lstat(base),true); if (r) return r;
        const parts=split(rel,'/'), leaf=pop(parts);
        for (let part in parts) { parent+='/'+part; r=why(parent,fs.lstat(parent),true); if (r) return r; }
        return why(parent+'/'+leaf,fs.lstat(parent+'/'+leaf),false);
    }
    function temp(dir) {
        const r=run([opts?.mktemp ?? '/bin/mktemp',dir+'/.steer-ui.XXXXXXXX']);
        return r.code===0 ? trim(r.text) : null;
    }
    function sha(path) {
        if (fs.lstat(path)?.type!='file') return null;
        const r=run([opts?.sha ?? '/bin/busybox', ...(opts?.sha ? [] : ['sha256sum']),path]);
        return r.code===0 ? 'sha256:'+split(r.text,' ')[0] : null;
    }
    function ctl(cmd, args, stdin, seconds) {
        const r=run([cli,'ctl','--socket',base+'/steer.sock',cmd,...(args ?? [])],stdin,seconds ?? (cmd=='apply' || cmd=='reload' ? 20 : 10));
        const v=decode(r.text);
        if (v?.v===1 && type(v.error)=='string' && !v.cmd) return v;
        // steer ctl maps remote nonzero statuses (e.g. validation code 2) to exit 1.
        return v?.v===1 && v.cmd===cmd && type(v.code)=='int' &&
            (v.code===0 ? r.code===0 : r.code===1 || r.code===v.code) ? v : null;
    }
    const curl=opts?.curl ?? '/usr/bin/curl', fetch=opts?.fetch ?? '/bin/uclient-fetch', wget=opts?.wget ?? '/usr/bin/wget';
    const executable=bin=>fs.stat(bin)?.type=='file' && fs.access(bin,'x');
    const fetchBin=()=>executable(fetch) ? fetch : executable(wget) ? wget : null;
    const downloader=()=>executable(curl) ? curl : fetchBin();
    // Страница вместо файла: зеркало, капча или портал провайдера отдают HTML с кодом 200 (как _zm_fetch_ok в ZM).
    const html=path=>!!match(fs.readfile(path,512) ?? '',/^[[:space:]]*<(!doctype|html|head|body)[[:space:]>]/i);
    // Код ответа последней загрузки через curl (0 — неизвестен): по 404 первоисточника зеркала не обходятся.
    let lastHttp=0;
    function fetch_once(url,tmp,seconds,page) {
        const bin=downloader();
        lastHttp=0;
        if (!bin) return false;
        // --speed-limit: душёная загрузка (меньше 1 КБ/с 20 с) обрывается и не съедает срок следующего пути.
        const argv=bin==curl
            ? [bin,'-q','--globoff','-fsSL','--proto','=https','--proto-redir','=https','--max-redirs','4','--max-time',''+seconds,
                '--speed-limit','1024','--speed-time','20','--max-filesize','8388608','-w','%{http_code}','-o',tmp,'--',url]
            : [bin,'-q','-T',''+seconds,'-O',tmp,'--',url];
        // One block of slack keeps a write clipped at the hard limit distinguishable
        // from a valid file of exactly 8 MiB, even if the client returns success.
        const r=run(argv,null,seconds+1,16385,bin==curl ? 'stdout' : 'discard');
        if (bin==curl) lastHttp=int(substr(trim(r.text ?? ''),-3)) || 0;
        const st=fs.lstat(tmp);
        if (r.code===0 && st?.type=='file' && st.size>0 && st.size<=8*MiB && (page || !html(tmp))) return true;
        fs.unlink(tmp);
        return false;
    }
    // GitHub из России часто недоступен или душится. Как в Zapret Manager (ZMS_MIRRORS): если прямой
    // запрос к github.com / raw.githubusercontent.com не удался, тот же адрес качается через зеркала
    // по очереди. Зеркало видит адрес и может подменить файл: списки и манифест проверяются по формату
    // (catalog.uc), пакеты ядра и панели из зеркала — по SHA256SUMS из первоисточника (core.verify_sum).
    const GH=/^https:\/\/(github\.com|raw\.githubusercontent\.com|objects\.githubusercontent\.com|codeload\.github\.com)\//;
    const ghMirrors=opts?.ghMirrors ?? ['https://gh-proxy.org/','https://ghfast.top/','https://gh.llkk.cc/','https://ghproxy.net/'];
    // Сработавший путь (''=напрямую или зеркало) идёт первым до конца вызова: душёный GitHub иначе
    // съедал бы срок каждого файла заново. Первая попытка получает половину срока.
    let ghLast=null;
    // page=true: ждём страницу HTML (список выпусков), а не файл — проверка на HTML не нужна.
    function download(url,tmp,seconds,page) {
        if (!https(url) || type(seconds)!='int' || seconds<1) return false;
        if (!length(ghMirrors) || !match(url,GH)) return fetch_once(url,tmp,seconds,page);
        let ways=['',...ghMirrors];
        if (ghLast!==null) ways=[ghLast,...filter(ways,w=>w!==ghLast)];
        const t0=time();
        for (let i=0; i<length(ways); i++) {
            const left=seconds-(time()-t0);
            if (left<2) break;
            const rest=length(ways)-i;
            if (fetch_once(ways[i]+url,tmp,i==0 ? max(5,int(left/2)) : max(3,int(left/rest)),page)) { ghLast=ways[i]; return true; }
            // GitHub сам сказал «нет такого файла» — зеркала его тоже не найдут.
            if (ways[i]==='' && (lastHttp==404 || lastHttp==410)) break;
        }
        return false;
    }
    function head(url) {
        if (!https(url)) return {code:1,text:'0'};
        const bin=downloader();
        if (!bin) return {code:127,text:'0'};
        if (bin==curl) return run([bin,'-q','--globoff','-sSIL','--proto','=https','--proto-redir','=https','--max-redirs','4','--max-time','5','-o','/dev/null','-w','%{http_code}','--',url],null,6,false,'stdout');
        // -q suppresses uclient-fetch's HTTP errors too. Never return the raw stderr.
        const r=run([bin,'--spider','-T','5','--',url],null,6,false,'stderr');
        if (r.code===0) return {code:0,text:'200'};
        const missing=match(r.text ?? '',/(^|[[:space:]])(HTTP error |HTTP\/[0-9.]+ |ERROR )?404([[:space:]:]|$)|(^|\n)Not Found[.]?(\n|$)/);
        return {code:missing ? 0 : r.code,text:missing ? '404' : '0'};
    }
    // Steer subscription JSON (contract v1). Never follows a redirect with curl;
    // HTTP status comes from curl -w or from the fetcher's "HTTP error N" line.
    // Подписка xsteer идёт через Cloudflare (sub.steerui.click), а его в России душат. Панель отвечает
    // и по своему IP с сертификатом Let's Encrypt на этот IP: путь /sub/... тот же, проверка TLS — обычная.
    // Адрес остаётся на роутере: в ответ панели браузеру он не попадает.
    const subOrigins=opts?.subOrigins ?? {'sub.steerui.click':['153.52.103.139']};
    function subGet1(url,headers) {
        if (!https(url) || type(headers)!='array') return {status:0};
        const bin=downloader(), tmp=temp('/tmp');
        if (!bin) return {status:0,missing:true};
        if (!tmp) return {status:0};
        const hdr=bin==curl ? temp('/tmp') : null;
        let argv=[bin];
        if (bin==curl) {
            push(argv,'-q','--globoff','-sS','--proto','=https','--max-redirs','0','--max-time','15','--max-filesize','262144','-D',hdr,'-o',tmp,'-w','%{http_code}');
            for (let h in headers) push(argv,'-H',h);
        } else {
            push(argv,'-T','15');
            for (let h in headers) push(argv,'--header='+h);
            push(argv,'-O',tmp);
        }
        push(argv,'--',url);
        const r=run(argv,null,17,false,bin==curl ? 'stdout' : 'stderr', true);
        let status=0, retry=0, body=null;
        if (bin==curl) {
            status=int(trim(r.text ?? '0'),10) || 0;
            const h=hdr ? local_text(hdr,65536) : null;
            retry=int(match(h ?? '',/(^|\n)[Rr]etry-[Aa]fter:[ \t]*([0-9]{1,6})/)?.[2] ?? '0',10);
        } else if (r.code===0) status=200;
        else {
            status=int(match(r.text ?? '',/HTTP error ([0-9]{3})/)?.[1] ?? '0',10);
            if (!status && match(r.text ?? '',/unrecognized option|invalid option|[Uu]sage:/)) {
                fs.unlink(tmp); return {status:0,unsupported:true};
            }
        }
        if (status==200) body=local_text(tmp,262144);
        fs.unlink(tmp); if (hdr) fs.unlink(hdr);
        return {status,retry,body};
    }
    function subGet(url,headers) {
        const r=subGet1(url,headers);
        if (r.status && r.status<500 || r.missing || r.unsupported) return r;
        const m=match(url,/^https:\/\/([^\/:?#]+)(\/.*)$/);
        for (let ip in (m ? subOrigins[lc(m[1])] ?? [] : [])) {
            const o=subGet1('https://'+ip+m[2],headers);
            if (o.status && o.status<500) return o;
        }
        return r;
    }
    // POST JSON (push-уведомления): тело — файлом 0600, не в аргументах; ответ — до 64 КиБ.
    function post(url,body) {
        if (!https(url) || type(body)!='string' || length(body)>65536) return {status:0};
        const bin=downloader(), file=temp('/tmp'), out=temp('/tmp');
        if (!bin || !file || !out) { if (file) fs.unlink(file); if (out) fs.unlink(out); return {status:0}; }
        const f=fs.open(file,'w'); if (f) { f.write(body); f.close(); }
        const argv=bin==curl
            ? [bin,'-q','--globoff','-sS','--proto','=https','--max-redirs','0','--max-time','15','--max-filesize','65536',
               '-H','Content-Type: application/json','--data-binary','@'+file,'-o',out,'-w','%{http_code}','--',url]
            : [bin,'-T','15','--header=Content-Type: application/json','--post-file='+file,'-O',out,'--',url];
        const r=run(argv,null,17,false,bin==curl ? 'stdout' : 'stderr',true);
        const status=bin==curl ? (int(trim(r.text ?? '0'),10) || 0) : r.code===0 ? 200 : int(match(r.text ?? '',/HTTP error ([0-9]{3})/)?.[1] ?? '0',10);
        const text=status==200 ? local_text(out,65536) : null;
        fs.unlink(file); fs.unlink(out);
        return {status,body:text};
    }
    // Ключ WARP: один туннель за вызов, чтобы уложиться в 30 с rpcd.
    // WARP как в ZM: состояние интерфейсов suwarpN, быстро и без сети.
    // Ответ DNS роутера на имя: для проверки подмены у провайдера (127.0.0.1 вместо адреса).
    const resolve=name=>run(['/usr/bin/nslookup',name,'127.0.0.1'],null,4,false,'stdout');
    const warpZmStatus=()=>run([opts?.warpZmWorker ?? '/usr/libexec/steer-ui-warp-zm','status'],null,10,false,'stdout');
    // Параллельный TCP-ping / ICMP-ping целей (до 40 шт, пул до 8 потоков).
    const tcpPing=targets=>{
        const clean=[];
        for (let t in (type(targets)=='array' ? slice(targets,0,40) : [])) {
            if (type(t)!='object' || type(t.id)!='string' || !match(t.id,/^[a-zA-Z0-9_.:-]{1,64}$/)) continue;
            const proto=index(['tcp','udp','icmp','tun'],t.proto)>=0 ? t.proto : 'tcp';
            // Ни адрес, ни устройство не начинаются с «-»: иначе ping принял бы их за ключ (адреса приходят из подписок).
            const host=type(t.host)=='string' && match(t.host,/^[a-zA-Z0-9.:][a-zA-Z0-9.:-]{0,252}$/) ? t.host : '';
            const port=type(t.port)=='int' && t.port>=1 && t.port<=65535 ? t.port : 443;
            const dev=type(t.dev)=='string' && match(t.dev,/^[a-zA-Z0-9_.][a-zA-Z0-9_.-]{0,14}$/) ? t.dev : '';
            if (!host && !dev) continue;
            push(clean,join('|',[t.id,proto,host,''+port,dev]));
        }
        if (!length(clean)) return {};
        const script=`
TD=$(mktemp -d /tmp/su-ping.XXXXXX) || exit 1
trap 'rm -rf "$TD"' EXIT
one() {
	IFS='|' read -r id proto host port dev <<EOF
$1
EOF
	rtt=""
	method="$proto"
	url_h="$host"
	case "$url_h" in *:*) url_h="[$url_h]" ;; esac
	if [ "$proto" = tun ]; then
		# Через сам выход: HTTP-запрос, привязанный к устройству туннеля (проходит и через прокси, не
		# пропускающие ICMP). Задержка — от установленного соединения до первого байта ответа.
		out=$(${curl} -s -o /dev/null --interface "$dev" --connect-timeout 3 --max-time 4 -w '%{http_code} %{time_connect} %{time_starttransfer}' "http://1.1.1.1/" 2>/dev/null || true)
		rtt=$(printf '%s\n' "$out" | awk '$1+0 > 0 { d = ($3 - $2) * 1000; if (d < 1) d = 1; printf "%d", (d + 0.5) }')
		method="tun"
		if [ -z "$rtt" ]; then
			out=$(ping -I "$dev" -c 1 -W 2 1.1.1.1 2>/dev/null || true)
			rtt=$(printf '%s\n' "$out" | sed -n 's/.*time=\([0-9.]*\).*/\1/p' | head -n1 | awk '{ printf "%d", ($1 + 0.5) }')
			[ "$rtt" = 0 ] && rtt=1
		fi
	elif [ "$proto" = icmp ]; then
		if [ -n "$dev" ]; then
			out=$(ping -I "$dev" -c 1 -W 2 1.1.1.1 2>/dev/null || true)
		else
			out=$(ping -c 1 -W 2 "$host" 2>/dev/null || true)
		fi
		rtt=$(printf '%s\\n' "$out" | sed -n 's/.*time=\\([0-9.]*\\).*/\\1/p' | head -n1 | awk '{ printf "%d", ($1 + 0.5) }')
		[ "$rtt" = 0 ] && rtt=1
	else
		if [ -n "$host" ]; then
			out=$(${curl} -s -o /dev/null --connect-timeout 2 --max-time 2 -w '%{time_namelookup} %{time_connect}' "http://$url_h:$port/" 2>/dev/null || true)
			rtt=$(printf '%s\\n' "$out" | awk '$2+0 > 0 { d = ($2 - $1) * 1000; if (d < 1) d = 1; printf "%d", (d + 0.5) }')
			method="tcp"
		fi
		if [ -z "$rtt" ] && [ "$proto" = udp ] && [ -n "$host" ]; then
			out=$(ping -c 1 -W 2 "$host" 2>/dev/null || true)
			rtt=$(printf '%s\\n' "$out" | sed -n 's/.*time=\\([0-9.]*\\).*/\\1/p' | head -n1 | awk '{ printf "%d", ($1 + 0.5) }')
			[ "$rtt" = 0 ] && rtt=1
			method="icmp"
		fi
	fi
	if [ -n "$rtt" ]; then
		printf '%s|1|%s|%s\\n' "$id" "$rtt" "$method" > "$TD/$2.res"
	else
		printf '%s|0||%s\\n' "$id" "$method" > "$TD/$2.res"
	fi
}
n=0; i=0
for line in "$@"; do
	i=$((i + 1))
	one "$line" "$i" &
	n=$((n + 1))
	if [ "$n" -ge 8 ]; then wait; n=0; fi
done
wait
cat "$TD"/*.res 2>/dev/null || true
`;
        const r=run(['/bin/sh','-c',script,'steer-ui',...clean],null,12,false,'stdout');
        const out={};
        for (let line in split(r.text ?? '','\n')) {
            const p=split(trim(line),'|');
            if (length(p)<4 || !p[0]) continue;
            out[p[0]]={ok:p[1]=='1',rtt_ms:p[1]=='1' ? int(p[2],10) : null,method:p[3] || 'tcp'};
        }
        return out;
    };
    const trafficFile=opts?.trafficFile ?? '/tmp/steer-ui-traffic.json';
    return {base,cli,target,explain,temp,sha,ctl,owner,subGet,post,warpZmStatus,resolve,tcpPing,trafficFile,trustedBase:()=>trusted(base),
        offline:()=>{
            // Exit 2 alone can also mean a bad command. Never bootstrap on a timeout,
            // malformed reply, permission error, or merely a failed init status call.
            const sock=base+'/steer.sock', r=run([cli,'ctl','--socket',sock,'version']);
            const prefix='steer: ctl: нет соединения с '+sock+': ';
            return r.code===2 && index([prefix+'No such file or directory',prefix+'Connection refused'],trim(r.text ?? ''))>=0;
        },
        // dry-run prints the entire nft ruleset to stdout; only keep diagnostics.
        checkOffline:path=>run([cli,'apply','--dry-run','--spec',path],null,15,false,'stderr'),
        sync:()=>run(['/bin/sync'],null,15).code===0,
        createLink:(src,dst)=>run(['/bin/ln','-T',src,dst]).code===0,
        seed:opts?.seed ?? '/usr/share/steer/seed',
        runtime:opts?.runtime ?? '/tmp/steer-ui-plugins', jobSeconds:opts?.jobSeconds ?? 600, updateSeconds:opts?.jobSeconds ?? 750, engineSettleMs:opts?.engineSettleMs ?? 1000,
        searchView:dir=>run(['/usr/bin/env','STEER_PLUGIN_ETC='+dir,'STEER_PLUGIN_RUN='+dir+'/cache',cli,'plugin','search','--json']),
        idn:t=>{ const r=run(['/usr/bin/idn2','--',t]); return r.code===0 ? trim(r.text) : null; },
        rev:()=>target('spec.yaml') ? sha(base+'/spec.yaml') : null,
        source:()=>run([cli,'spec','source','--json','--spec',base+'/spec.yaml']),
        // Let the adapter return its own five-second engine timeout first.
        nodeList:(cmd,out)=>run([cli,cmd,out,'--spec',base+'/spec.yaml'],null,5,false,'stdout'),
        // Only the child reads the optional PIN. No RPC text in argv, the parent
        // environment or a temporary input file. xsteer-link prints a private key.
        xsInput:(cmd,data,pin,path)=>{
            const bootstrap=cmd=='bootstrap', link=cmd=='link';
            const words=[cli,'xsteer-'+cmd,...(bootstrap ? [path] : link ? ['-'] : ['--config','-'])];
            const script='umask 077; set -C; '+
                (bootstrap ? 'IFS= read -r XSTEER_PIN || exit 1; export XSTEER_PIN; ' : '')+
                'exec /usr/bin/timeout -k 1 35 '+join(' ',map(words,quote))+' >'+(link ? quote(path) : '/dev/null');
            const fp=fs.popen('('+script+') 2>/dev/null','w');
            if (!fp) return -1;
            const input=bootstrap ? pin+'\n'+data+'\n' : data;
            const n=fp.write(input), rc=fp.close();
            return n===length(input) ? rc : -1;
        },
        // Only the JSON summary or a diagnostic goes to an anonymous tmpfs
        // file. The link/config is streamed directly to the importer.
        amnezia:(data,dir)=>{
            const reply=fs.mkstemp();
            if (!reply) return {code:-1};
            const argv=[cli,'amnezia-import',...(dir ? [dir] : [])];
            const fp=fs.popen('umask 077; exec /usr/bin/timeout -k 1 15 '+join(' ',map(argv,quote))+
                ' >/proc/self/fd/'+reply.fileno()+' 2>&1','w');
            if (!fp) { reply.close(); return {code:-1}; }
            const n=fp.write(data), code=fp.close(), text=reply.read(16385);
            reply.close();
            return {code:n===length(data) ? code : -1,text:length(text)<=16384 ? text : null};
        },
        xs:(cmd,args)=>run([cli,'xsteer-'+cmd,...args],null,cmd=='enroll' || cmd=='probe' ? 35 : 6,false,null,true),
        // Удалённый доступ: каталог ключа и устройств, рабочий каталог демона, служба procd.
        remoteDir:opts?.remoteDir ?? base+'/remote', remoteRun:opts?.remoteRun ?? '/var/run/steer-remote',
        remoteKey:()=>{
            const r=run([cli,'xsteer-remote-key',opts?.remoteDir ?? base+'/remote'],null,6,false,'stdout',true), k=trim(r.text ?? '');
            return r.code===0 && match(k,/^[A-Za-z0-9_-]{43}$/) ? k : null;
        },
        // Адрес роутера в домашней сети — для кнопки «Я дома» в приложении удалённого доступа.
        lanAddr:opts?.lanAddr ?? (()=>bus('network.interface.lan','status')?.['ipv4-address']?.[0]?.address ?? null),
        remoteService:act=>run([opts?.remoteInit ?? '/etc/init.d/steer-remote',act],null,20).code,
        xdnsService:act=>run([opts?.xdnsInit ?? '/etc/init.d/steer-ui-xdns',act],null,20).code,
        exec:args=>run([cli,...args]), engine:act=>run([init,act],null,30).code,
        objects:()=>bus(), devices:()=>{
            const devices=bus('network.device','status');
            // A WireGuard link may be reported merely as a generic netdevice.
            for (let iface in (bus('network.interface','dump')?.interface ?? [])) {
                const dev=devices?.[iface.l3_device];
                if (dev && (iface.proto=='wireguard' || iface.proto=='amneziawg')) dev.devtype=iface.proto;
            }
            return devices;
        },
        residue:()=>fs.lstat('/usr/libexec/rpcd/splify2')!=null,
        packages:()=>fs.stat('/usr/bin/apk') || fs.stat('/lib/apk/db/installed') ? {installed:apk_state()} : {opkg:local_text('/usr/lib/opkg/status')},
        firewall:()=>run(['/usr/libexec/steer-ui-fw-zone'],null,30,false,'stderr'),
        lock:wait=>{
            const path=target('steer-ui.lock');
            if (!path || (fs.lstat(path)?.nlink ?? 1)!=1) return null;
            const fp=fs.open(path,'ae',384);
            if (!fp) return null;
            if (wait===true) { if (fp.lock('x')) return fp; fp.close(); return null; }
            // Panel writes wait a bounded time: hotplug-driven firewall syncs hold the lock
            // for a moment at a time, and an instant "busy" made every save fail during them.
            const ms=()=>{ const c=clock(true); return c[0]*1000+c[1]/1000000; };
            const until=ms()+(wait ?? opts?.lockWaitMs ?? 15000);
            for (;;) {
                if (fp.lock('xn')) return fp;
                const now=ms();
                if (now>=until) break;
                sleep(min(200,until-now));
            }
            fp.close(); return null;
        },
        download,head,hasDownloader:()=>!!downloader(),
        board:()=>bus('system','board')?.release,
        releaseFile:opts?.releaseFile ?? '/etc/openwrt_release',
        apk:opts?.apk ?? '/usr/bin/apk', opkg:opts?.opkg ?? '/bin/opkg',
        modprobe:opts?.modprobe ?? '/sbin/modprobe',
        awgLoaded:()=>fs.stat(opts?.awgModule ?? '/sys/module/amneziawg')?.type=='directory',
        coreWorker:opts?.coreWorker ?? '/usr/libexec/steer-ui-core-install',
        updateWorker:opts?.updateWorker ?? '/usr/libexec/steer-ui-update',
        rpcdInit:opts?.rpcdInit ?? '/etc/init.d/rpcd',
        coreLib:opts?.coreLib ?? '/usr/lib/steer',
        coreFetch:(url,file,version)=>{
            const bin=fetchBin();
            if (!bin) return 0;
            // Keep diagnostics private; only distinguish a confirmed HTTP 404 from other failures.
            const r=run([bin,'-O',file,url],null,version ? 4 : 60,version ? 2 : 131072);
            if (r.code===0 && fs.stat(file)?.size>0) return 200;
            return r.code!==0 && match(r.text ?? '',/(HTTP error |HTTP\/[0-9.]+ |ERROR )404([^0-9]|$)/) ? 404 : 0;
        },
        ghMirrors,
        packageInstall:argv=>run(argv,null,180),
        // Ядро роутера и ядро, под которое собран amneziawg.ko в ipk (каталог lib/modules/<версия>).
        kernelRelease:opts?.kernelRelease ?? (()=>trim(fs.readfile('/proc/sys/kernel/osrelease',256) ?? '')),
        kmodKernel:opts?.kmodKernel ?? (file=>{
            const r=run(['/bin/sh','-c','/bin/tar -xOzf "$1" ./data.tar.gz | /bin/tar -tzf - | sed -n "s#^\\./lib/modules/\\([^/]*\\)/amneziawg\\.ko\\$#\\1#p" | head -n1','steer-ui',file],null,30,false,'stdout');
            return r.code===0 && length(trim(r.text ?? '')) ? trim(r.text) : null;
        }),
        ipkControl:file=>run(['/bin/sh','-c','/bin/tar -xOzf "$1" ./control.tar.gz | /bin/tar -xOzf - ./control','steer-ui',file],null,30,false,'stdout'),
        awgWorker:opts?.awgWorker ?? '/usr/libexec/steer-ui-awg-install',
        warpZmWorker:opts?.warpZmWorker ?? '/usr/libexec/steer-ui-warp-zm',
        uiState:opts?.uiState ?? '/etc/steer-ui',
        command:(argv,seconds,quiet)=>run(argv,null,seconds,false,quiet ? 'discard' : 'stdout'),
        cron:()=>run([opts?.cron ?? '/usr/libexec/steer-ui-sub-cron','install'],null,10).code===0,
        notifyCron:on=>run([opts?.notifyCron ?? '/usr/libexec/steer-ui-notify-cron',on ? 'install' : 'remove'],null,10).code===0,
        subDownload:(url,tmp,seconds)=>{
            if (!https(url) || seconds<1) return null;
            const deadline=time()+seconds;
            // Unknown command/help on older cores exits 2. A failed transfer must
            // never be retried with another client: the plugin may have rejected an empty list.
            const help=run([cli,'help','sub-fetch'],null,min(5,seconds),false,'stdout');
            seconds=deadline-time();
            if (help.code===2) return download(url,tmp,seconds) ? {nodes:null} : null;
            if (help.code!==0 || seconds<1) return null;
            const r=run([cli,'sub-fetch',url,'--out',tmp,'--info',tmp+'.info'],null,seconds,false,'stdout',true);
            // timeout(1) завершает с 124 (137 после -k): это «не ответила вовремя», а не отказ панели.
            // A timeout can kill the plugin before it removes its private scratch files.
            for (let ext in ['.tmp','.tmp.gz','.hdr','.json.tmp','.json.tmp.gz','.json.hdr','.info','.info.tmp']) fs.unlink(tmp+ext);
            const v=decode(r.text), st=fs.lstat(tmp);
            if (r.code===1 && v?.ok===false && type(v.skipped)=='int' && v.skipped>0)
                return {rejected:v.skipped,why:v.error};
            if (r.code===124 || r.code===137) { fs.unlink(tmp); return {fail:'timeout'}; }
            if (r.code!==0 || v?.ok!==true || st?.type!='file' || !st.size || st.size>64*MiB) return null;
            const counts={nodes:type(v.usable)=='int' && v.usable>=0 ? v.usable : null};
            for (let k in ['skipped','foreign']) if (type(v[k])=='int' && v[k]>=0) counts[k]=v[k];
            return counts;
        },
        link:(src,dst)=>run(['/bin/ln','-f',src,dst]).code===0,
        packaged:()=>decode(local_text('/usr/share/steer-ui/catalog.json')),
        seedList:(rel,tmp)=>{
            const src=(opts?.seedLists ?? '/usr/share/steer-ui/lists')+'/'+substr(rel,6);
            if (!safe_rel(rel) || fs.lstat(src)?.type!='file') return false;
            const data=fs.readfile(src);
            return length(data)>0 && length(data)<=8*MiB && fs.writefile(tmp,data)===length(data);
        },
        leases:()=>fs.readfile('/tmp/dhcp.leases',131072), ethers:()=>fs.readfile('/etc/ethers',131072),
        arp:()=>fs.readfile('/proc/net/arp',65536)
    };
};
