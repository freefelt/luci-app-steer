'use strict';
// Zapret2: тест стратегий и автоподбор по расписанию.
// Режимы, порядок перебора, набор сайтов, проверка открываемости, сортировка, правило 80 % и правило
// «применять, только если открылось заметно больше» перенесены из Zapret Manager (StressOzz/Zapret-Manager,
// Apache-2.0: _do_test_run_core, _test_build_candidates, _test_prepare_urls, _test_check_url,
// _test_sort_results, _test_yt_pick, _test_gvo_pick, _test_hl_inject, _test_ipid_add, _za_main,
// _za_youtube, _za_need, _z2_gh_pick, fs2.sh). Там тест подставляет стратегию в боевой zapret и
// перезапускает его; здесь боевой zapret2 не трогается: каждая стратегия идёт в отдельном экземпляре
// nfqws2 со своей очередью, а в очередь попадают только соединения проверки с выделенных портов роутера.
import * as fs from 'fs';
import {decode,fail,local_text,release_field,version_cmp} from 'steer_ui.platform';
import {private_dir} from 'steer_ui.plugin_catalog';
import {arch,install_package,pm_tail} from 'steer_ui.core';

const REPO='alex0310/zapret2-openwrt';
const API='https://api.github.com/repos/'+REPO+'/releases/latest', DL='https://github.com/'+REPO+'/releases/download/';
// Страницы выпусков: когда api.github.com молчит (60 запросов в час или блокировка), тег и файлы — отсюда, как в ZM.
const PAGES='https://github.com/'+REPO+'/releases/';
const SUITE='https://raw.githubusercontent.com/hyperion-cs/dpi-checkers/refs/heads/main/ru/tcp-16-20/suite.v2.json';
// Источники Zapret Manager для zapret2: его набор стратегий (Z2_DEF_URL) и варианты gVideo (StrGVideo);
// Flowseal — сам репозиторий Flowseal, он уже на zapret2 (winws2, --lua-desync), как в fs2.sh ZM.
const ZM_RAW='https://raw.githubusercontent.com/StressOzz/Zapret-Manager/refs/heads/main/files/';
// Список исключений и стандартный конфиг zapret2 — те же, что у Zapret Manager (EXCLUDE_URL, Z2_DEF_URL).
const EXCL_URL='https://raw.githubusercontent.com/StressOzz/Zapret-Manager/refs/heads/main/zapret-hosts-user-exclude.txt';
const FS_REPO='Flowseal/zapret-discord-youtube';
const FS_TREE='https://api.github.com/repos/'+FS_REPO+'/git/trees/main?recursive=1';
const FS_RAW='https://raw.githubusercontent.com/'+FS_REPO+'/refs/heads/main/';
// FS2_ALIST Zapret Manager: имена, которые есть у Flowseal, даже если GitHub API не ответил.
const FS_LIST=['general.bat','general (ALT).bat','general (ALT2).bat','general (ALT3).bat','general (ALT4).bat','general (ALT5).bat',
    'general (ALT6).bat','general (ALT7).bat','general (ALT8).bat','general (ALT9).bat','general (ALT10).bat','general (ALT11).bat',
    'general (ALT12).bat','general (ALT13).bat','general (ALT14).bat','general (EXP).bat','general (FAKE TLS AUTO).bat',
    'general (FAKE TLS AUTO ALT).bat','general (FAKE TLS AUTO ALT2).bat','general (FAKE TLS AUTO ALT3).bat','general (FAKE TLS AUTO ALT4).bat',
    'general (SIMPLE FAKE).bat','general (SIMPLE FAKE ALT).bat','general (SIMPLE FAKE ALT2).bat'];
// _test_prepare_urls Zapret Manager: 18 сайтов, затем весь набор dpi-checkers как «id|host».
const SITES=[
    ['gosuslugi.ru','https://www.gosuslugi.ru'],['esia.gosuslugi.ru','https://esia.gosuslugi.ru'],['nalog.ru','https://nalog.ru'],
    ['lkfl2.nalog.ru','https://lkfl2.nalog.ru'],['rutube.ru','https://rutube.ru'],['ntc.party','https://ntc.party/'],
    ['instagram.com','https://instagram.com'],['facebook.com','https://facebook.com'],['rutracker.org','https://rutracker.org'],
    ['nnmclub.to','https://nnmclub.to'],['rutor.info','https://rutor.info'],['openwrt.org','https://openwrt.org'],
    ['discord.com','https://discord.com'],['x.com','https://x.com'],['forum.ru-board.com','https://forum.ru-board.com'],
    ['play.google.com','https://play.google.com'],['downloads.openwrt.org','https://downloads.openwrt.org'],
    ['githubusercontent.com','https://raw.githubusercontent.com/StressOzz/Zapret-Manager/refs/heads/main/Zapret-Manager.sh']];
// TEST_YT_DOMAINS Zapret Manager (список от romanvht).
const YT=['youtu.be','youtube.com','i.ytimg.com','i9.ytimg.com','yt3.ggpht.com','yt4.ggpht.com','googleapis.com','jnn-pa.googleapis.com',
    'googleusercontent.com','signaler-pa.youtube.com','youtubei.googleapis.com','manifest.googlevideo.com','yt3.googleusercontent.com',
    'rr4---sn-q4flrnsl.googlevideo.com','rr5---sn-n8v7knez.googlevideo.com','rr2---sn-q4fl6ndl.googlevideo.com','rr1---sn-q4fl6n6y.googlevideo.com',
    'rr1---sn-4axm-n8vs.googlevideo.com','rr2---sn-hgn7ynek.googlevideo.com','rr14---sn-n8v7kn7r.googlevideo.com','rr16---sn-axq7sn76.googlevideo.com',
    'rr4---sn-jvhnu5g-c35d.googlevideo.com','rr1---sn-8ph2xajvh-5xge.googlevideo.com','rr1---sn-xguxaxjvh-gufl.googlevideo.com',
    'rr1---sn-gvnuxaxjvh-5gie.googlevideo.com','rr1---sn-gvnuxaxjvh-o8ge.googlevideo.com','rr5---sn-gvnuxaxjvh-n8vk.googlevideo.com',
    'rr10---sn-gvnuxaxjvh-304z.googlevideo.com','rr12---sn-gvnuxaxjvh-bvwz.googlevideo.com','rr1---sn-ug5onuxaxjvh-p3ul.googlevideo.com',
    'rr1---sn-ug5onuxaxjvh-n8v6.googlevideo.com','rr1---sn-u5uuxaxjvhg0-ocje.googlevideo.com'];
// _test_keys Zapret Manager. Варианты YouTube — отдельные результаты: youtube_ipid, youtube_gv3, youtube_ipid_gv3.
export const MODES=['current','domain','v','flowseal','v_flowseal','youtube','custom','custom_dom','custom_yt','gvonly'];
const GROUPS=['main','youtube'];
const DEFAULTS={time:'',mode:'v_flowseal',youtube:false,nochange:false,domains:[],custom_domains:[],custom:'',log:[]};
const TABLE='steerui_z2test', DAEMON='steerui-z2t';
const HOST_RX=/^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/;
// Аргумент nfqws2 после разбиения по пробелам: uci2config склеивает script в одну строку оболочки.
const ARG_RX=/^--[A-Za-z0-9_=:,.+\/<>@%~# -]+$/;

export function paths(p) {
    const o=p.zapret2 ?? {}, confdir=o.confdir ?? '/etc/config', base=o.base ?? '/opt/zapret2';
    return {confdir,conf:confdir+'/zapret2',init:o.init ?? '/etc/init.d/zapret2',zapret1:o.zapret1 ?? '/etc/init.d/zapret',
        run:o.run ?? '/tmp/steer-ui-zapret2',state:o.state ?? '/etc/steer-ui',worker:o.worker ?? '/usr/libexec/steer-ui-zapret2',
        check:o.check ?? '/usr/libexec/steer-ui-zapret2-check',cron:o.cron ?? '/usr/libexec/steer-ui-zapret2-cron',
        catalog:o.catalog ?? '/usr/share/steer-ui/zapret2-strategies.json',unzip:o.unzip ?? ['/usr/bin/unzip','/bin/unzip'],
        base,nfqws:o.nfqws ?? base+'/nfq2/nfqws2',fake:o.fake ?? base+'/files/fake',nft:o.nft ?? '/usr/sbin/nft',
        blobdir:o.blobdir ?? '/tmp/steer-ui-zapret2-blobs',nfq_proc:o.nfq_proc ?? '/proc/net/netfilter/nfnetlink_queue',
        ports:o.ports ?? '30000-31999',qnum:o.qnum ?? 3270,
        suite:o.suite ?? SUITE,zm:o.zm ?? ZM_RAW,fs_tree:o.fs_tree ?? FS_TREE,fs_raw:o.fs_raw ?? FS_RAW,
        api:o.api ?? API,dl:o.dl ?? DL,pages:o.pages ?? PAGES,excl:o.excl ?? base+'/ipset/zapret_hosts_user_exclude.txt',
        excl_url:o.excl_url ?? EXCL_URL,def_url:o.def_url ?? ZM_RAW+'Zapret2/zapret2',seconds:o.seconds ?? 14400,wait:o.wait ?? 15,settle:o.settle ?? 2000,ready:o.ready ?? 300,
        ops:o.ops ?? {}};
};
function proc_comm(pid) { return trim(fs.readfile('/proc/'+pid+'/comm',64) ?? ''); }
function nfq_queues(z) {
    const out=[];
    for (let l in split(fs.readfile(z.nfq_proc,65536) ?? '','\n')) { const m=match(l,/^ *([0-9]+) /); if (m) push(out,int(m[1])); }
    return out;
};
function ops(p,z) {
    const o=z.ops, dir=z.run+'/test';
    const nft=argv=>p.command([z.nft,...argv],15,true);
    return {
        service:o.service ?? (act=>p.command([z.init,act],act=='status' ? 10 : 90,act!='status')),
        check:o.check ?? ((list,out,stop,n,ports)=>p.command([z.check,list,out,stop,ports ?? ''],int((n+7)/8)*9+15,true)),
        sleep:o.sleep ?? (ms=>sleep(ms)),
        download:o.download ?? ((url,file,seconds,page)=>p.download(url,file,seconds,page)),
        spawn:o.spawn ?? (args=>system(['/bin/sh','-c','secs=$1; shift; ( umask 077; exec /usr/bin/timeout -k 5 "$secs" "$@" ) </dev/null >/dev/null 2>&1 &',
            'steer-ui-zapret2',''+z.seconds,z.worker,...args])===0),
        // Таблица nftables теста: одна транзакция nft -f, атомарная замена.
        nft_load:o.nft_load ?? (text=>{ const f=dir+'/nft.txt'; fs.writefile(f,text); const r=nft(['-f',f]); fs.unlink(f); return r.code===0; }),
        nft_drop:o.nft_drop ?? (()=>nft(['delete','table','inet',TABLE]).code===0),
        nft_has:o.nft_has ?? (()=>nft(['list','table','inet',TABLE]).code===0),
        // Тестовый nfqws2 работает под своим именем: pgrep nfqws2 службы zapret2 и Zapret Manager его не видят,
        // а их killall его не трогает. timeout гасит его сам, даже если фоновый процесс SteerKA убит.
        nfq_start:o.nfq_start ?? (args=>system(['/bin/sh','-c','d=$1; secs=$2; bin=$3; shift 3; ln -sf "$bin" "$d/'+DAEMON+'" || exit 1; '+
            '( exec /usr/bin/timeout -k 3 "$secs" "$d/'+DAEMON+'" "$@" ) </dev/null >"$d/nfqws2.log" 2>&1 & echo $! >"$d/nfqws2.pid"',
            'steer-ui-zapret2',dir,'900',z.nfqws,...args])===0),
        nfq_pids:o.nfq_pids ?? (()=>{
            const out=[], pid=int(trim(fs.readfile(dir+'/nfqws2.pid',32) ?? '0'));
            if (pid>1 && index([DAEMON,'timeout'],proc_comm(pid))>=0) push(out,pid);
            for (let d in fs.lsdir('/proc') ?? []) if (match(d,/^[0-9]+$/) && proc_comm(d)==DAEMON && index(out,int(d))<0) push(out,int(d));
            return out;
        }),
        kill:o.kill ?? ((pids,sig)=>{ if (length(pids)) system(['kill','-'+sig,...map(pids,x=>''+x)]); }),
        queues:o.queues ?? (()=>nfq_queues(z)),
        nfq_log:o.nfq_log ?? (()=>fs.readfile(dir+'/nfqws2.log',4096) ?? ''),
        // Системный журнал службы (как _z2_log_tail в ZM) и таблица правил боевого zapret2 (_z2_fw_ok).
        logread:o.logread ?? (n=>p.command(['/bin/sh','-c','logread -e zapret2 2>/dev/null | tail -n "$1"','sh',''+n],8)?.text ?? ''),
        fw_ok:o.fw_ok ?? (()=>p.command([z.nft,'list','table','inet','zapret2'],10,true).code===0),
    };
}
const bad=m=>fail('invalid_args',m ?? 'Проверьте параметры запроса.');
function write(path,data) {
    const tmp=fs.dirname(path)+'/.'+fs.basename(path)+'.steer-ui';
    if (!fs.writefile(tmp,data)) { fs.unlink(tmp); return false; }
    if (!fs.rename(tmp,path)) { fs.unlink(tmp); return false; }
    return true;
}
const json_file=(path,max)=>decode(local_text(path,max ?? 1048576));
function listify(v) { return type(v)=='array' ? v : v==null ? [] : [''+v]; }
function words(v) { return filter(split(join(' ',listify(v)),/[ ,]+/),w=>w!=''); }
// uci2config: у strategy enabled по умолчанию 1, у blob и luascript — 0.
const off=v=>index(['0','no','off','false','disabled'],v)>=0;
const on=v=>index(['1','yes','on','true','enabled'],v)>=0;
const hexmark=v=>type(v)=='string' && match(v,/^0x[0-9a-fA-F]{1,8}$/) ? v : null;
const uint=(v,d,lo,hi)=>{ const n=match(''+(v ?? ''),/^[0-9]{1,6}$/) ? int(v) : d; return n<lo || n>hi ? d : n; };

// ---------- Разбор конфига ----------
export function covers443(port) {
    for (let part in split(port ?? '443',',')) {
        const m=match(trim(part),/^([0-9]{1,5})(-([0-9]{1,5}))?$/); if (!m) continue;
        const a=int(m[1]), b=m[3] ? int(m[3]) : a;
        if (a<=443 && 443<=b) return true;
    }
    return false;
};
// main — общая TLS-стратегия без списка сайтов (v1…v10 у ZM), youtube — со списком list_hosts_youtube.
// Discord, игры, DoH, QUIC, стратегии по спискам и наш отдельный обход googlevideo не перебираются.
export function classify(name,s) {
    const proto=words(s.protocol), hl=words(s.hostlist);
    if (name=='steerui_gvideo') return 'gvideo';
    if (match(name,/discord|game|doh|dns/i)) return null;
    if (length(proto) && index(proto,'tcp')<0) return null;
    if (!covers443(s.port ?? '443')) return null;
    if (index(hl,'list_hosts_youtube')>=0) return 'youtube';
    if (match(join('\n',listify(s.script)),/(^|[ \n])--(hostlist(-domains|-auto)?|ipset(-ip)?)=/)) return null;
    return length(hl) ? null : 'main';
};
export function blobs(script) {
    const out=[];
    for (let m in match(script ?? '',/(blob|pattern)=(blob_[A-Za-z0-9_.]+)/g) ?? []) if (index(out,m[2])<0) push(out,m[2]);
    return out;
};
const BODY=['port','protocol','filter_l3','filter_l7','hostlist','hostlist_exclude','ipset','ipset_exclude','script'];
function body_of(s) { const b={}; for (let k in BODY) if (s[k]!=null) b[k]=s[k]; return b; }
export function model(all) {
    const m={format:'unknown',legacy:false,strategies:[],blobs:{},lists:{},lua:[],main:{}};
    if (type(all)!='object') return m;
    const secs=sort(values(all),(a,b)=>(a['.index'] ?? 0)-(b['.index'] ?? 0));
    for (let s in secs) {
        const t=s['.type'], n=s['.name'];
        if (t=='strategy') push(m.strategies,{name:n,group:classify(n,s),on:!off(s.enabled),blobs:blobs(s.script),body:body_of(s),auto:on(s.autohostlist)});
        else if (t=='blob') m.blobs[n]={on:on(s.enabled),path:s.path};
        else if (t=='list') m.lists[n]=s.path ?? true;
        else if (t=='luascript') push(m.lua,{on:on(s.enabled),path:s.path});
        else if (t=='zapret2' || n=='main') m.main=s;
        if ('NFQWS2_OPT' in s || 'NFQWS_OPT' in s) m.legacy=true;
    }
    m.format=length(m.strategies) ? 'sections' : m.legacy ? 'legacy' : 'unknown';
    return m;
};
export function current(m,group) { return map(filter(m.strategies,s=>s.group==group && s.on),s=>s.name); };
function cursor(p,z,dir) {
    let mod; try { mod=require('uci'); } catch (_) { return null; }
    if (!private_dir(p,z.run) || !private_dir(p,z.run+'/uci')) return null;
    // Свой каталог изменений: несохранённые правки LuCI в /tmp/.uci не попадут в наш commit.
    return mod.cursor(dir ?? z.confdir,z.run+'/uci');
};
function load(p,z) {
    if (fs.stat(z.conf)?.type!='file') return null;
    const c=cursor(p,z); if (!c) return null;
    return {c,m:model(c.get_all('zapret2'))};
}
function catalog_entry(e) {
    return type(e?.name)=='string' && match(e.name,/^[A-Za-z0-9_]{1,40}$/) && index(GROUPS,e.group)>=0 && type(e.script)=='string' && !match(e.script,/['"$`\\]/);
}
// Набор стратегий ZM для zapret2: свежий файл files/Zapret2/zapret2 (как его ставит ZM), иначе поставляемая копия.
export function catalog(z) {
    const fresh=json_file(z.run+'/src/zm.json',262144)?.strategies;
    const out=[];
    for (let e in type(fresh)=='array' && length(fresh) ? fresh : json_file(z.catalog,262144)?.strategies ?? []) if (catalog_entry(e)) push(out,e);
    return out;
};
// Секции strategy из UCI-файла ZM: группа — по тем же правилам, что у конфига роутера.
export function zm_catalog(all) {
    const out=[];
    for (let s in sort(values(all ?? {}),(a,b)=>(a['.index'] ?? 0)-(b['.index'] ?? 0))) {
        if (s['.type']!='strategy') continue;
        const e={name:s['.name'],group:classify(s['.name'],s),...body_of(s)};
        if (catalog_entry(e)) push(out,e);
    }
    return out;
};
export function candidates(m,cat,group) {
    const out=[], seen={};
    for (let s in m.strategies) if (s.group==group) {
        push(out,{name:s.name,group,source:'config',profiles:[{sec:s.name,...s.body}],blobs:s.blobs}); seen[s.name]=true;
    }
    for (let e in cat) if (e.group==group && !seen[e.name]) {
        const b={...e}; delete b.name; delete b.group;
        push(out,{name:e.name,group,source:'catalog',profiles:[{sec:e.name,...b}],blobs:blobs(e.script)});
    }
    return out;
};

// ---------- Ввод человека ----------
// Формат как у /root/custom_test.txt Zapret Manager: строка «#имя», под ней аргументы nfqws2.
// В тексте нет кавычек, $, ` и \: uci2config склеивает скрипт в одну строку для оболочки.
export function parse_custom(text) {
    if (type(text)!='string' || length(text)>16384) return {list:null,error:'Список своих стратегий длиннее 16 КБ.'};
    const out=[]; let cur=null;
    for (let raw in split(replace(text,/\r/g,''),'\n')) {
        const line=trim(raw); if (line=='') continue;
        if (substr(line,0,1)=='#') {
            const name=trim(substr(line,1));
            if (name=='' || length(name)>80 || match(name,/[[:cntrl:]'"\\$`|]/)) return {list:null,error:'Имя стратегии после # — до 80 знаков, без кавычек, $, ` и |.'};
            for (let c in out) if (c.name==name) return {list:null,error:'Имя «'+name+'» повторяется.'};
            cur={name,lines:[]}; push(out,cur); continue;
        }
        if (!cur) return {list:null,error:'Каждая стратегия начинается со строки «#имя».'};
        if (length(line)>1024 || !match(line,/^--[A-Za-z0-9_=:,.+\/<>@%~# -]+$/)) return {list:null,error:'В «'+cur.name+'» строка должна начинаться с -- и не содержать кавычек, $, ` и \\.'};
        push(cur.lines,line);
    }
    if (!length(out)) return {list:null,error:'Добавьте хотя бы одну стратегию: строка «#имя», под ней аргументы.'};
    if (length(out)>30) return {list:null,error:'Не больше 30 своих стратегий за раз.'};
    for (let c in out) if (!length(c.lines)) return {list:null,error:'У «'+c.name+'» нет аргументов.'};
    return {list:map(out,c=>({name:c.name,script:join('\n',c.lines)})),error:null};
};
export function parse_domains(list) {
    if (type(list)!='array' || length(list)>100) return {list:null,error:'Укажите до 30 доменов.'};
    const out=[];
    for (let d in list) {
        if (type(d)!='string' || length(d)>300) return {list:null,error:'Укажите до 30 доменов.'};
        let h=lc(trim(d)); h=replace(h,/^[a-z]+:\/\//,''); h=replace(h,/[\/?#:].*$/,'');
        if (h=='') continue;
        if (length(h)>253 || !match(h,HOST_RX)) return {list:null,error:'Не похоже на домен: '+substr(d,0,80)};
        if (index(out,h)<0) push(out,h);
    }
    if (!length(out)) return {list:null,error:'Введите хотя бы один домен.'};
    return {list:slice(out,0,30),error:null};
};

// ---------- Ключи результатов (_test_vkey) ----------
export function vkey(base,ipid,gv) { return base+(ipid ? '_ipid' : '')+(gv ? '_gv'+gv : ''); };
export function key_ok(k) {
    return type(k)=='string' && (index(MODES,k)>=0 || !!match(k,/^(youtube|custom_yt)(_ipid)?(_gv[0-9]{1,2})?$/));
};

// ---------- Выбор победителя (_test_sort_results, _za_main / _za_youtube) ----------
// Разница меньше 5 % (но не меньше 2 сайтов) — шум одной пробы.
export function need(total) { const n=int((total ?? 0)*5/100); return n<2 ? 2 : n; };
export function ctrl_high(ctrl) { return !!ctrl && ctrl.total>0 && ctrl.ok*100>=ctrl.total*80; };
// sort -k1,1 -nr по строкам «имя → ok/tot»: равные по числу идут по строке целиком в обратном порядке.
// Пропущенные (у ZM их нет: там стратегия просто не открывает сайты) — в конце, в порядке перебора.
export function ranked(items) {
    const rows=map(items,(it,i)=>({it,i,line:it.name+' → '+it.ok+'/'+it.total}));
    return map(sort(rows,(a,b)=>{
        const ea=!!a.it.error, eb=!!b.it.error;
        if (ea!=eb) return ea ? 1 : -1;
        if (ea) return a.i-b.i;
        if (a.it.ok!=b.it.ok) return b.it.ok-a.it.ok;
        return a.line<b.line ? 1 : a.line>b.line ? -1 : a.i-b.i;
    }),r=>r.it);
};
export function best_of(items) { for (let it in ranked(items)) if (!it.error && !it.probe) return it; return null; };
// cur — текущая настройка группы на тех же сайтах сразу после теста.
export function decide(r) {
    if (r.nochange) return 'nochange';
    if (r.stopped || !r.best) return 'none';
    if (ctrl_high(r.ctrl)) return 'ctrl';
    if (r.cur?.name!=null && r.cur.name===r.best.name) return 'kept';
    const cok=r.cur?.ok ?? 0;
    if (r.best.ok<=cok) return 'kept';
    return r.best.ok-cok<need(r.best.total) ? 'close' : 'apply';
};
// После применения: открылось меньше, чем было, — ещё одна проба; снова меньше — откат.
export function verified(before,first,second) { return first>=before || (second!=null && second>=before); };

// ---------- Подбор сборки (_z2_gh_arch_cands, _z2_gh_pick) ----------
export function arch_candidates(a) {
    const out=[a];
    if (index(['aarch64_cortex-a73','aarch64_cortex-a57','aarch64_cortex-a55','aarch64_cortex-a35','aarch64_cortex-a65'],a)>=0) push(out,'aarch64_cortex-a53');
    if (a=='mipsel_24kc') push(out,'@none');
    if (match(a,/^aarch64_/)) push(out,'aarch64_generic');
    if (a=='arm_cortex-a9_neon' || a=='arm_cortex-a9_vfpv3-d16') push(out,'arm_cortex-a9');
    if (a=='arm_cortex-a7_vfpv4') push(out,'arm_cortex-a7_neon-vfpv4','arm_cortex-a7');
    return uniq(out);
};
export function pick_asset(names,tag,a,release,apk) {
    const ver=replace(tag ?? '',/^v/,''), snapshot=!match(release ?? '',/^[0-9]+\.[0-9]+/);
    const branch=match(release ?? '',/^([0-9]+\.[0-9]+)/)?.[1], major=snapshot ? (apk ? '25' : '24') : split(release,'.')[0];
    if (!match(ver,/^[0-9][0-9A-Za-z.+-]*$/)) return null;
    for (let cand in arch_candidates(a)) {
        const pre='zapret2-openwrt-'+ver+'-'+(cand=='@none' ? '' : cand+'-');
        let best=null;
        for (let f in names) {
            if (type(f)!='string' || index(f,pre)!=0 || substr(f,-4)!='.zip') continue;
            const suf=substr(f,length(pre),length(f)-length(pre)-4);
            if (cand=='@none' && match(suf,/^[A-Za-z]/)) continue;
            const isapk=substr(suf,-4)=='-apk';
            if (isapk!=!!apk) continue;
            const bv=isapk ? substr(suf,0,length(suf)-4) : suf;
            if (!match(bv,/^[0-9]+(\.[0-9]+)*$/)) continue;
            let pri=0;
            if (snapshot) pri=index(bv,major+'.')==0 ? 0 : 1;
            else if (bv!=branch && index(bv,branch+'.')!=0) continue;
            if (!best || pri<best.pri || (pri==best.pri && version_cmp(bv,best.bv)>0)) best={file:f,bv,pri};
        }
        if (best) return {file:best.file,arch:cand=='@none' ? a : cand,build:best.bv};
    }
    return null;
};

// ---------- Источники стратегий ----------
// Варианты gVideo у ZM записаны для zapret (nfqws1). Перекладываем только то, что один в один есть в
// zapret-antidpi.lua (там у каждой функции указан её аналог «nfqws1 : --dpi-desync=…»); остальное — честно
// «не переносится». Фулинг и повторы nfqws1 относятся только к подменным пакетам — так же и здесь.
const V1_OPTS=['filter-tcp','filter-l7','hostlist-domains','dpi-desync','dpi-desync-split-pos','dpi-desync-split-seqovl','dpi-desync-split-seqovl-pattern',
    'dpi-desync-fake-tls','dpi-desync-fake-tls-mod','dpi-desync-fooling','dpi-desync-badseq-increment','dpi-desync-badack-increment',
    'dpi-desync-repeats','dpi-desync-ttl','dpi-desync-autottl','dpi-desync-fakedsplit-pattern','ip-id'];
function v1_blob(v,need) {
    if (match(v ?? '',/^0x[0-9A-Fa-f]+$/) && length(v)>=4 && length(v)<=514) return v;
    const m=match(v ?? '',/^\/opt\/zapret\/files\/fake\/([A-Za-z0-9_.-]+)\.bin$/);
    if (!m) return null;
    const b='blob_'+replace(m[1],/[^A-Za-z0-9_]/g,'_'); if (index(need,b)<0) push(need,b);
    return b;
};
export function nfqws1_to2(lines) {
    const o={}, fakes=[], need=[]; let mod0=null;
    for (let l in lines) {
        const m=match(l,/^--([a-z0-9-]+)(=(.*))?$/);
        if (!m || index(V1_OPTS,m[1])<0) return {why:m ? '--'+m[1] : l};
        const k=m[1], v=m[3] ?? '';
        if (k=='dpi-desync-fake-tls') push(fakes,{v,mod:null});
        else if (k=='dpi-desync-fake-tls-mod') { if (length(fakes)) fakes[length(fakes)-1].mod=v; else mod0=v; }
        else if (k in o) return {why:'--'+k+' дважды'};
        else o[k]=v;
    }
    if (!o['dpi-desync']) return {why:'нет --dpi-desync'};
    if (!length(fakes)) push(fakes,{v:'fake_default_tls',mod:mod0});
    const fool=[];
    for (let f in split(o['dpi-desync-fooling'] ?? '',',')) {
        if (f=='') continue;
        if (f=='badsum') push(fool,'badsum');
        else if (f=='badseq') push(fool,'tcp_seq='+(o['dpi-desync-badseq-increment'] ?? '-10000'),'tcp_ack='+(o['dpi-desync-badack-increment'] ?? '-66000'));
        else if (f=='md5sig') push(fool,'tcp_md5');
        else if (f=='ts') push(fool,'tcp_ts=-600000');
        else return {why:'фулинг '+f};
    }
    for (let k in ['dpi-desync-badseq-increment','dpi-desync-badack-increment','dpi-desync-repeats','dpi-desync-ttl','dpi-desync-split-seqovl'])
        if (k in o && !match(o[k],/^-?[0-9]{1,7}$/)) return {why:'--'+k+'='+o[k]};
    if (o['dpi-desync-ttl']) push(fool,'ip_ttl='+o['dpi-desync-ttl']);
    if ('dpi-desync-autottl' in o) {
        const a=match(o['dpi-desync-autottl'],/^(-?[0-9]{1,3}):([0-9]{1,3}-[0-9]{1,3})$/);
        if (!a) return {why:'--dpi-desync-autottl='+o['dpi-desync-autottl']};
        push(fool,'ip_autottl='+a[1]+','+a[2]);
    }
    const rep=o['dpi-desync-repeats'] ? ['repeats='+o['dpi-desync-repeats']] : [];
    if ('ip-id' in o && o['ip-id']!='zero') return {why:'--ip-id='+o['ip-id']};
    const ipid='ip-id' in o ? ['ip_id=zero'] : [];
    const pos=o['dpi-desync-split-pos'] ?? '2';
    if (!match(pos,/^[a-z0-9+,-]{1,128}$/)) return {why:'--dpi-desync-split-pos='+pos};
    const seq=[];
    if (o['dpi-desync-split-seqovl']) {
        push(seq,'seqovl='+o['dpi-desync-split-seqovl']);
        if (o['dpi-desync-split-seqovl-pattern']) {
            const b=v1_blob(o['dpi-desync-split-seqovl-pattern'],need); if (!b) return {why:'шаблон '+o['dpi-desync-split-seqovl-pattern']};
            push(seq,'seqovl_pattern='+b);
        }
    }
    const fn=[];
    for (let mode in split(o['dpi-desync'],',')) {
        if (mode=='fake') {
            for (let f in fakes) {
                const b=f.v=='fake_default_tls' ? f.v : v1_blob(f.v,need); if (!b) return {why:'фейк '+f.v};
                const tm=f.mod && f.mod!='none' && substr(b,0,2)!='0x' ? ['tls_mod='+f.mod] : [];
                if (length(tm) && !match(f.mod,/^[a-z0-9=.,_-]{1,128}$/)) return {why:'--dpi-desync-fake-tls-mod='+f.mod};
                push(fn,join(':',['fake','blob='+b,...fool,...rep,...tm,...ipid]));
            }
        } else if (index(['multisplit','split','split2'],mode)>=0) push(fn,join(':',['multisplit','pos='+pos,...seq,...ipid]));
        else if (index(['multidisorder','disorder','disorder2'],mode)>=0) push(fn,join(':',['multidisorder','pos='+pos,...seq,...ipid]));
        else if (mode=='fakedsplit' || mode=='fakeddisorder') {
            const pat=[];
            if (o['dpi-desync-fakedsplit-pattern']) { const b=v1_blob(o['dpi-desync-fakedsplit-pattern'],need); if (!b) return {why:'шаблон '+o['dpi-desync-fakedsplit-pattern']}; push(pat,'pattern='+b); }
            push(fn,join(':',[mode,'pos='+split(pos,',')[0],...pat,...seq,...fool,...rep,...ipid]));
        } else return {why:'--dpi-desync='+mode};
    }
    const script=['--payload=tls_client_hello',...map(fn,f=>'--lua-desync='+f)];
    if (o['hostlist-domains']) {
        if (!match(o['hostlist-domains'],/^[a-z0-9.,-]+$/) || length(o['hostlist-domains'])>256) return {why:'--hostlist-domains'};
        unshift(script,'--hostlist-domains='+o['hostlist-domains']);
    }
    const prof={port:o['filter-tcp'] ?? '443',protocol:['tcp']};
    if (!match(prof.port,/^[0-9,-]{1,64}$/)) return {why:'--filter-tcp'};
    if (o['filter-l7']) prof.filter_l7=split(o['filter-l7'],',');
    prof.script=join('\n',script);
    return {profile:prof,blobs:need};
};
// Блоки «#имя» и строки под ними (формат StrGVideo и custom_test.txt ZM).
export function blocks(text) {
    const out=[]; let cur=null;
    for (let raw in split(replace(text ?? '',/\r/g,''),'\n')) {
        const l=trim(raw); if (l=='') continue;
        if (substr(l,0,1)=='#') { cur={name:trim(substr(l,1)),lines:[]}; push(out,cur); }
        else if (cur) push(cur.lines,l);
    }
    return out;
};
// .bat Flowseal на winws2: профиль сайтов из list-general (в ZM fs2 — роль user) переносится как основная стратегия.
// Аргументы через пробел, кавычки снимаются; ^ в конце строки — продолжение.
function bat_tokens(text) {
    const out=[]; let cur='', q='', have=false;
    const s=replace(replace(text ?? '',/\r/g,''),/\^\n/g,' ');
    for (let i=0;i<length(s);i++) {
        const c=substr(s,i,1);
        if (q!='') { if (c==q) q=''; else cur+=c; continue; }
        if (c=='"') { q=c; have=true; continue; }
        if (c==' ' || c=='\t' || c=='\n') { if (cur!='' || have) push(out,cur); cur=''; have=false; continue; }
        cur+=c;
    }
    if (cur!='' || have) push(out,cur);
    return out;
};
export function bat_profile(text,aliases) {
    const toks=bat_tokens(text), profs=[], inline={}; let cur=null, started=false;
    for (let t in toks) {
        if (!started) { if (match(t,/winws2?\.exe$/)) started=true; continue; }
        const ib=length(t)<=560 ? match(t,/^--blob=([A-Za-z0-9_]{1,32}):(0x[0-9A-Fa-f]{2,})$/) : null;
        if (ib) { inline[ib[1]]=ib[2]; continue; }
        if (t=='--new') { cur=null; continue; }
        if (substr(t,0,2)!='--') continue;
        if (!cur) { cur=[]; push(profs,cur); }
        push(cur,t);
    }
    let pick=null;
    for (let pr in profs) {
        const tcp=filter(pr,t=>index(t,'--filter-tcp=')==0), gen=filter(pr,t=>match(t,/^--hostlist=.*list-general\.txt$/));
        if (length(tcp) && covers443(substr(tcp[0],13)) && length(gen)) { pick=pr; break; }
    }
    if (!pick) return {why:'нет профиля сайтов list-general'};
    const script=[], need=[];
    let port='443', l7=null, bad_blob=null;
    for (let t in pick) {
        const m=match(t,/^--([a-z0-9-]+)(=(.*))?$/); if (!m) return {why:t};
        const k=m[1], v=m[3] ?? '';
        if (k=='filter-tcp') { port=v; continue; }
        if (k=='filter-l7') { l7=split(v,','); continue; }
        if (index(['name','hostlist','hostlist-exclude','ipset','ipset-exclude','import','template','filter-l3'],k)>=0) continue;
        const vm=match(v,/%[A-Za-z_0-9]+%/); if (vm) return {why:'переменная '+vm[0]};
        let w=t;
        if (k=='lua-desync') {
            w=replace(t,/(blob|pattern|seqovl_pattern)=([A-Za-z0-9_.]+)/g,(all,key,al)=>{
                if (inline[al]) return key+'='+inline[al];
                const f=aliases[al];
                if (!f) { if (!match(al,/^(fake_default_(tls|http|quic)|0x[0-9A-Fa-f]+|blob_[A-Za-z0-9_]+)$/)) bad_blob ??= al; return all; }
                // Свои имена: файл Flowseal с тем же именем, что в пакете zapret2 (stun.bin), может отличаться.
                const b='blob_fs_'+replace(replace(f,/\.bin$/,''),/[^A-Za-z0-9_]/g,'_');
                if (!length(filter(need,x=>x.name==b))) push(need,{name:b,file:f});
                return key+'='+b;
            });
        }
        if (!match(w,ARG_RX)) return {why:t};
        push(script,w);
    }
    if (bad_blob) return {why:'блоб '+bad_blob};
    if (!match(port,/^[0-9,-]{1,64}$/)) return {why:'--filter-tcp='+port};
    const prof={port,protocol:['tcp'],hostlist_exclude:['list_hosts_user_exclude','list_hosts_youtube'],script:join('\n',script)};
    if (l7) prof.filter_l7=l7;
    return {profile:prof,blobs:need};
};
export function lua_aliases(text) {
    const out={};
    for (let m in match(text ?? '',/([A-Za-z0-9_]+)[ \t]*=[ \t]*"([A-Za-z0-9_.-]+\.bin)"/g) ?? []) out[m[1]]=m[2];
    return out;
};
function fresh(path,seconds) { const st=fs.stat(path); return !!st && time()-st.mtime<seconds; }
function src_dir(p,z) { return private_dir(p,z.run) && private_dir(p,z.run+'/src') ? z.run+'/src' : null; }
// Набор ZM для zapret2 — раз в сутки; при неудаче — поставляемая копия.
function refresh_zm(p,z,o,say) {
    const d=src_dir(p,z); if (!d || fresh(d+'/zm.json',86400)) return;
    say('==> Скачиваем набор стратегий Zapret Manager для zapret2');
    let n=0;
    if (o.download(z.zm+'Zapret2/zapret2',d+'/zm.uci',20) && private_dir(p,d+'/zmconf')) {
        fs.rename(d+'/zm.uci',d+'/zmconf/zapret2');
        let mod=null; try { mod=require('uci'); } catch (_) {}
        const c=mod?.cursor(d+'/zmconf',d+'/zmdelta'), list=zm_catalog(c?.get_all('zapret2'));
        n=length(list);
        if (n) write(d+'/zm.json',sprintf('%J',{strategies:list}));
    }
    fs.unlink(d+'/zm.uci');
    say(n ? '   ✓ стратегий в наборе: '+n : '   ! не скачался — берём набор, поставляемый с панелью');
};
// StrGVideo ZM → профили zapret2. Список вариантов сохраняется на флеше: по нему панель показывает выбор gVideo.
export function gvideo(z) {
    const v=json_file(z.state+'/zapret2-gvideo.json',262144);
    return type(v?.items)=='array' ? v : {at:0,items:[]};
};
function refresh_gv(p,z,o,say) {
    const d=src_dir(p,z), cur=gvideo(z);
    if (!d || (length(cur.items) && time()-cur.at<86400)) return cur;
    say('==> Скачиваем варианты gVideo Zapret Manager');
    if (!o.download(z.zm+'StrGVideo',d+'/gv.txt',20)) { say('   ! не скачались'+(length(cur.items) ? ' — берём прежний список' : '')); return cur; }
    const items=[];
    for (let b in blocks(fs.readfile(d+'/gv.txt',262144))) {
        const m=match(b.name,/^gVideo([0-9]{1,2})$/); if (!m) continue;
        const t=nfqws1_to2(b.lines);
        push(items,t.profile ? {id:m[1],profile:t.profile,blobs:t.blobs} : {id:m[1],why:t.why});
    }
    fs.unlink(d+'/gv.txt');
    if (!length(items)) { say('   ! в списке нет вариантов gVideo'); return cur; }
    const out={at:time(),items};
    if (private_dir(p,z.state)) write(z.state+'/zapret2-gvideo.json',sprintf('%J',out));
    const skip=filter(items,x=>x.why);
    say('   ✓ вариантов: '+length(items)+(length(skip) ? ', не переносятся в zapret2: '+join(', ',map(skip,x=>'gVideo'+x.id+' ('+x.why+')')) : ''));
    return out;
};
function enc(s) { return replace(s,/[^A-Za-z0-9._~\/-]/g,c=>sprintf('%%%02X',ord(c))); }
// Стратегии Flowseal: список general*.bat, blobs.lua и сами .bat — раз в сутки, в /tmp.
function refresh_fs(p,z,o,say) {
    const d=src_dir(p,z); if (!d) return [];
    const cached=json_file(d+'/fs.json',1048576);
    if (type(cached?.items)=='array' && fresh(d+'/fs.json',86400)) return cached.items;
    say('==> Скачиваем стратегии Flowseal (github.com/'+FS_REPO+')');
    let names=[];
    if (o.download(z.fs_tree,d+'/tree.json',25)) {
        for (let e in json_file(d+'/tree.json',4194304)?.tree ?? [])
            if (type(e?.path)=='string' && match(e.path,/^general[^\/]*\.bat$/) && length(e.path)<80 && index(names,e.path)<0) push(names,e.path);
    }
    fs.unlink(d+'/tree.json');
    // Порядок как в списке ZM (FS2_ALIST), новые файлы — после; GitHub API не ответил — весь список ZM.
    names=length(names) ? [...filter(FS_LIST,n=>index(names,n)>=0),...filter(names,n=>index(FS_LIST,n)<0)] : [...FS_LIST];
    const aliases=o.download(z.fs_raw+'lua/blobs.lua',d+'/blobs.lua',20) ? lua_aliases(fs.readfile(d+'/blobs.lua',65536)) : {};
    fs.unlink(d+'/blobs.lua');
    const items=[], skip=[];
    for (let n in names) {
        if (!o.download(z.fs_raw+enc(n),d+'/bat',20)) { push(skip,n+' (не скачался)'); continue; }
        const r=bat_profile(fs.readfile(d+'/bat',262144),aliases), name=replace(n,/\.bat$/,'');
        if (r.profile) push(items,{name,profile:r.profile,blobs:r.blobs}); else push(skip,name+' ('+r.why+')');
    }
    fs.unlink(d+'/bat');
    if (length(items)) write(d+'/fs.json',sprintf('%J',{items}));
    say(length(items) ? '   ✓ стратегий: '+length(items)+(length(skip) ? ', пропущены: '+join(', ',skip) : '') : '   ! ни одной стратегии Flowseal не получено');
    return items;
}
// Файлы блобов Flowseal, которых нет в пакете zapret2, — в общий для nfqws2 каталог (он работает от daemon).
function fs_blob(p,z,o,b) {
    const path=z.blobdir+'/'+b.file;
    if (fs.stat(path)?.size>0) return path;
    fs.mkdir(z.blobdir,493);
    const st=fs.lstat(z.blobdir);
    if (st?.type!='directory' || st.uid!==p.owner || (st.mode & 18)) return null;
    return o.download(z.fs_raw+'bin/'+enc(b.file),path,20) && fs.chmod(path,420) ? path : null;
}

// ---------- Изолированный запуск ----------
// Своя таблица nftables: соединения проверки — только с портов z.ports. Пакеты помечаются меткой
// десинхронизации zapret2 (DESYNC_MARK): его цепочки начинаются с «mark and DESYNC_MARK == 0», поэтому
// пропускают их, как пакеты собственного nfqws2. Очередь — до метки: nfqws2 пропускает помеченные пакеты.
export function nft_rules(t) {
    const P=t.ports, M=t.mark, q=t.q;
    const r=[
        'table inet '+TABLE,'delete table inet '+TABLE,'table inet '+TABLE+' {',
        // Как predefrag zapret2: свои подменные пакеты nfqws2 (уже с меткой) — мимо conntrack.
        '\tchain predefrag {','\t\ttype filter hook output priority -401; policy accept;',
        // Фрагменты без TCP-заголовка по порту не узнать: правило то же, что у zapret2, — только по метке.
        '\t\tmeta mark and '+M+' != 0 ip frag-off & 0x1fff != 0 notrack',
        '\t\tmeta mark and '+M+' != 0 exthdr frag exists notrack',
        '\t\ttcp sport '+P+' meta mark and '+M+' != 0 tcp flags & (syn | rst | ack) == 0 notrack','\t}',
        '\tchain out_queue {','\t\ttype filter hook output priority -60; policy accept;',
        ...(q!=null ? ['\t\tct direction original tcp sport '+P+' ct original packets 1-'+t.out+' meta mark and '+M+' == 0 queue num '+q+' bypass'] : []),'\t}',
        '\tchain out_mark {','\t\ttype filter hook output priority -55; policy accept;',
        '\t\tct direction original tcp sport '+P+' meta mark set meta mark or '+M+' ct mark set ct mark or '+M,'\t}',
        '\tchain in_queue {','\t\ttype filter hook prerouting priority -170; policy accept;',
        ...(q!=null ? ['\t\tct direction reply tcp dport '+P+' ct reply packets 1-'+t.in+' meta mark and '+M+' == 0 queue num '+q+' bypass'] : []),
        '\t\ticmp type time-exceeded ct original proto-src '+P+' ct mark and '+M+' != 0 drop',
        '\t\ticmpv6 type time-exceeded ct original proto-src '+P+' ct mark and '+M+' != 0 drop','\t}',
        '\tchain in_mark {','\t\ttype filter hook prerouting priority -165; policy accept;',
        '\t\tct direction reply tcp dport '+P+' meta mark set meta mark or '+M,'\t}',
        '}',''];
    return join('\n',r);
};
// Аргументы nfqws2 так же, как их собирают uci2config и init.d/openwrt/zapret2 пакета zapret2-openwrt.
function list_path(z,lists,name) {
    let path=lists[name];
    if (path===true || path==null) path=name=='list_hosts_youtube' ? z.base+'/ipset/zapret_hosts_youtube.txt'
        : name=='list_hosts_user_exclude' ? z.base+'/ipset/zapret_hosts_user_exclude.txt'
        : name=='list_hosts_googlevideo' ? z.base+'/ipset/zapret_hosts_googlevideo.txt' : null;
    if (type(path)!='string' || match(path,/\.\./) || !match(path,/^\/[A-Za-z0-9 ,.:=\/_-]+$/)) return null;
    if (fs.stat(path+'.gz')?.type=='file') return path+'.gz';
    return fs.stat(path)?.type=='file' ? path : null;
};
export function blob_path(z,m,name,extra) {
    if (extra?.[name]) return extra[name];
    let path=m.blobs[name]?.path;
    if (type(path)!='string') path=z.fake+'/'+substr(name,5)+'.bin';
    return substr(name,0,5)=='blob_' || m.blobs[name] ? (fs.stat(path)?.type=='file' ? path : null) : null;
};
export function nfq_args(z,m,profiles,q,extra) {
    const mn=m.main ?? {}, user=match(mn.ws_user ?? '',/^[A-Za-z0-9_-]{1,32}$/) ? mn.ws_user : 'daemon';
    const mark=hexmark(mn.desync_mark) ?? '0x40000000', gc=match(''+(mn.lua_gc ?? '600'),/^[0-9]{1,6}$/) ? ''+(mn.lua_gc ?? '600') : '600';
    const a=['--user='+user,'--fwmark='+mark];
    for (let f in ['zapret-lib','zapret-antidpi','zapret-auto']) push(a,'--lua-init=@'+z.base+'/lua/'+f+'.lua');
    push(a,'--qnum='+q);
    if (gc!='0') push(a,'--lua-gc='+gc);
    if (match(mn.ctrack_timeouts ?? '',/^[0-9]{1,5}(:[0-9]{1,5}){2,3}$/)) push(a,'--ctrack-timeouts='+mn.ctrack_timeouts);
    for (let l in m.lua) if (l.on && type(l.path)=='string' && fs.stat(l.path)?.type=='file') push(a,'--lua-init=@'+l.path);
    const need=[], missing=[];
    for (let n,b in m.blobs) if (b.on) push(need,n);
    for (let pr in profiles) for (let b in blobs(pr.script)) if (index(need,b)<0) push(need,b);
    for (let n in need) {
        const path=blob_path(z,m,n,extra);
        if (path) push(a,'--blob='+n+':@'+path);
        else if (!m.blobs[n]?.on) push(missing,n);
    }
    if (length(missing)) return {missing:missing[0]};
    for (let i,pr in profiles) {
        if (i) push(a,'--new');
        const part=['--name='+pr.sec], seen={};
        const port=match(pr.port ?? '443',/^~?[0-9]+(-[0-9]+)?(,~?[0-9]+(-[0-9]+)?)*$/) ? pr.port ?? '443' : '443';
        let proto=filter(words(pr.protocol),x=>x=='tcp' || x=='udp'); if (!length(proto)) proto=['tcp'];
        for (let x in proto) push(part,'--filter-'+x+'='+port);
        const l3=filter(words(pr.filter_l3),x=>x=='ipv4' || x=='ipv6'); if (length(l3)) push(part,'--filter-l3='+join(',',l3));
        const l7=filter(uniq(words(pr.filter_l7)),x=>match(x,/^(all|unknown|known|tls|http|quic|dns|stun|wireguard|dht|discord|xmpp|mtproto)$/));
        if (length(l7)) push(part,'--filter-l7='+join(',',l7));
        for (let pair in [['hostlist','--hostlist'],['hostlist_exclude','--hostlist-exclude'],['ipset','--ipset'],['ipset_exclude','--ipset-exclude']])
            for (let n in listify(pr[pair[0]])) {
                const path=list_path(z,m.lists,n); if (!path) continue;
                const opt=pair[0]=='hostlist' && match(n,/exclude/) ? '--hostlist-exclude' : pair[1];
                push(part,opt+'='+path);
            }
        for (let w in split(join(' ',listify(pr.script)),/[ \t\n]+/)) if (w!='' && !match(w,/^<HOSTLIST/)) push(part,w);
        for (let w in part) {
            if (match(w,/^--(hostlist|hostlist-exclude|ipset|ipset-exclude|hostlist-auto)=/)) { if (seen[w]) continue; seen[w]=true; }
            push(a,w);
        }
    }
    return {args:a,mark};
};
// Убрать таблицу и тестовый nfqws2: после теста, при ошибке, остановке и при восстановлении после сбоя.
function cleanup(z,o) {
    let pids=o.nfq_pids();
    if (length(pids)) { o.kill(pids,'TERM'); for (let i=0;i<20 && length(pids);i++) { o.sleep(100); pids=o.nfq_pids(); } if (length(pids)) o.kill(pids,'KILL'); }
    if (o.nft_has()) o.nft_drop();
    fs.unlink(z.run+'/test/active'); fs.unlink(z.run+'/test/'+DAEMON); fs.unlink(z.run+'/test/nfqws2.pid');
    return !o.nft_has();
}
function iso_ctl(p,z,o,m) {
    const mn=m.main ?? {}, mark=hexmark(mn.desync_mark) ?? '0x40000000';
    const out=uint(mn.nfqws_tcp_pkt_out,25,1,1000), inn=uint(mn.nfqws_tcp_pkt_in,5,1,1000);
    let q=null;
    const table=queue=>o.nft_load(nft_rules({ports:z.ports,mark,q:queue,out,in:inn}));
    let self=null;
    self={
        // Таблица без очереди: соединения проверки идут мимо zapret2 и мимо обхода — контрольный замер.
        begin:()=>{
            if (!private_dir(p,z.run+'/test') || !fs.writefile(z.run+'/test/active',''+time())) return 'io';
            const used=o.queues();
            for (let i=0;i<100;i++) if (index(used,z.qnum+i)<0) { q=z.qnum+i; break; }
            if (q==null) return 'queue';
            return table(null) ? null : 'nft';
        },
        queue:()=>table(q) ? null : 'nft',
        start:(profiles,extra)=>{
            self.stop();
            const r=nfq_args(z,m,profiles,q,extra);
            if (r.missing) return {error:'blob',detail:r.missing};
            if (!o.nfq_start(r.args)) return {error:'start',detail:''};
            for (let i=0;i<z.ready;i++) {
                if (index(o.queues(),q)>=0 && length(o.nfq_pids())) return {};
                if (!length(o.nfq_pids())) break;
                o.sleep(100);
            }
            // Живой процесс без очереди: nfqws2 ещё грузит Lua (на MIPS это десятки секунд), а не отказ стратегии.
            const slow=length(o.nfq_pids())>0, log=trim(o.nfq_log()); self.stop();
            if (slow) return {error:'slow',detail:''};
            return {error:'start',detail:substr(join(' ',slice(split(log,'\n'),-3)),0,300)};
        },
        alive:()=>index(o.queues(),q)>=0 && length(o.nfq_pids())>0,
        stop:()=>{
            let pids=o.nfq_pids(); if (!length(pids)) return;
            o.kill(pids,'TERM');
            for (let i=0;i<20 && length(pids);i++) { o.sleep(100); pids=o.nfq_pids(); }
            if (length(pids)) o.kill(pids,'KILL');
        },
        end:()=>cleanup(z,o),
    };
    return self;
};
function leftovers(z) { return !!fs.stat(z.run+'/test/active') || !!fs.stat(z.run+'/test/nfqws2.pid'); }

// ---------- Состояние ----------
function settings(z) {
    const v=json_file(z.state+'/zapret2.json',262144), s={...DEFAULTS,...(type(v)=='object' ? v : {})};
    s.log=type(v?.log)=='array' ? v.log : [];
    s.domains=type(v?.domains)=='array' ? v.domains : [];
    s.custom_domains=type(v?.custom_domains)=='array' ? v.custom_domains : [];
    if (s.mode=='main') s.mode='v';
    if (index(['v','flowseal','v_flowseal','youtube'],s.mode)<0) s.mode='v_flowseal';
    return s;
}
function update_settings(p,z,fn) {
    if (!private_dir(p,z.state)) return false;
    const lk=fs.open(z.state+'/zapret2.lock','a',384); if (!lk?.lock('x')) { lk?.close(); return false; }
    let ok=false;
    try { const s=settings(z); fn(s); ok=write(z.state+'/zapret2.json',sprintf('%J\n',s)); } catch (_) { ok=false; }
    lk.close(); return ok;
}
export function busy(p,z) {
    if (!fs.lstat(z.run)) return false;
    const st=fs.stat(z.run+'/starting');
    if (st && time()-st.mtime<30) return true;
    if (!private_dir(p,z.run)) return true;
    const fp=fs.open(z.run+'/lock','a',384); if (!fp) return true;
    const free=fp.lock('xn'); fp.close();
    return !free;
};
const results_path=(z,key)=>z.run+'/results-'+key+'.json';
function svc_running(o) { return !!match(o.service('status')?.text ?? '',/(^|\n)running/); }
function restart(z,o) {
    o.service('restart');
    for (let i=0;i<z.wait;i++) {
        if (svc_running(o)) { o.sleep(z.settle); return true; }
        o.sleep(1000);
    }
    return false;
};
function put_conf(z,data) {
    const mode=fs.stat(z.conf)?.mode, ok=write(z.conf,data);
    if (ok && mode!=null && fs.chmod) fs.chmod(z.conf,mode & 511);
    return ok;
}
// Тест прежних версий менял боевой конфиг и оставлял копию на флеше: вернуть её, если она осталась.
function restore_legacy(z,o) {
    const path=z.state+'/zapret2.backup', data=fs.readfile(path);
    if (data==null) return false;
    const meta=json_file(path+'.json',4096);
    if (!put_conf(z,data)) return false;
    if (meta?.running===false) o.service('stop'); else restart(z,o);
    fs.unlink(path); fs.unlink(path+'.json');
    return true;
}
// Остатки прерванного теста (таблица nft, nfqws2) перехватывают трафик, поэтому их убирает и чтение
// состояния. Под блокировкой задания: иначе тест, начавшийся между проверкой и чисткой, лишился бы таблицы.
export function recover(p) {
    const z=paths(p);
    if (busy(p,z)) return false;
    const lk=fs.lstat(z.run) ? fs.open(z.run+'/lock','a',384) : null;
    if (lk && !lk.lock('xn')) { lk.close(); return false; }
    const o=ops(p,z);
    let did=false;
    try {
        if (!fs.stat(z.run+'/starting')) {
            if (leftovers(z)) { cleanup(z,o); did=true; }
            if (fs.stat(z.state+'/zapret2.backup')) did=restore_legacy(z,o) || did;
        }
    } catch (_) {}
    lk?.close();
    return did;
};

// ---------- Боевой конфиг: только «Применить» и автоподбор ----------
function missing_blobs(z,m,cand) { return filter(cand.blobs ?? [],b=>!m.blobs[b] && !blob_path(z,m,b,cand.files)); }
function put_candidate(p,z,c,m,cand) {
    const secs=map(cand.profiles,pr=>pr.sec);
    for (let s in m.strategies) if ((s.group==cand.group || (s.group=='gvideo' && cand.group!='main')) && index(secs,s.name)<0) c.set('zapret2',s.name,'enabled','0');
    for (let pr in cand.profiles) {
        const keep=cand.source=='config' && !pr.changed && !!length(filter(m.strategies,s=>s.name==pr.sec));
        if (keep) { c.set('zapret2',pr.sec,'enabled','1'); continue; }
        c.delete('zapret2',pr.sec);
        c.set('zapret2',pr.sec,'strategy');
        c.set('zapret2',pr.sec,'enabled','1');
        for (let k in BODY) {
            let v=pr[k]; if (v==null) continue;
            if (k=='hostlist' || k=='hostlist_exclude') { v=filter(listify(v),l=>m.lists[l]); if (!length(v)) continue; }
            c.set('zapret2',pr.sec,k,v);
        }
    }
    for (let b in cand.blobs ?? []) {
        if (!m.blobs[b]) {
            let path=z.fake+'/'+substr(b,5)+'.bin';
            const src=cand.files?.[b];
            if (src && src!=path) { const d=fs.readfile(src); if (d==null || !write(path,d)) return false; fs.chmod(path,420); }
            c.set('zapret2',b,'blob'); c.set('zapret2',b,'path',path);
        }
        c.set('zapret2',b,'enabled','1');
    }
    if (!c.commit('zapret2')) return false;
    // Отдельный обход googlevideo — перед стратегией YouTube: nfqws2 берёт первый подходящий профиль.
    // Без своей стратегии YouTube (вариант «только gVideo» без основы) — перед первой включённой стратегией YouTube.
    const yt=filter(secs,s=>s!='steerui_gvideo')[0] ?? filter(m.strategies,s=>s.group=='youtube' && s.on)[0]?.name;
    if (index(secs,'steerui_gvideo')>=0 && yt) {
        const c2=cursor(p,z), all=c2?.get_all('zapret2') ?? {};
        if (!all[yt] || !all.steerui_gvideo) return false;
        if (all.steerui_gvideo['.index']>all[yt]['.index'] && (!c2.reorder('zapret2','steerui_gvideo',all[yt]['.index']) || !c2.commit('zapret2'))) return false;
    }
    return true;
};
function find_candidate(p,z,m,key,name,group) {
    if (key) {
        const r=json_file(results_path(z,key));
        for (let it in r?.items ?? []) if (it.name===name && it.cand) return it.cand;
        return null;
    }
    for (let c in candidates(m,catalog(z),group)) if (c.name===name) return c;
    return null;
}
// Применить насовсем: кнопка «Применить» и автоподбор. При отказе службы — прежний конфиг.
function apply_candidate(p,z,o,cand) {
    const l=load(p,z); if (!l) return fail('not_installed','Zapret2 не установлен.');
    if (l.m.format!='sections') return fail('format','В этой сборке zapret2 нет секций strategy.');
    const miss=missing_blobs(z,l.m,cand);
    if (length(miss)) return fail('blob','Для стратегии нужен блоб '+miss[0]+', а его нет ни в конфиге, ни в файлах zapret2.');
    const before=fs.readfile(z.conf);
    if (!put_candidate(p,z,l.c,l.m,cand)) { if (before!=null) put_conf(z,before); return fail('uci','Не удалось записать конфиг zapret2.'); }
    if (!restart(z,o)) {
        if (before!=null) { put_conf(z,before); restart(z,o); }
        return fail('start','zapret2 не запустился с этой стратегией, вернули прежнюю настройку.');
    }
    return {ok:true};
}

// ---------- Задание: прогресс и журнал ----------
function job_state(p,z) {
    let st={log:[]};
    return {
        get:()=>st,
        set:(fields,line)=>{
            st={...st,...fields};
            if (line) { push(st.log,line); if (length(st.log)>60) st.log=slice(st.log,-60); }
            write(z.run+'/progress.json',sprintf('%J',st));
        },
    };
}
// Сайты как в _test_prepare_urls: 18 своих и весь набор dpi-checkers «id|host» (host без схемы curl берёт по HTTP).
export function suite_urls(list) {
    const out=[];
    for (let e in type(list)=='array' ? list : []) {
        const id=e?.id, h=type(e?.host)=='string' ? lc(e.host) : '';
        if (type(id)=='string' && match(id,/^[A-Za-z0-9._-]{1,40}$/) && length(h)<=253 && match(h,HOST_RX) && !length(filter(out,x=>x.name==id)))
            push(out,{name:id,url:h});
    }
    return out;
};
function sites(z,o) {
    const out=map(SITES,e=>({name:e[0],url:e[1]})), tmp=z.run+'/suite.json';
    if (o.download(z.suite,tmp,15)) for (let u in suite_urls(json_file(tmp,262144))) if (!length(filter(out,x=>x.name==u.name))) push(out,u);
    fs.unlink(tmp);
    return out;
};
const yt_urls=()=>map(YT,h=>({name:h,url:'https://'+h+'/'}));
const dom_urls=list=>map(list,h=>({name:h,url:'https://'+h+'/'}));
function stopped(z) { return !!fs.stat(z.run+'/stop'); }
export function measure(z,o,urls) {
    const lf=z.run+'/urls.txt', of=z.run+'/check.out', names={};
    for (let u in urls) names[u.name]=true;
    fs.writefile(lf,join('',map(urls,u=>u.name+'|'+u.url+'\n'))); fs.unlink(of);
    o.check(lf,of,z.run+'/stop',length(urls),z.ports);
    const r={ok:0,total:length(urls),fail:[],why:{}}, seen={};
    for (let line in split(fs.readfile(of,1048576) ?? '','\n')) {
        const w=split(trim(line),' ');
        if (!names[w[1]] || seen[w[1]]) continue;
        seen[w[1]]=true;
        if (w[0]=='ok') r.ok++;
        else { push(r.fail,w[1]); r.why[w[1]]=index(['dns','ip'],w[2])>=0 ? w[2] : 'dpi'; }
    }
    for (let u in urls) if (!seen[u.name]) { push(r.fail,u.name); r.why[u.name]='dpi'; }
    fs.unlink(lf); fs.unlink(of);
    return r;
};
const LABEL={v:'Основные (v)',flowseal:'Flowseal',v_flowseal:'v + Flowseal',youtube:'YouTube',gvonly:'Только gVideo',domain:'Ваши сайты',
    custom:'Свои стратегии',custom_dom:'Свои стратегии на ваших сайтах',custom_yt:'Свои стратегии на YouTube',current:'Текущая настройка',main:'Основная стратегия'};
// _test_ipid_add: «маскировка подменных пакетов» — у zapret2 это ip_id=zero в каждой функции обхода.
export function ipid_wrap(script) {
    return join('\n',map(split(script ?? '','\n'),l=>match(l,/^--lua-desync=/) && !match(l,/:ip_id=/) ? l+':ip_id=zero' : l));
};
// _test_hl_inject: в стратегиях со списками сайтов на время теста ваши сайты добавляются к списку.
export function hl_inject(pr,doms) {
    if (!length(listify(pr.hostlist)) && !match(pr.script ?? '',/(^|\n)--hostlist(-domains|-auto)?=/)) return pr;
    return {...pr,script:(pr.script ?? '')+'\n--hostlist-domains='+join(',',doms),changed:true};
};
function gv_profile(g) { return {sec:'steerui_gvideo',...g.profile}; }
function custom_cands(s,group) {
    return map(parse_custom(s.custom).list ?? [],e=>({name:e.name,group,source:'custom',
        profiles:[{sec:group=='youtube' ? 'steerui_custom_yt' : 'steerui_custom',port:'443',protocol:['tcp'],filter_l3:['ipv4'],filter_l7:['tls'],
            ...(group=='youtube' ? {hostlist:['list_hosts_youtube']} : {hostlist_exclude:['list_hosts_user_exclude','list_hosts_youtube']}),script:e.script}],
        blobs:blobs(e.script)}));
};
function fs_cands(p,z,o,say) {
    const out=[];
    for (let it in refresh_fs(p,z,o,say)) {
        const files={}; let miss=null;
        for (let b in it.blobs) { const path=fs_blob(p,z,o,b); if (path) files[b.name]=path; else miss ??= b.name; }
        push(out,{name:it.name,group:'main',source:'flowseal',profiles:[{sec:'steerui_flowseal',...it.profile}],
            blobs:uniq([...blobs(it.profile.script),...map(it.blobs,b=>b.name)]),files,...(miss ? {miss} : {})});
    }
    return out;
}
function tags_of(cand) {
    const t=[];
    if (cand.gvname) push(t,'#'+cand.gvname);
    if (cand.ipid) push(t,'ip_id=zero');
    if (length(t)) push(t,'#'+(cand.base ?? cand.name));
    return join(' · ',uniq(t));
}
// Набор кандидатов режима (_test_build_candidates); для YouTube — с выбранными дополнениями (_test_yt_pick, _test_gv_wrap).
function build(p,z,o,m,mode,x,s,say) {
    const cat=catalog(z), notes=[];
    if (mode=='v') return {list:candidates(m,cat,'main'),notes};
    if (mode=='flowseal' || mode=='v_flowseal' || mode=='domain') {
        const f=fs_cands(p,z,o,say);
        if (!length(f)) push(notes,'Стратегии Flowseal не скачались.');
        return {list:mode=='flowseal' ? f : [...f,...candidates(m,cat,'main')],notes};
    }
    if (mode=='custom' || mode=='custom_dom') {
        let list=custom_cands(s,'main');
        if (mode=='custom_dom') list=map(list,c=>({...c,profiles:map(c.profiles,pr=>hl_inject(pr,s.custom_domains))}));
        return {list,notes};
    }
    const gvs=gvideo(z).items;
    const gvp=id=>filter(gvs,g=>g.id==id && g.profile)[0];
    if (mode=='youtube' || mode=='custom_yt') {
        let list=mode=='youtube' ? candidates(m,cat,'youtube') : custom_cands(s,'youtube');
        const g=x.gv ? gvp(x.gv) : null;
        if (x.gv && !g) return {list:[],notes:['Варианта gVideo'+x.gv+' нет в списке или он не переносится в zapret2.']};
        list=map(list,c=>{
            let prs=c.profiles;
            if (x.ipid) prs=map(prs,pr=>({...pr,script:ipid_wrap(pr.script),changed:true}));
            if (g) prs=[gv_profile(g),...prs];
            return {...c,profiles:prs,ipid:!!x.ipid,...(g ? {gvname:'gVideo'+g.id,blobs:uniq([...c.blobs,...g.blobs])} : {})};
        });
        return {list,notes};
    }
    if (mode=='gvonly') {
        const ok=filter(gvs,g=>g.profile);
        if (!length(ok)) return {list:[],notes:['Нет вариантов gVideo, которые переносятся в zapret2.']};
        if (x.base=='none') return {list:map(ok,g=>({name:'gVideo'+g.id,group:'gvideo',source:'gvideo',profiles:[gv_profile(g)],blobs:g.blobs})),notes};
        const base=filter(candidates(m,cat,'youtube'),c=>c.name==x.base)[0];
        if (!base) return {list:[],notes:['Стратегии '+x.base+' нет среди стратегий YouTube.']};
        let bp=base.profiles;
        if (x.ipid) bp=map(bp,pr=>({...pr,script:ipid_wrap(pr.script),changed:true}));
        const list=[{...base,name:'без gVideo',base:base.name,profiles:bp,ipid:!!x.ipid}];
        for (let g in ok) push(list,{...base,name:'gVideo'+g.id,base:base.name,gvname:'gVideo'+g.id,profiles:[gv_profile(g),...bp],blobs:uniq([...base.blobs,...g.blobs]),ipid:!!x.ipid});
        return {list,notes};
    }
    return {list:[],notes};
}
function urls_of(z,o,mode,x,s) {
    if (mode=='youtube' || mode=='custom_yt') return yt_urls();
    if (mode=='gvonly') return x.base=='none' ? filter(yt_urls(),u=>match(u.name,/\.googlevideo\.com$/)) : yt_urls();
    if (mode=='domain') return dom_urls(s.domains);
    if (mode=='custom_dom') return dom_urls(s.custom_domains);
    return sites(z,o);
}
// Перебор (_do_test_run_core): контрольный замер без обхода, затем каждый кандидат в своём nfqws2.
// Боевой zapret2, его конфиг и служба не трогаются.
function run_core(p,z,o,job,js) {
    const s=settings(z), mode=job.mode, x=job.extra ?? {};
    const yt=mode=='youtube' || mode=='custom_yt';
    const gv=yt && x.gv && x.gv!='all' ? x.gv : null, ipid=(yt && !!x.ipid) || (mode=='gvonly' && x.base!='none' && !!x.ipid);
    const key=yt ? vkey(mode,ipid,gv) : mode;
    const res={key,mode,extra:{ipid,gv,base:mode=='gvonly' ? x.base : null},at:time(),names:[],urls:0,control:null,items:[],current:[],notes:[],done:false,stopped:false};
    const save=()=>{ if (mode!='current') res.items=ranked(res.items); write(results_path(z,key),sprintf('%J',res)); };
    const say=l=>js.set({},l);
    js.set({phase:'urls',key,n:0,total:0,name:''});
    const l=load(p,z), m=l ? l.m : model(null);
    if (l && l.m.format=='legacy') return fail('format','В этой сборке zapret2 нет секций strategy — подбирать нечего.');
    const iso=iso_ctl(p,z,o,m);
    if (mode=='current') {
        say('==> Проверяем текущую настройку, ничего не меняя');
        const prof=map(filter(m.strategies,x=>x.on),x=>({sec:x.name,...x.body}));
        if (length(prof)) say('   в стратегии: '+join(' · ',map(prof,x=>'#'+x.sec)));
        say('==> Собираем список сайтов');
        const sets=[['Заблокированные сайты',sites(z,o)],['YouTube',yt_urls()]];
        res.urls=length(sets[0][1])+length(sets[1][1]); res.current=map(prof,x=>x.sec); save();
        let e=iso.begin();
        if (!e && length(prof)) { const st=iso.start(prof,{}); e=st.error ? (st.error=='blob' ? 'нет блоба '+st.detail : st.error=='slow' ? 'nfqws2 не успел запуститься за 30 с' : 'nfqws2 не запустился: '+st.detail) : iso.queue(); }
        if (e) { iso.end(); return fail('isolate',e=='nft' ? 'Не удалось создать тестовую таблицу nftables.' : 'Не удалось запустить проверку: '+e); }
        for (let i,set in sets) {
            if (stopped(z)) { res.stopped=true; break; }
            js.set({phase:'check',n:i+1,total:2,name:set[0]},'==> '+set[0]+': '+length(set[1]));
            const r=measure(z,o,set[1]);
            push(res.items,{name:set[0],probe:true,names:map(set[1],u=>u.name),...r}); save();
            say('   результат: '+r.ok+' из '+r.total);
        }
        iso.end();
        res.done=true; save();
        say(res.stopped ? '==> Тест остановлен' : '==> Готово');
        return {ok:true,res};
    }
    if (mode=='domain' && !length(s.domains) || mode=='custom_dom' && !length(s.custom_domains)) return fail('no_urls','Не указаны домены.');
    if ((mode=='custom' || mode=='custom_dom' || mode=='custom_yt') && !parse_custom(s.custom).list) return fail('no_candidates','Список своих стратегий пуст — добавьте их.');
    if (mode=='v' || mode=='v_flowseal' || mode=='domain' || mode=='youtube' || mode=='gvonly') refresh_zm(p,z,o,say);
    if (gv || mode=='gvonly') refresh_gv(p,z,o,say);
    if (!yt && mode!='gvonly' && mode!='domain' && mode!='custom_dom') say('==> Собираем список сайтов');
    const urls=urls_of(z,o,mode,x,s);
    if (!length(urls)) return fail('no_urls','Нет сайтов для проверки.');
    res.urls=length(urls); res.names=map(urls,u=>u.name);
    say('==> Собираем стратегии');
    const b=build(p,z,o,m,mode,x,s,say), cands=b.list;
    res.notes=b.notes;
    for (let n in b.notes) say('!! '+n);
    if (!length(cands)) return fail('no_candidates',b.notes[0] ?? 'Не удалось собрать ни одной стратегии.');
    const group=yt ? 'youtube' : mode=='gvonly' ? 'youtube' : 'main';
    res.current=current(m,group);
    say('==> Стратегий: '+length(cands)+', адресов: '+length(urls));
    if (mode=='custom_dom' && length(filter(cands,c=>length(filter(c.profiles,pr=>pr.changed))))) say('==> В стратегиях есть списки сайтов — на время теста ваши сайты добавляются в них');
    if (yt) say(ipid || gv ? '==> Дополнения к каждой стратегии:'+(ipid ? ' маскировка подменных пакетов (ip_id=zero)' : '')+(ipid && gv ? ',' : '')+(gv ? ' отдельный обход googlevideo.com (gVideo'+gv+')' : '')
        : '==> Стратегии проверяются как есть, без дополнений');
    if (mode=='gvonly') say(x.base=='none' ? '==> Без основы: каждый вариант gVideo проверяется один, только на серверах googlevideo.com'
        : '==> Основа: '+x.base+(ipid ? ' с маскировкой подменных пакетов' : '')+'. Сравниваем: без gVideo и варианты gVideo');
    save();
    const e=iso.begin();
    if (e) { iso.end(); return fail('isolate',e=='nft' ? 'Не удалось создать тестовую таблицу nftables.' : e=='queue' ? 'Нет свободной очереди NFQUEUE для теста.' : 'Недоступен каталог теста.'); }
    js.set({phase:'control',total:length(cands)},'==> Контрольный тест: без обхода');
    res.control=measure(z,o,urls); save();
    say('   результат: '+res.control.ok+' из '+res.control.total);
    if (iso.queue()) { iso.end(); return fail('isolate','Не удалось создать тестовую таблицу nftables.'); }
    for (let i,cand in cands) {
        if (stopped(z)) { res.stopped=true; break; }
        js.set({phase:'strategy',n:i+1,name:cand.name},'==> ['+(i+1)+'/'+length(cands)+'] '+cand.name);
        const tg=tags_of(cand); if (tg) say('   в стратегии: '+tg);
        const item={name:cand.name,source:cand.source,cand,total:length(urls),ok:0,fail:[],why:{},...(tg ? {tags:tg} : {})};
        const miss=cand.miss ?? missing_blobs(z,m,cand)[0];
        if (miss) { item.error='blob'; item.detail=miss; }
        else {
            const st=iso.start(cand.profiles,cand.files);
            if (st.error) { item.error=st.error; item.detail=st.detail; }
            else {
                const r=measure(z,o,urls);
                if (!iso.alive()) { item.error='died'; item.detail=substr(trim(o.nfq_log()),-200); }
                else { item.ok=r.ok; item.fail=r.fail; item.why=r.why; }
            }
        }
        say(item.error ? '   пропущена: '+({blob:'нет блоба '+item.detail,start:'nfqws2 не принял стратегию'+(item.detail ? ' ('+item.detail+')' : ''),died:'nfqws2 завершился во время проверки',slow:'nfqws2 не успел запуститься за 30 с — роутер слишком медленный для этой стратегии'})[item.error]
            : '   результат: '+item.ok+' из '+item.total);
        push(res.items,item); save();
    }
    iso.end();
    js.set({phase:'restore',name:''},res.stopped ? '==> Тест остановлен' : '==> Тест завершён');
    res.done=true; save();
    const bst=best_of(res.items);
    if (bst) say('==> Лучшая: '+bst.name+' → '+bst.ok+'/'+bst.total);
    say('==> Готово: тестовый обход убран, zapret2 не трогали');
    return {ok:true,res,urls,m};
}
// Режим «Все» (_test_run_gvall): без gVideo, затем каждый вариант — отдельный тест и отдельный результат.
function run_test(p,z,o,job,js) {
    const x=job.extra ?? {};
    if ((job.mode=='youtube' || job.mode=='custom_yt') && x.gv=='all') {
        const gl=refresh_gv(p,z,o,l=>js.set({},l)), ids=map(filter(gl.items,g=>g.profile),g=>g.id);
        if (!length(ids)) return fail('no_candidates','Нет вариантов gVideo, которые переносятся в zapret2.');
        const list=['',...ids];
        js.set({},'==> Режим «Все»: '+length(list)+' тестов по очереди — без gVideo, затем gVideo'+ids[0]+'–gVideo'+ids[length(ids)-1]+(x.ipid ? ', везде с маскировкой подменных пакетов' : ''));
        let r=null;
        for (let i,g in list) {
            js.set({outer:'Тест '+(i+1)+' из '+length(list)},'==> Тест '+(i+1)+' из '+length(list)+': '+(g ? 'gVideo'+g : 'без gVideo'));
            r=run_core(p,z,o,{mode:job.mode,extra:{ipid:!!x.ipid,gv:g || null}},js);
            if (!r.ok || r.res.stopped) break;
        }
        if (r?.ok && !r.res.stopped) js.set({},'==> Все '+length(list)+' тестов готовы — каждый результат отдельной кнопкой в «Результатах»');
        return r;
    }
    return run_core(p,z,o,job,js);
}
function log_entry(p,z,e) {
    update_settings(p,z,s=>{
        e.at=time(); push(s.log,e); if (length(s.log)>10) s.log=slice(s.log,-10);
        s['last_'+e.kind]=e;
    });
}
const SAY={nochange:'Включено «Не менять стратегию» — ничего не меняем',none:'Лучшую стратегию определить не удалось — оставляем текущую',
    ctrl:'Сайты открываются и без zapret2 — стратегию не меняем',
    kept:'Текущая настройка не хуже — оставляем её',close:'Разница в пределах погрешности — оставляем текущую',
    applied:'Новая стратегия применена',rollback:'После применения открылось меньше — вернули прежнюю',error:'Подбор не удался'};
// Автоподбор (_za_main, _za_youtube): изолированный тест, изолированный замер текущей настройки, решение.
// Боевой zapret2 меняется только при решении «применить», и только тогда проверка идёт через него.
function run_auto(p,z,o,js) {
    const s=settings(z), runs=s.mode=='youtube' ? [['youtube','youtube']] : [['main',s.mode],...(s.youtube ? [['youtube','youtube']] : [])];
    js.set({auto:true},'==> Автоподбор: '+join(', затем ',map(runs,r=>LABEL[r[1]])));
    for (let run in runs) {
        const g=run[0];
        const e={kind:g,mode:run[1],best:null,best_ok:0,total:0,cur:'',cur_ok:0,ctrl_ok:0,result:'none'};
        if (settings(z).nochange) { e.result='nochange'; js.set({},'==> '+SAY.nochange); log_entry(p,z,e); continue; }
        const t=run_test(p,z,o,{mode:run[1]},js);
        if (!t.ok) { e.result='error'; e.message=t.message; js.set({},'!! '+t.message); log_entry(p,z,e); continue; }
        const res=t.res, best=best_of(res.items);
        e.cur=join(' + ',res.current); e.total=res.urls; e.ctrl_ok=res.control?.ok ?? 0;
        if (best) { e.best=best.name; e.best_ok=best.ok; }
        let cur=null;
        if (best && !res.stopped && !ctrl_high(res.control)) {
            js.set({phase:'current',name:e.cur},'==> Проверяем текущую настройку ('+(e.cur || 'нет')+') на тех же сайтах');
            const prof=map(filter(t.m.strategies,x=>x.on),x=>({sec:x.name,...x.body})), iso=iso_ctl(p,z,o,t.m);
            let ok=-1;
            if (!iso.begin()) {
                if (!length(prof)) ok=measure(z,o,t.urls).ok;
                else if (!iso.start(prof,{}).error && !iso.queue()) ok=measure(z,o,t.urls).ok;
            }
            iso.end();
            if (ok<0) { e.result='error'; e.message='Не удалось проверить текущую настройку.'; js.set({},'!! '+e.message); log_entry(p,z,e); continue; }
            cur={name:length(res.current)==1 ? res.current[0] : null,ok}; e.cur_ok=ok;
            js.set({},'   текущая: '+ok+'/'+t.res.urls+', лучшая из теста: '+best.name+' — '+best.ok+'/'+best.total);
        }
        let d=decide({best,ctrl:res.control,cur,stopped:res.stopped,nochange:settings(z).nochange});
        if (d=='apply') {
            const before=fs.readfile(z.conf);
            js.set({phase:'apply',name:best.name},'==> Применяем '+best.name);
            const a=apply_candidate(p,z,o,best.cand);
            if (!a.ok) { d='error'; e.message=a.message; }
            else {
                js.set({phase:'verify'},'==> Проверяем после применения — уже через службу zapret2');
                const v1=measure(z,o,t.urls).ok, v2=v1<cur.ok ? measure(z,o,t.urls).ok : null;
                if (verified(cur.ok,v1,v2)) d='applied';
                else { d='rollback'; if (before!=null) { put_conf(z,before); restart(z,o); } }
            }
        }
        e.result=d;
        js.set({},'==> '+SAY[d]+(d=='close' ? ' (нужно не меньше '+need(best.total)+')' : ''));
        log_entry(p,z,e);
    }
    return true;
}

// ---------- Установка (_z2_core_install) ----------
function release(p) { return release_field(p,'DISTRIB_RELEASE'); }
function unzip_bin(z) { for (let b in z.unzip) if (fs.access(b,'x')) return b; return null; }
// Последний выпуск: API GitHub, иначе страницы выпусков (как _z2_gh_tag/_z2_gh_files ZM). {ok,tag,names} или отказ.
function find_release(z,o,dir,step,secs) {
    step('release','Ищем последний выпуск zapret2 на GitHub ('+REPO+')…');
    const tag_ok=t=>type(t)=='string' && !!match(t,/^v[0-9][0-9A-Za-z.+-]{0,40}$/);
    let tag=null, names=[], api=false;
    if (o.download(z.api,dir+'/release.json',secs)) {
        const info=json_file(dir+'/release.json',4194304);
        api=true; tag=info?.tag_name; names=map(info?.assets ?? [],x=>x?.name);
    }
    if (!tag_ok(tag)) {
        // Как _z2_gh_tag/_z2_gh_files в ZM: тег — из страницы последнего выпуска, файлы — из её списка сборок.
        step('release','API GitHub '+(api ? 'ответил непонятно' : 'не ответил')+' — читаем страницу выпусков…');
        tag=null; names=[];
        if (o.download(z.pages+'latest',dir+'/latest.html',secs,true))
            tag=match(fs.readfile(dir+'/latest.html',4194304) ?? '',/\/releases\/tag\/(v[0-9][0-9A-Za-z.+-]{0,40})["\/?#]/)?.[1];
        if (tag_ok(tag) && o.download(z.pages+'expanded_assets/'+tag,dir+'/assets.html',secs,true))
            for (let m in match(fs.readfile(dir+'/assets.html',4194304) ?? '',/releases\/download\/[^"\/]+\/([^"\/]+\.zip)"/g) ?? [])
                if (index(names,m[1])<0) push(names,m[1]);
        if (!tag_ok(tag)) return fail('download','GitHub не ответил ни через API, ни страницей выпусков. Проверьте интернет на роутере.');
    }
    return {ok:true,tag,names};
}
function pkg_version(p) {
    if (fs.stat(p.apk)) {
        const r=p.command([p.apk,'--no-network','--repositories-file','/dev/null','list','-I','zapret2'],10);
        return match(r.text ?? '',/(^|\n)zapret2-([0-9][0-9A-Za-z.+_-]*)[ \t]/)?.[2];
    }
    const r=p.command([p.opkg,'status','zapret2'],10);
    return match(r.text ?? '',/(^|\n)Version: *([0-9][0-9A-Za-z.+_-]*)/)?.[2];
};
function run_install(p,z,o,js,upd) {
    const step=(phase,message)=>js.set({phase},message);
    const dir=z.run+'/install';
    js.set({kind:'install',update:!!upd});
    if (fs.stat(z.zapret1)) return fail('zapret1','Установлен zapret (первая версия). Он несовместим с zapret2 — сначала удалите его.');
    if (!upd && fs.stat(z.init)) return fail('installed','zapret2 уже установлен.');
    if (upd && !fs.stat(z.init)) return fail('not_installed','Zapret2 не установлен.');
    const a=arch(p), rel=release(p), apk=!!fs.stat(p.apk), mgr=apk ? p.apk : p.opkg;
    if (!a) return fail('arch','Не удалось определить архитектуру роутера.');
    if (!fs.access(mgr,'x')) return fail('manager','Не найден пакетный менеджер OpenWrt.');
    if (rel && !match(rel,/^(24|25)\./) && !match(rel,/SNAPSHOT/i)) return fail('openwrt','Сборки zapret2 есть для OpenWrt 24 и 25, а здесь '+rel+'.');
    if (!private_dir(p,dir)) return fail('io','Недоступен каталог задания.');
    for (let f in fs.lsdir(dir) ?? []) fs.unlink(dir+'/'+f);
    const found=find_release(z,o,dir,step,30); if (!found.ok) return found;
    const tag=found.tag, names=found.names;
    if (upd) {
        const cur=pkg_version(p);
        if (cur && version_cmp(tag,cur)<=0) return {ok:true,message:'Уже стоит последняя версия zapret2 ('+cur+').'};
    }
    const pick=pick_asset(names,tag,a,rel,apk);
    if (!pick) return fail('unavailable','В выпуске '+tag+' нет сборки для '+a+(rel ? ' под OpenWrt '+rel : '')+'.');
    step('download','Скачиваем '+pick.file+'…');
    let got=false;
    for (let i=0;i<3 && !got;i++) {
        if (i) step('download','Архив не докачался — попытка '+(i+1)+' из 3…');
        got=o.download(z.dl+tag+'/'+pick.file,dir+'/pkg.zip',120);
    }
    if (!got) return fail('download','Архив zapret2 не скачался.');
    let uz=unzip_bin(z);
    if (!uz) {
        // unzip ставится сам. Первая попытка — по готовому индексу (opkg без него не может), при неудаче
        // индекс обновляется и попытка повторяется; вывод менеджера уходит в журнал и в текст ошибки.
        const add=[mgr,...(apk ? ['add'] : ['install']),'unzip'];
        step('unzip','Ставим unzip…');
        if (!apk) p.command([mgr,'update'],120,true);
        let r=p.packageInstall(add); uz=unzip_bin(z);
        if (!uz) {
            const t=pm_tail(r?.text); if (t) js.set({},t);
            step('unzip','Обновляем список пакетов и ставим unzip ещё раз…');
            const u=p.packageInstall([mgr,'update']);
            if (u?.code!==0 && pm_tail(u?.text)) js.set({},pm_tail(u.text));
            r=p.packageInstall(add); uz=unzip_bin(z);
        }
        if (!uz) { const t=pm_tail(r?.text); return fail('unzip','Не удалось поставить unzip для распаковки архива.'+(t ? '\n'+t : '')); }
    }
    step('unzip','Распаковываем…');
    if (!private_dir(p,dir+'/x') || p.command([uz,'-o','-q',dir+'/pkg.zip','-d',dir+'/x'],60,true).code!==0) return fail('unzip','Архив zapret2 не распаковался.');
    let file=null;
    for (let f in fs.lsdir(dir+'/x') ?? [])
        if (match(f,apk ? /^zapret2-[0-9].*\.apk$/ : /^zapret2_[0-9].*\.ipk$/)) file=dir+'/x/'+f;
    if (!file) return fail('package','В архиве нет пакета zapret2.');
    const failed=install_package(p,mgr,apk,file,'zapret2',step);
    if (failed) return failed;
    if (!fs.stat(z.init)) return fail('verify','Пакет поставился, но службы /etc/init.d/zapret2 нет.');
    if (upd) { step('start','Перезапускаем zapret2…'); if (svc_running(o)) o.service('restart'); }
    else { step('start','Включаем и запускаем zapret2…'); o.service('enable'); o.service('start'); }
    for (let f in fs.lsdir(dir+'/x') ?? []) fs.unlink(dir+'/x/'+f);
    fs.unlink(z.run+'/latest.json');
    return {ok:true,message:'zapret2 '+tag+(upd ? ' — обновлён' : ' установлен')+(pick.arch!=a ? ' (сборка '+pick.arch+')' : '')+'.'};
}

// ---------- Точка входа фонового процесса ----------
function busy_starting(z) { const st=fs.stat(z.run+'/starting'); return !!st && time()-st.mtime<30; }
let lease=null;
export function worker(p,argv) {
    const z=paths(p), o=ops(p,z), cmd=argv[0];
    if (index(['test','auto','tick','install','update'],cmd)<0 || !private_dir(p,z.run)) return false;
    lease=fs.open(z.run+'/lock','a',384);
    if (!lease?.lock('xn')) { fs.unlink(z.run+'/starting'); return false; }
    fs.unlink(z.run+'/starting');
    const inst=cmd=='install' || cmd=='update';
    if (!inst) {
        if (leftovers(z)) cleanup(z,o);
        if (fs.stat(z.state+'/zapret2.backup')) restore_legacy(z,o);
    }
    if (cmd=='tick') {
        // Как test_auto_tick: подбирать только при работающем zapret2 и правильных часах.
        if (!fs.stat(z.init) || !svc_running(o) || localtime().year<2024) { lease.close(); return true; }
    }
    fs.unlink(z.run+'/stop');
    const js=job_state(p,z);
    js.set({running:true,kind:inst ? 'install' : cmd=='test' ? 'test' : 'auto',started:time(),state:'running'});
    let r;
    try {
        if (inst) r=run_install(p,z,o,js,cmd=='update');
        else if (cmd=='test') {
            const job=json_file(z.run+'/job.json',4096);
            r=type(job?.mode)=='string' && index(MODES,job.mode)>=0 ? run_test(p,z,o,job,js) : fail('invalid_args','Нет задания.');
        } else r={ok:run_auto(p,z,o,js)};
    } catch (e) {
        r=fail('internal','Задание прервалось: '+substr(''+e,0,200));
    }
    if (!inst && leftovers(z)) cleanup(z,o);
    js.set({running:false,state:r?.ok ? 'done' : 'failed',finished:time(),...(r?.ok ? {message:r.message ?? ''} : {code:r?.code,message:r?.message})},
        r?.ok ? (inst ? '==> '+r.message : null) : '!! '+(r?.message ?? 'Ошибка'));
    fs.unlink(z.run+'/stop');
    lease.close();
    return !!r?.ok;
};

// ---------- RPC ----------
function summary(z,key) {
    const r=json_file(results_path(z,key)); if (type(r)!='object') return null;
    const b=best_of(r.items ?? []);
    return {at:r.at,done:!!r.done,stopped:!!r.stopped,count:length(r.items ?? []),control:r.control ? {ok:r.control.ok,total:r.control.total} : null,
        best:b ? {name:b.name,ok:b.ok,total:b.total} : null};
}
function result_keys(z) {
    const out=[];
    for (let f in fs.lsdir(z.run) ?? []) { const m=match(f,/^results-(.+)\.json$/); if (m && key_ok(m[1])) push(out,m[1]); }
    return sort(out);
}
function tester(z) { return {nfqws:fs.access(z.nfqws,'x') ? true : false,nft:fs.access(z.nft,'x') ? true : false}; }
// ---------- Игры: Gv1…Gv4 Zapret Manager ----------
// В ZM игровой режим — strategy_Gv1 / strategy_Gv N (подмена UDP на игровых портах, отсечка d2 или nN) и
// strategy_TCP_common (multisplit с seqovl на игровых TCP-портах); Xtreme — порты 80,88,444-65535.
// Здесь те же профили, переложенные на nfqws2, в двух своих секциях strategy в конце конфига: основная
// стратегия и YouTube (порт 443, TLS) идут раньше. zapret2 ставит в очередь только порты из
// main.nfqws_ports_tcp/udp — игровые порты добавляются туда, а при выключении возвращаются прежние значения.
// Перебором это не проверяется: по HTTPS игровой трафик не измерить, как и в ZM.
const G_UDP='88,1024-2407,2409-4499,4502-19293,19345-49999,50101-65535';
const G_TCP='2099,2802,2302,2502,3478-3480,3724,6000-8000,8085,8090,8100,8903,8904,25565,27015-27030,27036-27037,35500-35600,50001,60442';
const G_X='80,88,444-65535', G_XQ='80,88,443-65535';
export const G_FAKES=['stun.bin','stun2.bin','quic_initial_4pda_to.bin','quic_initial_tencent_com.bin','tls_clienthello_sochi_park.bin',
    'quic_initial_www_google_com.bin','quic_initial_steamcommunity_com.bin','quic_initial_5ka_ru.bin','quic_initial_rutube_ru.bin'];
const G_SEC={udp:'steerui_game_udp',tcp:'steerui_game_tcp'};
function fake_blob(f) { return 'blob_'+replace(replace(f,/\.bin$/,''),/[^A-Za-z0-9_]/g,'_'); }
export function game_profiles(v,fake,xt) {
    const b=fake_blob(fake), any='--payload=known,unknown';
    const udp=v=='1' ? '--out-range=<d2\n'+any+'\n--lua-desync=fake:blob='+b+':payload=known,unknown'
        : '--out-range=<n'+v+'\n'+any+'\n--lua-desync=fake:blob='+b+':repeats=10:payload=known,unknown';
    return {blob:b,
        udp:{port:xt ? G_X : G_UDP,protocol:'udp',script:udp},
        tcp:{port:xt ? G_X : G_TCP,protocol:'tcp',script:'--out-range=<n5\n'+any+'\n--lua-desync=multisplit:pos=1:seqovl=582:seqovl_pattern=blob_stun:payload=known,unknown'}};
};
export function game_of(m) {
    const u=filter(m.strategies,s=>s.name==G_SEC.udp && s.on)[0];
    if (!u) return null;
    const sc=join('\n',listify(u.body.script)), n=match(sc,/out-range=<n([2-4])/);
    const v=match(sc,/out-range=<d2/) ? '1' : n ? n[1] : null, b=match(sc,/blob=(blob_[A-Za-z0-9_]+)/)?.[1];
    return {variant:v,xtreme:u.body.port==G_X,fake:filter(G_FAKES,f=>fake_blob(f)==b)[0] ?? null};
};
function ports_add(cur,add) {
    const l=filter(split(cur ?? '',','),x=>x!='');
    for (let x in split(add,',')) if (index(l,x)<0) push(l,x);
    return join(',',l);
}
function have_fake(z,f) { return fs.stat(z.fake+'/'+f)?.size>0; }
// Недостающий fake-файл ZM скачивает при выборе: Flowseal (bin/), затем zapret; так же и здесь, в каталог zapret2.
const Z1_FAKE_RAW='https://raw.githubusercontent.com/bol-van/zapret/refs/heads/master/files/fake/';
function fetch_fake(z,o,f) {
    if (have_fake(z,f)) return true;
    const tmp=z.fake+'/.'+f+'.steerui';
    for (let u in [z.fs_raw+'bin/',Z1_FAKE_RAW]) {
        fs.unlink(tmp);
        const st=o.download(u+f,tmp,20) ? fs.stat(tmp) : null;
        if (st?.type=='file' && st.size>0 && st.size<=65536 && fs.rename(tmp,z.fake+'/'+f)) { fs.chmod(z.fake+'/'+f,420); return true; }
    }
    fs.unlink(tmp);
    return false;
}
function foreign_games(m) { return map(filter(m.strategies,s=>s.on && match(s.name,/game/i) && s.name!=G_SEC.udp && s.name!=G_SEC.tcp),s=>s.name); }
function game_put(p,z,o,v,fake,xt) {
    const l=load(p,z); if (!l) return fail('uci','Не удалось прочитать конфиг zapret2.');
    const c=l.c, m=l.m, sp=z.state+'/zapret2-game.json', main=m.main['.name'] ?? 'main', cur=game_of(m);
    let st=json_file(sp,65536);
    if (type(st)!='object' || !cur) st=null;
    const before=fs.readfile(z.conf);
    if (v=='off') {
        if (!cur) return {ok:true,game:null};
        for (let k in G_SEC) c.delete('zapret2',G_SEC[k]);
        for (let k in [['tcp','nfqws_ports_tcp'],['udp','nfqws_ports_udp']]) {
            if (!st) continue;
            if (st[k[0]]==null) c.delete('zapret2',main,k[1]); else c.set('zapret2',main,k[1],st[k[0]]);
        }
        for (let n in st?.foreign ?? []) if (c.get('zapret2',n)=='strategy') c.set('zapret2',n,'enabled','1');
    } else {
        const fp=z.fake+'/'+fake;
        if (!fetch_fake(z,o,fake)) return fail('download','Не удалось скачать '+fake+' ни из Flowseal, ни из zapret. Проверьте доступ роутера к GitHub или выберите другой файл.');
        st ??= {tcp:m.main.nfqws_ports_tcp ?? null,udp:m.main.nfqws_ports_udp ?? null,foreign:[]};
        // Как в ZM: другие игровые профили убираются, а при выключении включаются обратно.
        for (let n in foreign_games(m)) { c.set('zapret2',n,'enabled','0'); if (index(st.foreign,n)<0) push(st.foreign,n); }
        const g=game_profiles(v,fake,xt);
        for (let k in ['udp','tcp']) {
            const sec=G_SEC[k];
            c.delete('zapret2',sec);
            c.set('zapret2',sec,'strategy');
            c.set('zapret2',sec,'enabled','1');
            for (let o2 in ['port','protocol','script']) c.set('zapret2',sec,o2,g[k][o2]);
        }
        for (let b in uniq([g.blob,'blob_stun'])) {
            if (!m.blobs[b]) {
                const path=b==g.blob ? fp : blob_path(z,m,b);
                if (!path) return fail('blob','Для игрового режима нужен блоб '+b+', а его нет в zapret2.');
                c.set('zapret2',b,'blob'); c.set('zapret2',b,'path',path);
            }
            c.set('zapret2',b,'enabled','1');
        }
        c.set('zapret2',main,'nfqws_ports_tcp',xt ? G_XQ : ports_add(st.tcp ?? '80,443',G_TCP));
        c.set('zapret2',main,'nfqws_ports_udp',xt ? G_XQ : ports_add(st.udp ?? '443',G_UDP));
    }
    if (!c.commit('zapret2')) { if (before!=null) put_conf(z,before); return fail('uci','Не удалось записать конфиг zapret2.'); }
    if (!restart(z,o)) {
        if (before!=null) { put_conf(z,before); restart(z,o); }
        return fail('start','zapret2 не запустился с игровым режимом, вернули прежнюю настройку.');
    }
    if (v=='off') fs.unlink(sp);
    else if (!private_dir(p,z.state) || !write(sp,sprintf('%J',st))) return fail('io','Игровой режим включён, но не удалось сохранить прежние порты для выключения.');
    return {ok:true,game:v=='off' ? null : {variant:v,fake,xtreme:xt}};
}
// Голос Discord (UDP), как discord_udp у ZM: STUN и протокол Discord на портах голосовых серверов.
// Игровой режим эти диапазоны специально обходит, поэтому голос — отдельный профиль.
const D_SEC='steerui_discord_udp', D_PORTS='19294-19344,50000-50100', D_FAKE='quic_initial_steamcommunity_com.bin';
export function discord_on(m) { return length(filter(m.strategies,s=>s.name==D_SEC && s.on))>0; };
function discord_put(p,z,o,on) {
    const l=load(p,z); if (!l) return fail('uci','Не удалось прочитать конфиг zapret2.');
    const c=l.c, m=l.m, main=m.main['.name'] ?? 'main', sp=z.state+'/zapret2-discord.json', before=fs.readfile(z.conf);
    let st=json_file(sp,4096); if (type(st)!='object') st={};
    if (!on) {
        if (!length(filter(m.strategies,s=>s.name==D_SEC))) { fs.unlink(sp); return {ok:true,discord:false}; }
        c.delete('zapret2',D_SEC);
        // Убираем только те диапазоны, которые добавили сами.
        const added=type(st.added)=='array' ? st.added : [];
        const left=filter(split(m.main.nfqws_ports_udp ?? '',','),x=>x!='' && index(added,x)<0);
        if (length(added)) { if (length(left)) c.set('zapret2',main,'nfqws_ports_udp',join(',',left)); else c.delete('zapret2',main,'nfqws_ports_udp'); }
    } else {
        if (!fetch_fake(z,o,D_FAKE)) return fail('download','Не удалось скачать '+D_FAKE+' ни из Flowseal, ни из zapret. Проверьте доступ роутера к GitHub.');
        const b=fake_blob(D_FAKE);
        if (!m.blobs[b]) { c.set('zapret2',b,'blob'); c.set('zapret2',b,'path',z.fake+'/'+D_FAKE); }
        c.set('zapret2',b,'enabled','1');
        c.delete('zapret2',D_SEC);
        c.set('zapret2',D_SEC,'strategy');
        c.set('zapret2',D_SEC,'enabled','1');
        c.set('zapret2',D_SEC,'port',D_PORTS);
        c.set('zapret2',D_SEC,'filter_l3',['ipv4']);
        c.set('zapret2',D_SEC,'protocol',['udp']);
        c.set('zapret2',D_SEC,'filter_l7',['stun','discord']);
        c.set('zapret2',D_SEC,'script','--lua-desync=fake:blob='+b+':repeats=6');
        const cur=filter(split(m.main.nfqws_ports_udp ?? '443',','),x=>x!='');
        const added=filter(split(D_PORTS,','),x=>index(cur,x)<0);
        c.set('zapret2',main,'nfqws_ports_udp',join(',',[...cur,...added]));
        st={added:uniq([...(type(st.added)=='array' ? st.added : []),...added])};
    }
    if (!c.commit('zapret2')) { if (before!=null) put_conf(z,before); return fail('uci','Не удалось записать конфиг zapret2.'); }
    if (!restart(z,o)) {
        if (before!=null) { put_conf(z,before); restart(z,o); }
        return fail('start','zapret2 не запустился с профилем голоса Discord, вернули прежнюю настройку.');
    }
    if (!on) fs.unlink(sp);
    else if (!private_dir(p,z.state) || !write(sp,sprintf('%J',st))) return fail('io','Голос Discord включён, но не удалось сохранить прежние порты для выключения.');
    return {ok:true,discord:on};
}
export function z2_status(p) {
    const z=paths(p), o=ops(p,z);
    recover(p);
    const running=busy(p,z), s=settings(z), installed=fs.stat(z.init)?.type=='file' && fs.stat(z.conf)?.type=='file';
    const gv=gvideo(z);
    const out={ok:true,installed,zapret1:!!fs.stat(z.zapret1),busy:running,format:'none',groups:{main:[],youtube:[]},gvideo_on:null,catalog:0,
        tester:tester(z),gvideo:map(gv.items,g=>g.profile ? {id:g.id} : {id:g.id,why:g.why}),
        progress:json_file(z.run+'/progress.json',65536),results:{},
        auto:{time:s.time,mode:s.mode,youtube:!!s.youtube,nochange:!!s.nochange,log:s.log,last_main:s.last_main ?? null,last_youtube:s.last_youtube ?? null},
        domains:s.domains,custom_domains:s.custom_domains,custom:s.custom};
    if (out.progress && out.progress.running && !running) out.progress.running=false;
    for (let k in result_keys(z)) { const r=summary(z,k); if (r) out.results[k]=r; }
    if (installed) {
        out.version=pkg_version(p) ?? null;
        out.service=svc_running(o);
        const l=load(p,z);
        if (l) {
            out.format=l.m.format;
            const cat=catalog(z);
            for (let g in GROUPS) out.groups[g]=map(candidates(l.m,cat,g),c=>({name:c.name,source:c.source,
                on:c.source=='config' && !!length(filter(l.m.strategies,x=>x.name==c.name && x.on)),
                ...(length(missing_blobs(z,l.m,c)) ? {missing:missing_blobs(z,l.m,c)[0]} : {})}));
            out.gvideo_on=length(filter(l.m.strategies,x=>x.name=='steerui_gvideo' && x.on)) ? true : false;
            out.discord=discord_on(l.m);
            out.game={...(game_of(l.m) ?? {variant:null}),fakes:G_FAKES,missing:filter(G_FAKES,f=>!have_fake(z,f)),foreign:foreign_games(l.m)};
            out.catalog=length(cat);
        }
    }
    return out;
};
export function z2_results(p,a) {
    if (!key_ok(a?.key)) return bad();
    const z=paths(p), r=json_file(results_path(z,a.key));
    return type(r)=='object' ? {ok:true,results:r} : {ok:true,results:null};
};
function spawn(p,z,o,args) {
    if (!private_dir(p,z.run)) return fail('io','Недоступен каталог задания.');
    if (busy(p,z)) return fail('busy','Тест или установка zapret2 уже идёт.');
    if (!fs.writefile(z.run+'/starting','1')) return fail('io','Не удалось начать задание.');
    if (!o.spawn(args)) { fs.unlink(z.run+'/starting'); return fail('spawn','Не удалось запустить фоновый процесс.'); }
    return {ok:true};
};
function need_sections(p,z) {
    if (!fs.stat(z.init) || !fs.stat(z.conf)) return fail('not_installed','Zapret2 не установлен.');
    const l=load(p,z);
    if (!l) return fail('uci','Не удалось прочитать конфиг zapret2.');
    if (l.m.format!='sections') return fail('format','В этой сборке zapret2 нет секций strategy — подбирать нечего.');
    return null;
}
// Тесту нужны только nfqws2 и lua из пакета zapret2 и nftables: служба zapret2 может быть выключена.
function need_tester(p,z) {
    const t=tester(z);
    if (!t.nfqws || fs.stat(z.base+'/lua/zapret-antidpi.lua')?.type!='file') return fail('not_installed','Zapret2 не установлен: для теста нужен nfqws2 из пакета zapret2.');
    if (!t.nft) return fail('nft','Для изолированного теста нужен nftables (OpenWrt 22.03 и новее).');
    if (fs.stat(z.conf)?.type=='file') {
        const l=load(p,z);
        if (!l) return fail('uci','Не удалось прочитать конфиг zapret2.');
        if (l.m.format=='legacy') return fail('format','В этой сборке zapret2 нет секций strategy — подбирать нечего.');
    }
    return null;
}
export function parse_extra(mode,e) {
    if (mode=='youtube' || mode=='custom_yt') {
        if (e==null || e=='') return {ipid:false,gv:null};
        if (type(e)!='string' || !match(e,/^[a-z0-9,]{1,32}$/)) return null;
        let ipid=false, gv=null;
        for (let w in split(e,',')) {
            if (w=='ipid') ipid=true;
            else if (w=='gvall' || match(w,/^gv[0-9]{1,2}$/)) { if (gv!=null) return null; gv=substr(w,2); }
            else if (w!='') return null;
        }
        return {ipid,gv};
    }
    if (mode=='gvonly') {
        if (type(e)!='string') return null;
        let base=null, ipid=false;
        for (let w in split(e,',')) {
            if (w=='ipid') ipid=true;
            else if (w=='none' || match(w,/^[A-Za-z0-9_]{1,40}$/)) { if (base!=null) return null; base=w; }
            else return null;
        }
        return base ? {base,ipid:base!='none' && ipid} : null;
    }
    return {};
};
export function z2_test(p,a) {
    const z=paths(p), o=ops(p,z), mode=a?.mode;
    if (index(MODES,mode)<0) return bad('Неизвестный режим теста.');
    const extra=parse_extra(mode,a?.extra);
    if (!extra) return bad('Неизвестные дополнения теста.');
    const n=need_tester(p,z); if (n) return n;
    let doms=null, custom=null;
    if (mode=='domain' || mode=='custom_dom') { const d=parse_domains(a.domains); if (d.error) return bad(d.error); doms=d.list; }
    if (index(['custom','custom_dom','custom_yt'],mode)>=0) {
        const text=type(a.custom)=='string' && a.custom!='' ? a.custom : settings(z).custom;
        const c=parse_custom(text); if (c.error) return bad(c.error); custom=text;
    }
    if (busy(p,z)) return fail('busy','Тест или установка zapret2 уже идёт.');
    if ((doms || custom!=null) && !update_settings(p,z,s=>{
        if (doms) { if (mode=='domain') s.domains=doms; else s.custom_domains=doms; }
        if (custom!=null) s.custom=custom;
    })) return fail('io','Не удалось сохранить список.');
    if (!private_dir(p,z.run) || !write(z.run+'/job.json',sprintf('%J',{mode,extra}))) return fail('io','Не удалось начать задание.');
    return spawn(p,z,o,['test']);
};
export function z2_stop(p) {
    const z=paths(p);
    if (!busy(p,z)) return fail('idle','Тест не запущен.');
    return fs.writefile(z.run+'/stop','1') ? {ok:true} : fail('io','Не удалось остановить тест.');
};
export function z2_apply(p,a) {
    const z=paths(p), o=ops(p,z);
    if (type(a?.name)!='string' || !length(a.name) || length(a.name)>80) return bad();
    if (a.key && !key_ok(a.key)) return bad();
    if (!a.key && index(GROUPS,a.group)<0) return bad();
    if (a.key=='current') return bad('Это замер текущей настройки — применять нечего.');
    const n=need_sections(p,z); if (n) return n;
    if (!private_dir(p,z.run)) return fail('io','Недоступен каталог задания.');
    const lk=fs.open(z.run+'/lock','a',384);
    if (!lk?.lock('xn') || busy_starting(z)) { lk?.close(); return fail('busy','Сначала дождитесь конца теста.'); }
    let r;
    try {
        const l=load(p,z), cand=l ? find_candidate(p,z,l.m,a.key,a.name,a.group) : null;
        r=!cand ? fail('not_found','Такой стратегии нет в результатах — запустите тест заново.') : apply_candidate(p,z,o,cand);
    } catch (_) { r=fail('internal','Не удалось применить стратегию.'); }
    lk.close(); return r;
};
export function z2_game(p,a) {
    const z=paths(p), o=ops(p,z);
    if (type(a?.variant)!='string' || !match(a.variant,/^([1-4]|off)$/)) return bad();
    const fake=a.fake || 'stun.bin';
    if (type(fake)!='string' || index(G_FAKES,fake)<0) return bad('Неизвестный fake-файл.');
    const n=need_sections(p,z); if (n) return n;
    if (!private_dir(p,z.run)) return fail('io','Недоступен каталог задания.');
    const lk=fs.open(z.run+'/lock','a',384);
    if (!lk?.lock('xn') || busy_starting(z)) { lk?.close(); return fail('busy','Сначала дождитесь конца теста.'); }
    let r;
    try { r=game_put(p,z,o,a.variant,fake,a.xtreme===true); } catch (_) { r=fail('internal','Не удалось изменить игровой режим.'); }
    lk.close(); return r;
};
export function z2_discord(p,a) {
    const z=paths(p), o=ops(p,z);
    if (type(a?.on)!='bool') return bad();
    const n=need_sections(p,z); if (n) return n;
    if (!private_dir(p,z.run)) return fail('io','Недоступен каталог задания.');
    const lk=fs.open(z.run+'/lock','a',384);
    if (!lk?.lock('xn') || busy_starting(z)) { lk?.close(); return fail('busy','Сначала дождитесь конца теста.'); }
    let r;
    try { r=discord_put(p,z,o,a.on); } catch (_) { r=fail('internal','Не удалось изменить профиль голоса Discord.'); }
    lk.close(); return r;
};
export function cron_line(time_) {
    const m=match(time_ ?? '',/^([01]?[0-9]|2[0-3]):([0-5][0-9])$/);
    return m ? [int(m[1]),int(m[2])] : null;
};
export function z2_auto(p,a) {
    const z=paths(p), o=ops(p,z);
    if (a?.run===true) {
        const n=need_sections(p,z) ?? need_tester(p,z); if (n) return n;
        return spawn(p,z,o,['auto']);
    }
    const t=a?.time ?? '', hm=t=='' ? null : cron_line(t);
    if (t!='' && !hm) return bad('Укажите время в виде ЧЧ:ММ.');
    if (index(['v','flowseal','v_flowseal','youtube'],a?.mode)<0 || type(a?.youtube)!='bool' || type(a?.nochange)!='bool') return bad();
    if (t!='' && !fs.stat(z.init)) return fail('not_installed','Zapret2 не установлен.');
    const r=p.command(hm ? [z.cron,'set',''+hm[0],''+hm[1]] : [z.cron,'remove'],15,true);
    if (r.code!==0) return fail('cron','Не удалось записать расписание в cron.');
    if (!update_settings(p,z,s=>{ s.time=hm ? sprintf('%02d:%02d',hm[0],hm[1]) : ''; s.mode=a.mode; s.youtube=a.mode!='youtube' && a.youtube; s.nochange=a.nochange; }))
        return fail('io','Не удалось сохранить настройки автоподбора.');
    return {ok:true};
};
export function z2_install(p,a) {
    const z=paths(p), o=ops(p,z);
    if (a?.update===true) return fs.stat(z.init) ? spawn(p,z,o,['update']) : fail('not_installed','Zapret2 не установлен.');
    if (fs.stat(z.init)) return fail('installed','zapret2 уже установлен.');
    if (fs.stat(z.zapret1)) return fail('zapret1','Установлен zapret (первая версия). Он несовместим с zapret2 — сначала удалите его.');
    return spawn(p,z,o,['install']);
};
export function z2_clear(p,a) {
    const z=paths(p);
    if (a?.key && !key_ok(a.key)) return bad();
    if (busy(p,z)) return fail('busy','Сначала дождитесь конца теста.');
    for (let k in a?.key ? [a.key] : result_keys(z)) fs.unlink(results_path(z,k));
    if (!a?.key) update_settings(p,z,s=>{ s.log=[]; delete s.last_main; delete s.last_youtube; });
    return {ok:true};
};

// ---------- Служба, обновление, исключения и конфиг (как в Zapret Manager) ----------
// Короткие операции под той же блокировкой, что тест и установка: во время них zapret2 не трогаем.
function with_lock(p,z,fn) {
    if (!private_dir(p,z.run)) return fail('io','Недоступен каталог задания.');
    const lk=fs.open(z.run+'/lock','a',384);
    if (!lk?.lock('xn') || busy_starting(z)) { lk?.close(); return fail('busy','Сейчас идёт тест, установка или обновление zapret2 — дождитесь конца.'); }
    let r;
    try { r=fn(); } catch (e) { r=fail('internal','Операция с zapret2 прервалась: '+substr(''+e,0,200)); }
    lk.close(); return r;
}
function log_lines(o,n) {
    return slice(filter(map(split(o.logread(n),'\n'),l=>substr(replace(l,/[[:cntrl:]]/g,' '),0,300)),l=>trim(l)!=''),-n);
}
// Запуск включает автозапуск, остановка выключает: «Остановлена» значит, что и после перезагрузки она не поднимется.
export function z2_service(p,a) {
    const z=paths(p), o=ops(p,z), act=a?.action;
    if (index(['start','stop','restart'],act)<0) return bad();
    if (!fs.stat(z.init)) return fail('not_installed','Zapret2 не установлен.');
    return with_lock(p,z,()=>{
        if (act=='stop') {
            o.service('stop'); o.service('disable');
            return svc_running(o) ? {...fail('service','zapret2 не остановился.'),detail:join('\n',log_lines(o,15))} : {ok:true,running:false};
        }
        o.service('enable'); o.service(act);
        let up=svc_running(o);
        for (let i=0;i<z.wait && !up;i++) { o.sleep(1000); up=svc_running(o); }
        if (!up) return {...fail('service','zapret2 не запустился. Последние строки журнала — ниже.'),detail:join('\n',log_lines(o,15))};
        const fw=o.fw_ok();
        return {ok:true,running:true,fw,...(fw ? {} : {warn:'Служба работает, но таблицы правил inet zapret2 нет: трафик в неё не попадает.'})};
    });
};
export function z2_log(p) {
    const z=paths(p), o=ops(p,z);
    return {ok:true,lines:log_lines(o,40)};
};
// Последний выпуск — не чаще раза в 6 часов, если не попросили проверить сейчас.
export function z2_latest(p,a) {
    const z=paths(p), o=ops(p,z);
    if (!fs.stat(z.init)) return fail('not_installed','Zapret2 не установлен.');
    if (!private_dir(p,z.run) || !private_dir(p,z.run+'/latest')) return fail('io','Недоступен каталог задания.');
    const cache=z.run+'/latest.json';
    let c=json_file(cache,4096);
    if (a?.force===true || type(c?.at)!='int' || type(c?.tag)!='string' || time()-c.at>6*3600 || c.at>time()) {
        const r=find_release(z,o,z.run+'/latest',()=>null,15);
        for (let f in fs.lsdir(z.run+'/latest') ?? []) fs.unlink(z.run+'/latest/'+f);
        if (!r.ok) return r;
        c={at:time(),tag:r.tag};
        write(cache,sprintf('%J',c));
    }
    const cur=pkg_version(p) ?? null;
    return {ok:true,installed:cur,latest:c.tag,checked:c.at,newer:!!cur && version_cmp(c.tag,cur)>0};
};
const EXCL_MAX=262144;
function excl_bad(text) {
    if (type(text)!='string' || length(text)>EXCL_MAX || index(text,chr(0))>=0) return 'Список слишком большой или не текст.';
    let n=0;
    for (let l in split(text,/\r?\n/)) {
        l=trim(l); n++;
        if (l=='' || substr(l,0,1)=='#') continue;
        if (!match(l,/^[*.A-Za-z0-9_-]+$/) || length(l)>253) return 'Строка '+n+': «'+substr(l,0,60)+'» — нужен домен, по одному в строке.';
    }
    return null;
}
export function z2_exclude(p) {
    const z=paths(p);
    if (!fs.stat(z.init)) return fail('not_installed','Zapret2 не установлен.');
    const text=fs.lstat(z.excl)?.type=='file' ? (fs.readfile(z.excl,EXCL_MAX) ?? '') : '';
    return {ok:true,exists:fs.lstat(z.excl)?.type=='file',text,
        count:length(filter(split(text,/\r?\n/),l=>trim(l)!='' && substr(trim(l),0,1)!='#'))};
};
// Сохранить свой список или взять список Zapret Manager. Прежний файл остаётся рядом как .old.
export function z2_exclude_set(p,a) {
    const z=paths(p), o=ops(p,z);
    if (!fs.stat(z.init)) return fail('not_installed','Zapret2 не установлен.');
    if ((a?.fetch===true)==(type(a?.text)=='string' && a.text!='')) return bad();
    return with_lock(p,z,()=>{
        let text=a.text;
        if (a.fetch===true) {
            const tmp=z.run+'/exclude.new';
            if (!o.download(z.excl_url,tmp,60)) { fs.unlink(tmp); return fail('download','Список исключений не скачался — оставлен прежний.'); }
            text=fs.readfile(tmp,EXCL_MAX+1) ?? ''; fs.unlink(tmp);
            if (match(text,/^[[:space:]]*</)) return fail('download','Вместо списка пришла веб-страница — оставлен прежний.');
        }
        if (substr(text,-1)!='\n') text+='\n';
        const why=excl_bad(text); if (why) return fail('invalid_args',why);
        if (!fs.stat(fs.dirname(z.excl))) fs.mkdir(fs.dirname(z.excl),493);
        if (fs.lstat(z.excl)?.type=='file') write(z.excl+'.old',fs.readfile(z.excl,EXCL_MAX) ?? '');
        if (!write(z.excl,text)) return fail('io','Не удалось записать '+z.excl+'.');
        const up=svc_running(o), ok=!up || restart(z,o);
        return {ok:true,count:length(filter(split(text,'\n'),l=>trim(l)!='' && substr(trim(l),0,1)!='#')),restarted:up && ok,
            ...(ok ? {} : {warn:'Список записан, но zapret2 не перезапустился.'})};
    });
};
// Стандартный конфиг Zapret Manager (z2_conf_restore) и откат к прежнему. Прежний — в /etc/steer-ui/zapret2.prev.
function conf_ok(text) {
    if (type(text)!='string' || !match(text,/(^|\n)config zapret2 'main'/)) return false;
    let q=0; for (let l in split(text,'\n')) if (!match(l,/^[[:space:]]*#/)) q+=length(split(l,"'"))-1;
    return q%2==0;
}
export function z2_conf(p,a) {
    const z=paths(p), o=ops(p,z), prev=z.state+'/zapret2.prev';
    if (index(['default','undo'],a?.action)<0) return bad();
    if (!fs.stat(z.init) || !fs.stat(z.conf)) return fail('not_installed','Zapret2 не установлен.');
    return with_lock(p,z,()=>{
        let text;
        if (a.action=='undo') {
            text=fs.lstat(prev)?.type=='file' ? fs.readfile(prev,1048576) : null;
            if (!conf_ok(text)) return fail('no_backup','Прежнего конфига нет.');
        } else {
            const tmp=z.run+'/conf.new';
            if (!o.download(z.def_url,tmp,60)) { fs.unlink(tmp); return fail('download','Не удалось скачать стандартный конфиг с GitHub.'); }
            text=fs.readfile(tmp,1048576); fs.unlink(tmp);
            if (!conf_ok(text)) return fail('download','Скачанный файл не похож на конфиг zapret2.');
        }
        const cur=fs.readfile(z.conf,1048576);
        fs.mkdir(z.state,448);
        if (cur!=null && !write(prev,cur)) return fail('io','Не удалось сохранить прежний конфиг.');
        fs.chmod(prev,384);
        if (!put_conf(z,text)) return fail('io','Не удалось записать '+z.conf+'.');
        const up=svc_running(o), ok=!up || restart(z,o);
        return {ok:true,restarted:up && ok,...(ok ? {} : {warn:'Конфиг записан, но zapret2 не перезапустился.'})};
    });
};
