'use strict';
// Удалённый доступ к роутеру через ноду xsteer: включатель, привязка устройств (код и QR),
// подтверждение по коду сверки, отзыв, кто подключён и журнал. Только из LAN под root:
// методы remote_* есть лишь в группе luci-app-steer и запрещены удалённым ролям помощником.
//
// devices.json пишет только этот модуль, steer xsteer-remote его читает. state.json и
// journal.jsonl пишет демон (и помощник — вызовы), модуль только читает.
import * as fs from 'fs';
import {fail,decode,local_text} from 'steer_ui.platform';
import {replace_file} from 'steer_ui.files';

export const ROLES=['view','full'];
const MAX_DEVICES=32, MAX_PAIRINGS=4, PAIR_SECONDS=600, MAX_DAYS=3650;

function bad() { return fail('invalid_args','Проверьте параметры запроса.'); }
function rnd(n) {
    const f=fs.open('/dev/urandom','r'); if (!f) return null;
    const b=f.read(n); f.close();
    return length(b)===n ? b : null;
}
export function b64u(s) { return replace(replace(replace(b64enc(s),/\+/g,'-'),/\//g,'_'),/=+$/,''); };
function unb64u(s) {
    if (type(s)!='string' || match(s,/[^A-Za-z0-9_-]/)) return null;
    s=replace(replace(s,/-/g,'+'),/_/g,'/');
    while (length(s)%4) s+='=';
    return b64dec(s);
}
function hexid() { const b=rnd(8); return b ? join('',map(split(b,''),c=>sprintf('%02x',ord(c)))) : null; }
function text(v,max) { return type(v)=='string' && length(v)>=1 && length(v)<=max && !match(v,/[[:cntrl:]]/) && index(v,chr(0))<0; }
// Только имя: адрес IP в интерфейсе и в ссылках не показывается (ноды стоят за прокси).
function host(v) { return type(v)=='string' && length(v)<=253 && !!match(v,/^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/) && !!match(v,/\.[a-z][a-z0-9-]*$/); }
// Вход по умолчанию: имя за Cloudflare Proxy, ведущее на ноду. Меняется в настройках.
export const DEFAULT_HOST='steerui-remote.vercel.app';

export function load(p) {
    const v=decode(local_text(p.remoteDir+'/devices.json',262144));
    if (type(v)!='object') return {version:1,enabled:false,label:'',host:DEFAULT_HOST,profile:'',devices:[],pairings:[]};
    v.devices=filter(type(v.devices)=='array' ? v.devices : [],d=>type(d)=='object');
    v.pairings=filter(type(v.pairings)=='array' ? v.pairings : [],d=>type(d)=='object');
    return v;
};
function save(p,v) {
    const dir=p.remoteDir;
    if (!fs.lstat(dir) && !fs.mkdir(dir,448)) return false;
    // Просроченные привязки уходят при каждой записи: их код больше не открывает канал.
    v.pairings=filter(v.pairings,x=>x.expires>time());
    return replace_file(dir+'/.devices.json.tmp',dir+'/devices.json',sprintf('%J\n',v));
}
// На OpenWrt /var/run — ссылка на /tmp/run, а local_text не читает через ссылки: без разрешения
// каталога панель не видела состояния службы и писала «Нет связи с нодой» при живой сессии.
function run_dir(p) { return fs.realpath(p.remoteRun) ?? p.remoteRun; }
function daemon(p) { const v=decode(local_text(run_dir(p)+'/state.json',262144)); return type(v)=='object' ? v : null; }
function restart(p,v) { p.remoteService(v.enabled && v.profile ? 'restart' : 'stop'); }

// Профили xsteer, из которых можно держать служебную сессию: подписка или импорт.
function profiles(p) {
    const dir=p.base+'/xsteer', out=[];
    for (let f in (fs.lsdir(dir) ?? [])) {
        if (!match(f,/^[A-Za-z0-9_][A-Za-z0-9_.-]*\.conf$/)) continue;
        const st=fs.lstat(dir+'/'+f);
        if (st?.type=='file' && !(st.mode & 18)) push(out,dir+'/'+f);
    }
    return sort(out);
}

export function status(p) {
    const v=load(p), d=daemon(p), now=time(), online={};
    for (let s in (d?.sessions ?? [])) if (type(s?.dev)=='string') online[s.dev]={since:s.since,last:s.last};
    const pend={};
    for (let x in (d?.pairing ?? [])) if (type(x?.id)=='string') pend[x.id]={sas:x.sas,at:x.at,name:text(x.name,64) ? x.name : ''};
    const key=v.enabled || length(v.devices) ? p.remoteKey() : null;
    return {ok:true,enabled:v.enabled===true,label:v.label ?? '',host:v.host ?? DEFAULT_HOST,profile:v.profile ?? '',profiles:profiles(p),
        link:d && (d.link!='disabled' || v.enabled) ? {state:d.link,since:d.since,error:d.error ?? ''} : {state:v.enabled ? 'down' : 'disabled',since:0,error:''},
        fingerprint:key ? substr(key,0,8) : '',
        devices:map(v.devices,x=>({id:x.id,name:x.name,role:x.role,created:x.created,expires:x.expires,expired:x.expires<=now,online:online[x.id] ?? null})),
        pairings:map(filter(v.pairings,x=>x.expires>now && !x.device),x=>({id:x.id,expires:x.expires,pending:pend[x.id] ?? null}))};
};

export function set(p,a) {
    const v=load(p);
    if (type(a)!='object') return bad();
    if ('enabled' in a && type(a.enabled)!='bool') return bad();
    if ('label' in a && !(a.label==='' || text(a.label,64))) return bad();
    if ('host' in a && !(a.host==='' || host(a.host))) return bad();
    if ('profile' in a && a.profile!=='' && index(profiles(p),a.profile)<0) return fail('no_profile','Нет такого профиля xsteer.');
    for (let k in ['enabled','label','host','profile']) if (k in a) v[k]=a[k];
    if (v.enabled && !v.profile) {
        const all=profiles(p);
        if (length(all)!=1) return fail('no_profile','Выберите профиль xsteer для связи с нодой.');
        v.profile=all[0];
    }
    if (v.enabled && !p.remoteKey()) return fail('key','Не удалось создать ключ роутера: нужен steer 2.7.5 или новее с плагином xsteer той же версии.');
    if (!save(p,v)) return fail('io','Не удалось сохранить настройки удалённого доступа.');
    restart(p,v);
    return status(p);
};

// «Добавить удалённый доступ»: одноразовая ссылка https://<вход>/<токен>#<секрет>.
// Токен — номер канала привязки: нода видит только его (в пути и в WebSocket). Секрет
// (ключ роутера и psk) — во фрагменте: он не уходит ни на ноду, ни в журналы прокси.
// Срок — 10 минут; заявку принимает первое устройство, другие ключи по этому коду отвергаются.
// Имя, роль и срок доступа владелец выбирает при подтверждении заявки.
export function pair(p,a) {
    const v=load(p);
    if (!v.enabled) return fail('disabled','Сначала включите удалённый доступ.');
    if (a!=null && type(a)!='object') return bad();
    if (length(v.devices)>=MAX_DEVICES) return fail('limit','Слишком много устройств. Отзовите ненужные.');
    v.pairings=filter(v.pairings,x=>x.expires>time() && !x.device);
    if (length(v.pairings)>=MAX_PAIRINGS) return fail('limit','Уже есть незавершённые привязки. Отмените их.');
    const pub=unb64u(p.remoteKey()), id=hexid(), chan=rnd(16), psk=rnd(32);
    if (length(pub)!==32 || !id || !chan || !psk) return fail('key','Нет ключа роутера.');
    // name и role — заглушки для демона, настоящие задаются в remote_confirm.
    const row={id,name:'Новое устройство',role:'view',chan:b64u(chan),psk:b64u(psk),expires:time()+PAIR_SECONDS};
    push(v.pairings,row);
    if (!save(p,v)) return fail('io','Не удалось сохранить привязку.');
    const token=b64u(chan), secret=b64u(chr(1)+pub+psk);
    return {ok:true,id,token,expires:row.expires,now:time(),url:'https://'+(v.host || DEFAULT_HOST)+'/'+token+'#'+secret};
};

// «Разрешить»: заявка устройства с кодом сверки, который владелец видит и на устройстве.
export function confirm(p,a) {
    const v=load(p);
    if (type(a)!='object' || type(a.id)!='string' || type(a.sas)!='string' || index(ROLES,a.role)<0 ||
        type(a.days)!='int' || a.days<1 || a.days>MAX_DAYS || ('name' in a && !text(a.name,64))) return bad();
    const row=filter(v.pairings,x=>x.id===a.id && x.expires>time() && !x.device)[0];
    if (!row) return fail('not_found','Заявка не найдена или код истёк.');
    const pend=filter(daemon(p)?.pairing ?? [],x=>x?.id===a.id)[0];
    if (!pend || type(pend.pub)!='string' || length(unb64u(pend.pub) ?? '')!==32)
        return fail('waiting','Устройство ещё не прислало заявку.');
    // Подтверждается ровно та заявка, код которой видел владелец.
    if (a.sas!==pend.sas) return fail('sas','Код сверки изменился. Отклоните заявку и начните заново.');
    if (length(filter(v.devices,x=>x.pub===pend.pub))) return fail('exists','Это устройство уже привязано.');
    const id=hexid(), chan=rnd(16);
    if (!id || !chan) return fail('io','Нет случайных чисел.');
    const name=a.name ?? (text(pend.name,64) ? pend.name : 'Устройство');
    const dev={id,name,role:a.role,pub:pend.pub,chan:b64u(chan),created:time(),expires:time()+a.days*86400};
    push(v.devices,dev);
    // Привязка живёт до своего срока: устройство забирает по ней свой канал. Другие ключи
    // по этому коду демон отвергает — код одноразовый.
    row.device=id;
    if (!save(p,v)) return fail('io','Не удалось сохранить устройство.');
    return {ok:true,device:{id,name:dev.name,role:dev.role,expires:dev.expires}};
};

export function cancel(p,a) {
    const v=load(p);
    if (type(a)!='object' || type(a.id)!='string') return bad();
    const n=length(v.pairings);
    v.pairings=filter(v.pairings,x=>x.id!==a.id);
    if (n==length(v.pairings)) return fail('not_found','Привязка не найдена.');
    return save(p,v) ? {ok:true} : fail('io','Не удалось сохранить.');
};

// Отзыв действует сразу: демон видит новый файл, закрывает потоки устройства, снимает его
// канал на ноде и уничтожает сессию rpcd. Нода и CA в отзыве не участвуют.
export function revoke(p,a) {
    const v=load(p);
    if (type(a)!='object' || type(a.id)!='string') return bad();
    const n=length(v.devices);
    v.devices=filter(v.devices,x=>x.id!==a.id);
    v.pairings=filter(v.pairings,x=>x.device!==a.id);
    if (n==length(v.devices)) return fail('not_found','Устройство не найдено.');
    return save(p,v) ? {ok:true} : fail('io','Не удалось сохранить.');
};

export function journal(p,a) {
    const limit=type(a?.limit)=='int' && a.limit>0 && a.limit<=500 ? a.limit : 200, rows=[];
    const names={};
    for (let d in load(p).devices) names[d.id]=d.name;
    for (let f in [run_dir(p)+'/journal.jsonl.1',run_dir(p)+'/journal.jsonl']) {
        const t=local_text(f,524288);
        for (let line in split(t ?? '','\n')) {
            const r=decode(line);
            if (type(r)!='object' || type(r.t)!='int' || type(r.ev)!='string') continue;
            push(rows,{t:r.t,ev:r.ev,dev:r.dev ?? '',name:names[r.dev] ?? '',m:r.m ?? '',ok:r.ok ?? null,note:r.note ?? ''});
        }
    }
    return {ok:true,rows:slice(rows,max(0,length(rows)-limit))};
};

// Ссылка на мобильную панель роутера в домашней сети: приложение удалённого доступа (https) не может
// само ходить к роутеру по http, но может перейти на его страницу. Имя без remote_ — его пропускает
// и сессия удалённого устройства.
export function home_url(p) {
    const a=p.lanAddr ? p.lanAddr() : null;
    const ok=type(a)=='string' && match(a,/^(25[0-5]|2[0-4][0-9]|1?[0-9]?[0-9])(\.(25[0-5]|2[0-4][0-9]|1?[0-9]?[0-9])){3}$/);
    return {ok:true,url:ok ? 'http://'+a+'/mobile/' : null};
};

// Push-уведомления на привязанные устройства. Подписка браузера (адрес службы push и ключи)
// хранится отдельно от devices.json — тот читает ядро. Отправляет ретранслятор входа (функция
// /api/push): шифрует и подписывает сообщение для службы push. Ему уходит только вид события.
const PUSH_HOST=/^(fcm\.googleapis\.com|updates\.push\.services\.mozilla\.com|web\.push\.apple\.com|[a-z0-9-]+\.push\.apple\.com|[a-z0-9-]+\.notify\.windows\.com)$/;
function push_file(p) { return p.remoteDir+'/push.json'; }
export function push_load(p) {
    const v=decode(local_text(push_file(p),65536));
    return type(v)=='object' ? v : {};
};
function push_save(p,v) {
    const dir=p.remoteDir;
    if (!fs.lstat(dir) && !fs.mkdir(dir,448)) return false;
    return replace_file(dir+'/.push.json.tmp',push_file(p),sprintf('%J\n',v));
}
function push_endpoint(v) {
    if (type(v)!='string' || length(v)>1024 || match(v,/[[:space:][:cntrl:]"\\]/)) return false;
    const m=match(v,/^https:\/\/([a-z0-9.-]+)\/[A-Za-z0-9._~:\/?#@!$&'()*+,;=%-]+$/);
    return !!m && !!match(m[1],PUSH_HOST);
}
function live_device(p,id) {
    return type(id)=='string' && length(filter(load(p).devices,x=>x.id===id && x.expires>time()))>0;
}
// Включить, выключить или узнать (без endpoint и off) уведомления этого устройства. dev подставляет
// помощник удалённого доступа: устройство меняет только свою подписку.
function telegram_on(p) {
    const v=decode(local_text((p.uiState ?? '/etc/steer-ui')+'/telegram.json',65536));
    return type(v)=='object' && v.enabled===true;
}
export function push_set(p,a) {
    if (type(a)!='object' || !live_device(p,a.dev)) return fail('device','Уведомления включаются в приложении удалённого доступа.');
    const s=push_load(p);
    if (a.off===true) delete s[a.dev];
    else if (a.endpoint!=null) {
        const k=unb64u(a.p256dh), au=unb64u(a.auth);
        if (!push_endpoint(a.endpoint) || length(k)!==65 || length(au)!==16) return bad();
        s[a.dev]={endpoint:a.endpoint,p256dh:a.p256dh,auth:a.auth,at:time()};
    }
    if (a.off===true || a.endpoint!=null) {
        if (!push_save(p,s)) return fail('io','Не удалось сохранить подписку.');
        if (p.notifyCron) p.notifyCron(length(keys(s))>0 || telegram_on(p));
    }
    return {ok:true,on:!!s[a.dev]};
};
// Кому слать: только живые устройства. Подписки отозванных и просроченных уходят.
export function push_targets(p) {
    const s=push_load(p), out=[];
    let gone=false;
    for (let dev in keys(s)) {
        if (live_device(p,dev) && push_endpoint(s[dev]?.endpoint)) push(out,{dev,...s[dev]});
        else { delete s[dev]; gone=true; }
    }
    if (gone) push_save(p,s);
    return out;
};
export function push_drop(p,dev) {
    const s=push_load(p);
    if (!(dev in s)) return;
    delete s[dev]; push_save(p,s);
};
export function push_url(p) { return 'https://'+(load(p).host || DEFAULT_HOST)+'/api/push'; };
