'use strict';
import * as fs from 'fs';
import {decode,fail,local_text,core_version,since} from 'steer_ui.platform';
import {token,remember,referenced,cleanup,private_file} from 'steer_ui.drafts';
import {put} from 'steer_ui.files';
import {installed} from 'steer_ui.plugin_catalog';

const maxConf=131067, maxInvite=174856;
const v2keys=['bootstrap_file','transport','node','fixed_endpoint','receive_kbps','provider_root','certificate','tls_mode','tls_name','tls_ca_file'];
const bad=()=>fail('invalid_args','Проверьте параметры xsteer.');
const io=()=>fail('file','Проверьте файл профиля и права доступа (0600).');
function plain(s,n) { return type(s)=='string' && length(s)<=n && index(s,chr(0))<0 && !match(s,/[[:cntrl:]]/); }
function id(s) { return plain(s,63) && match(s,/^[A-Za-z0-9_]/) && !match(s,/[^A-Za-z0-9_.-]/); }
function choice(s) {
    return plain(s,253) && (match(s,/^[A-Z]{2}$/) ||
        (s!='auto' && length(s)>=2 && match(s,/^[a-z0-9]/) && !match(s,/[^a-z0-9.-]/)));
}
function upgrade(p,version) {
    if (!since(version,6))
        return fail('upgrade','Для xsteer 2 обновите Steer до 2.6.0 или новее.');
    const list=installed(p) ?? [], plugin=filter(list,v=>v.id=='xsteer')[0];
    if (!since(plugin?.version,6)) return fail('plugin','Установите xsteer 2.6.0 или новее.');
    return null;
}
// state is a projection. apply patches the unredacted source and leaves untouched fields intact.
export function mask_xsteer(spec) {
    for (let name in keys(spec?.outputs ?? {})) {
        const o=spec.outputs[name]; if (o?.kind!='xsteer') continue;
        for (let k in keys(o)) {
            if (match(lc(k),/^(provider_root|certificate|private_?key|public_?key|pin)$/) ||
                (type(o[k])=='string' && match(o[k],/xs2?:\/\/|privatekey[ \t]*=/i))) o[k]='***';
        }
    }
};
export function check_xsteer(p,before,after) {
    let v2=false, changed=false;
    for (let name in keys({...(before.outputs ?? {}),...(after.outputs ?? {})})) {
        const o=after.outputs?.[name], prev=before.outputs?.[name];
        if ((o?.kind!='xsteer' && prev?.kind!='xsteer') || sprintf('%J',o)===sprintf('%J',prev)) continue;
        changed=true;
        if (o?.kind!='xsteer') continue;
        for (let k in ['conf','bootstrap_file','tls_ca_file'])
            if (k in o && (!plain(o[k],k=='tls_ca_file' ? 511 : 4095) || !length(o[k]) || match(o[k],/:\/\/|privatekey[ \t]*=/i))) return bad();
        if (('stream' in o && type(o.stream)!='bool') ||
            ('stream_port' in o && (o.stream!==true || type(o.stream_port)!='int' || o.stream_port<1 || o.stream_port>65535))) return bad();
        if (!length(filter(v2keys,k=>k in o))) continue;
        v2=true;
        if (('transport' in o && index(['tcp','quic','auto'],o.transport)<0) ||
            ('node' in o && !choice(o.node)) || ('fixed_endpoint' in o && type(o.fixed_endpoint)!='bool') ||
            ('receive_kbps' in o && (type(o.receive_kbps)!='int' || o.receive_kbps<0 || o.receive_kbps>10000000))) return bad();
        if (length(filter(['provider_root','certificate','tls_mode','tls_name','tls_ca_file'],k=>k in o))) {
            if (!plain(o.provider_root,44) || !match(o.provider_root,/^[A-Za-z0-9+\/]{43}=$/) ||
                !plain(o.certificate,2286) || length(o.certificate)<256 || length(o.certificate)%2 || match(o.certificate,/[^A-Fa-f0-9]/))
                return fail('trust','Нужны корневой ключ и сертификат провайдера.');
            if (o.tls_mode=='legacy' ? ('tls_name' in o || 'tls_ca_file' in o) :
                (('tls_mode' in o && o.tls_mode!='required') || !plain(o.tls_name,253) || !o.tls_name || match(o.tls_name,/[ \/*@]/)))
                return fail('tls','Укажите имя TLS или выберите legacy без имени и файла CA.');
        }
    }
    return (v2 ? upgrade(p,core_version(p)) : null) ?? {ok:true,changed};
};
function profile(p,path) { return private_file(p,path,maxConf); }
function relative(p,out,o) {
    const path=o.conf ?? 'xsteer/'+out+'.conf';
    if (type(path)!='string') return '';
    const rel=index(path,p.base+'/')===0 ? substr(path,length(p.base)+1) : path;
    return replace(rel,/^\.\//,'');
}
function pending(p,out) { return p.base+'/xsteer/.'+out+'.pending'; }
export function xs_pending(p) {
    const dir=p.base+'/xsteer', outputs=[];
    if (p.target('xsteer/probe')) for (let f in (fs.lsdir(dir) ?? [])) {
        const out=match(f,/^\.(.+)\.pending$/)?.[1];
        if (id(out) && profile(p,pending(p,out))) push(outputs,out);
    }
    return {ok:true,outputs};
};
// Never forward command text, even on failure. Parsers can quote offending input.
function problem(text) {
    if (type(text)!='string') return null;
    if (match(text,/отозван|revoked([^a-z]|$)|процесс вышел \(код 3\)/i)) return fail('revoked','Доступ устройства отозван. Запросите новое приглашение.');
    if (match(text,/ист[её]к|просрочен|expired/i)) return fail('expired','Срок сертификата истёк. Обновите профиль.');
    if (match(text,/одобрени|pending/i)) return fail('pending','Провайдер ещё не одобрил заявку.');
    if (match(text,/не поддерж|unsupported|режим потока на хабе не включён|stream mode is off on the hub/i))
        return fail('unsupported','Хаб не поддерживает выбранный режим. Проверьте транспорт и TLS.');
    // steer 2.8.2+: тексты клиента xsteer по-английски (журнал и last_down)
    if (match(text,/рукопожатие не прошло|хаб не ответил на SYN|does not answer (the fake )?SYN|did not answer the handshake|closed the connection during the handshake|cannot build the handshake/i))
        return fail('handshake','Проверьте доступность хаба и поддержку выбранного режима.');
    return null;
}
function rejected(r,code,msg) {
    if (r.code===124 || r.code===137) return fail('timeout','Время ожидания истекло. Проверьте связь с хабом.');
    return problem(r.text) ?? fail(code,msg);
}
// Reserve a random name in a trusted directory, then let the plugin use O_EXCL.
function fresh(p,dir,fn) {
    const path=p.temp(dir);
    if (!path || !fs.unlink(path)) return io();
    let reply;
    try { reply=fn(path); } catch (_) { reply=io(); }
    fs.unlink(path);
    return reply;
}
function valid_input(data,pin,v2,link) {
    if (type(data)!='string' || index(data,chr(0))>=0 || !plain(pin,128)) return false;
    if (v2) return length(data)<=maxInvite && !!match(data,/^xs2:\/\/2\/[A-Za-z0-9_-]+$/);
    if (length(data)>maxConf || pin!='') return false;
    if (link) return plain(data,maxConf);
    // xsteer-check also accepts hub configs. Only import a v1 spoke here.
    return match(data,/\[Interface\]/i) && match(data,/\[Peer\]/i) &&
        !match(data,/(^|\n)[ \t]*(ProviderRoot|ListenPort)[ \t]*=/i);
}
export function xs_import(p,s,a,enroll) {
    const spec=s.spec ?? {}, out=a?.out, data=a?.data, pin=a?.pin ?? '';
    const draft=a?.draft ?? replace(trim(fs.readfile('/proc/sys/kernel/random/uuid',40) ?? ''),/-/g,'');
    if (!token(draft) || !id(out) || (spec.outputs?.[out] && spec.outputs[out].kind!='xsteer')) return bad();
    const v2=enroll || (type(data)=='string' && index(data,'xs2://2/')===0);
    const link=!enroll && type(data)=='string' && match(data,/^xs:\/\//i);
    if (!enroll && !valid_input(data,pin,v2,link)) return bad();
    if (v2) { const err=upgrade(p,core_version(p)); if (err) return err; }
    const dir=p.base+'/xsteer', request=pending(p,out);
    if (!p.target('xsteer/'+out+'.conf',[])) return io();
    if (enroll && !profile(p,request)) return fail('no_request','Нет сохранённой заявки. Проверьте имя подключения.');
    if (!enroll && fs.lstat(request)) return profile(p,request) ?
        fail('pending','Заявка уже отправлена. Продолжите после одобрения.') : io();
    let marked=false;
    const result=fresh(p,dir,tmp=>{
        let r;
        if (enroll) r=p.xs('enroll',[request,tmp]);
        else if (v2 || link) r={code:p.xsInput(v2 ? 'bootstrap' : 'link',data,pin,tmp)};
        else {
            r={code:p.xsInput('check',data,'')};
            if (r.code===0 && !put(tmp,data)) return io();
        }
        if (v2 && r.code===2 && (enroll || profile(p,tmp))) {
            if (!enroll && !p.createLink(tmp,request)) return io();
            return {ok:true,pending:true};
        }
        if (r.code!==0) return rejected(r,'import',enroll ? 'Не удалось получить сертификат. Заявка сохранена.' :
            v2 ? 'Проверьте приглашение, PIN и срок сертификата. Для PIN нужна libargon2.' : 'Проверьте ссылку или файл клиента xsteer 1.');
        if (!profile(p,tmp)) return io();
        // Keep active profiles intact while the user is still editing the draft.
        let conf='xsteer/'+out+'.conf';
        if (fs.lstat(p.base+'/'+conf) || spec.outputs?.[out] || referenced(p,spec)[p.base+'/'+conf])
            conf='xsteer/'+out+'-'+split(tmp,'.')[-1]+'.conf';
        const dst=p.target(conf);
        if (!dst || !remember(p,draft,conf,tmp)) return io();
        marked=true;
        if (!p.createLink(tmp,dst)) return io();
        if (enroll && !fs.unlink(request)) return io();
        return {ok:true,pending:false,conf,draft,protocol:v2 ? 2 : 1};
    });
    // A failed /bin/ln can mean the link was made but its reply was lost.
    // Verify the same receipt after fresh() has removed the temporary link.
    if (!result.ok && marked) cleanup(p,s,{drafts:[draft]});
    return result;
};

function label(s,n) {
    return plain(s,n) && !match(s,/:\/\/|privatekey|publickey|[A-Za-z0-9+_\/=-]{40,}/i) ? s : '';
}
function number(v) { return type(v)=='int' && v>=0 && v<=4294967295; }
function identity(v) {
    const row={};
    if (choice(v?.node)) row.node=v.node;
    if (label(v?.token_label,64)) row.token_label=v.token_label;
    if (type(v?.device_until)=='int' && v.device_until>0 && v.device_until<=253402300799) row.device_until=v.device_until;
    if (index(['auto','tcp','quic'],v?.transport)>=0) row.transport=v.transport;
    return row;
}
function status(p,out,path,modern,diagnostics) {
    let result={ok:true,protocol:1}, err;
    if (modern) {
        const r=p.xs('status',[path]), v=decode(r.text);
        if (r.code!==0 || (v?.protocol!==1 && v?.protocol!==2))
            return rejected(r,'status','Плагин не смог прочитать профиль xsteer.');
        result={...result,protocol:v.protocol,...identity(v)};
    }
    // peers prints two independent JSON lines. A supervised helper may only
    // report up/last_down. No peer keys or raw diagnostics cross the RPC boundary.
    const r=p.xs('peers',[out,'--spec',p.base+'/spec.yaml']);
    const lines=split(trim(r.text ?? ''),'\n'), cfg=decode(lines[0]), live=decode(lines[1]);
    if (cfg?.protocol===2) result={...result,protocol:2,...identity(cfg)};
    if (!modern && cfg?.schema!==1) return rejected(r,'status','Не удалось получить состояние xsteer 1.');
    if (live?.out===out && type(live.up)=='bool') {
        result.up=live.up;
        if (diagnostics && result.protocol===2) {
            for (let k in ['resets','dropped','last_down_code','last_down_conn'])
                if (type(live[k])=='int' && live[k]>=0) result[k]=live[k];
            const drops={};
            for (let k in ['late','duplicate','expired','decrypt','queue','kernel','tun','other']) {
                const n=live.drops?.[k];
                if (type(n)=='int' && n>=0) drops[k]=n;
            }
            if (length(keys(drops))) result.drops=drops;
        }
        if (live.up) {
            if (result.protocol===1) {
                if (type(live.stream)=='bool') result.stream=live.stream;
                if (label(live.hub,259) && match(live.hub,/^[A-Za-z0-9][A-Za-z0-9.-]*:[0-9]{1,5}$/) && !match(live.hub,/^[0-9.]+:/)) result.hub=live.hub;
            }
            result={...result,...identity(live)};
            if (choice(live.node)) result.active_node=live.node;
            if (index(['quic','tcp'],live.transport)>=0) result.active_transport=live.transport;
            const x=live.xlink;
            if (number(x?.rtt_us)) result.rtt_us=x.rtt_us;
            if (number(x?.rate_kbps)) result.rate_kbps=x.rate_kbps;
            if (number(live.delivered_kbps)) result.delivered_kbps=live.delivered_kbps;
            const summary=label(live.path_summary,512) || label(x?.summary,512);
            if (summary) result.path_summary=summary;
            // Адрес входа (IP ноды) в панель не отдаём: владельцу роутера он не нужен.
        } else err=problem(live.last_down);
    } else if (r.code!==0 && !cfg) err=problem(r.text);
    if (result.device_until && result.device_until<=time()) err=problem('expired');
    else if (result.protocol===2 && !result.device_until && !err)
        err=fail('certificate','В профиле нет сертификата устройства. Проверьте одобрение заявки.');
    if (err) result.warning=err.message;
    return result;
}
function nodes(p,path) {
    const r=p.xs('nodes',[path]), rows=[];
    const invalid=()=>rejected(r,'nodes','Нет действительного подписанного каталога нод.');
    if (r.code!==0 || !r.text) return invalid();
    // Do not trim the line: space and asterisk in column 1 have distinct meanings.
    for (let line in split(r.text,'\n')) {
        if (!line) continue;
        const f=split(line,'\t');
        if (length(rows)>=256 || length(f)!=7 || (f[0]!='*' && f[0]!=' ') ||
            (f[1] && !choice(f[1])) || (f[2] && !match(f[2],/^[A-Z]{2}$/)) ||
            index(['tcp','tcp quic','quic'],trim(f[4]))<0 || !match(f[5],/^[0-9]{1,3}$/) ||
            int(f[5])>100 || !match(f[6],/^[0-9]{1,10}$/) || !number(int(f[6]))) return invalid();
        push(rows,{selected:f[0]=='*',name:f[1],country:f[2],display:label(f[3],192),
            transports:split(trim(f[4]),' '),load:int(f[5]),rtt_us:int(f[6])<=60000000 ? int(f[6]) : 0});
    }
    return length(rows) ? {ok:true,nodes:rows} : invalid();
}
function probe(p,path) {
    const r=p.xs('probe',[path]), rows=[];
    if (r.code===0) for (let line in split(r.text ?? '','\n')) {
        const m=match(line,/^(TCP|QUIC) ([0-9]{1,9})\.([0-9]{2}) Мбит\/с, RTT ([0-9]{1,9})\.([0-9]{2}) мс$/);
        if (m && length(rows)<2) push(rows,{transport:lc(m[1]),rate_kbps:int(m[2])*1000+int(m[3],10)*10,rtt_us:int(m[4])*1000+int(m[5],10)*10});
    }
    return length(rows) ? {ok:true,results:rows} : rejected(r,'probe','Нет ответа xlink. Проверьте доступность хаба и право на замер.');
}
export function xs_query(p,s,a,cmd) {
    const out=a?.out;
    if (!id(out) || s.spec?.outputs?.[out]?.kind!='xsteer') return bad();
    const o=s.spec.outputs[out], path=p.target(relative(p,out,o));
    if (!path || !profile(p,path)) return io();
    const version=core_version(p), err=upgrade(p,version);
    if (err && cmd!='status') return err;
    const r=cmd=='status' ? status(p,out,path,!err,since(version,7)) : cmd=='nodes' ? nodes(p,path) : probe(p,path);
    if (s.rev!==p.rev()) return fail('conflict','Настройки изменились. Обновите страницу.');
    return r;
};
// In 2.6.0 sch_path() expands relative paths but keeps "./". The supervisor
// signs the expanded {conf} bytes. Change only this helper's signature, without
// changing the file it opens, its initial node or its pinning policy.
function xs_rebuild(p,spec,a) {
    const out=a?.out, o=spec.outputs?.[out];
    const rel=relative(p,out,o), path=p.target(rel);
    if (!path || !profile(p,path)) return io();
    const r=p.ctl('helper',[out]), h=decode(r?.stdout);
    if (r?.code!==0 || r.error || h?.schema!==1 || h.out!==out || h.helper!=='xsteer' ||
        (h.plugin && h.plugin!='xsteer') || h.rejected)
        return fail('helper','Демон не управляет этим выходом xsteer. Служба Steer не перезапускалась.');
    const current=status(p,out,path,true);
    if (!current.ok) return current;
    if (current.protocol!==2) return bad();
    const prefix=index(o.conf ?? '',p.base+'/')===0 ? p.base+'/' : '';
    const conf=prefix+(o.conf===prefix+'./'+rel ? rel : './'+rel);
    return {rebuild:out,patch:[{op:'set',path:['outputs',out,'conf'],value:conf}]};
};
// Called under apply's lock after the revision check. The profile may also be
// refreshed by the plugin itself, so guard its bytes independently of spec.yaml.
function xs_select(p,spec,a) {
    const out=a?.out, pick=a?.choice, o=spec.outputs?.[out];
    const patch=[], base=['outputs',out];
    // The CLI has no "auto" node. Restore the plugin's own path selection.
    if (pick=='auto') {
        for (let k in ['node','fixed_endpoint']) if (k in o) push(patch,{op:'del',path:[...base,k]});
        return {patch};
    }
    const rel=relative(p,out,o), path=p.target(rel);
    if (!path || index(rel,'xsteer/')!==0 || !profile(p,path)) return io();
    if (referenced(p,spec,out)[path])
        return fail('shared','Профиль используют несколько выходов. Задайте ноду в настройках выхода.');
    const rev=p.sha(path), catalog=nodes(p,path);
    if (!rev) return io();
    if (!catalog.ok) return catalog;
    if (!length(filter(catalog.nodes,v=>v.name===pick || v.country===pick))) return bad();
    return fresh(p,fs.dirname(path),tmp=>{
        const r=p.xs('select',[path,pick,tmp]);
        if (r.code!==0) return rejected(r,'select','Проверьте ноду и транспорт профиля.');
        if (!profile(p,tmp)) return io();
        const text=local_text(tmp,maxConf);
        if (!text) return io();
        push(patch,{op:'set',path:[...base,'node'],value:pick},{op:'set',path:[...base,'fixed_endpoint'],value:true});
        return {patch,files:[{path:rel,text,rev}]};
    });
};
// The running client owns its catalog and selection. A negative or lost ACK
// must never trigger the 2.6 file rewrite or a second connection attempt.
export function xs_path(p,spec,a,select) {
    const out=a?.out, pick=a?.choice;
    if (!id(out) || spec.outputs?.[out]?.kind!=='xsteer' ||
        (select && pick!=='auto' && !choice(pick))) return bad();
    const version=core_version(p), err=upgrade(p,version);
    if (err) return err;
    if (!since(version,7)) return select ? xs_select(p,spec,a) : xs_rebuild(p,spec,a);
    if (p.rev()!==a.rev) return fail('conflict','Настройки изменились. Обновите страницу.');
    const r=p.ctl('xsteer-path',select ? [out,pick] : [out],null,25);
    if (!r || r.error=='timeout' || match(r.stderr ?? '',/тайм-аут|время ожидания|срок ожидания|не ответил/i))
        return fail('timeout','Нет подтверждения от клиента. Проверьте состояние выхода перед повтором.');
    if (r.code!==0 || r.error) {
        if (match(r.stderr ?? '',/нет подходящей ноды/))
            return fail('choice','В каталоге нет подходящей ноды. Проверьте страну и транспорт.');
        if (match(r.stderr ?? '',/нет работающего клиента|нужен запущенный клиент/))
            return fail('helper','Нужен работающий клиент xsteer 2 с поддержкой xsteer-path под управлением демона.');
        if (match(r.stderr ?? '',/сначала примените спеку/)) return fail('conflict','Параметры клиента изменились. Примените настройки.');
        return fail('path','Не удалось сменить путь. Проверьте работу клиента xsteer 2, каталог и транспорт.');
    }
    const v=decode(r.stdout);
    if (v?.out!==out || v.accepted!==true || !plain(v.node,253) || !match(v.node,/^[a-z0-9][a-z0-9.-]*$/) ||
        !plain(v.country,2) || (v.country!=='' && !match(v.country,/^[A-Z]{2}$/)) ||
        index(['tcp','quic'],v.transport)<0 || !number(v.rtt_us))
        return fail('path','Демон не подтвердил новый путь. Проверьте состояние выхода.');
    return {ok:true,rev:a.rev,out,accepted:true,node:v.node,country:v.country,transport:v.transport,rtt_us:v.rtt_us};
};
