'use strict';
import * as fs from 'fs';
import {zm_source} from 'steer_ui.zm_source';
import {decode,fail,core_version,local_text,adapter} from 'steer_ui.platform';
import {installed,inventory} from 'steer_ui.plugin_catalog';
import {mask_xsteer} from 'steer_ui.xsteer';
import {dns_map} from 'steer_ui.dns_map';
const limit=1048576, names=['splify2','luci-app-splify2'];
export function opkg_state(raw) {
    if (!raw || length(raw) > limit || substr(raw, -1) != '\n') return null;
    let uncertain = false, seen = false;
    for (let block in split(replace(raw, /\r\n/g, '\n'), /\n[ \t]*\n/)) {
        block = trim(block);
        if (!block) continue;
        const pkg = match(block, /(^|\n)Package: ([^[:space:]]+)(\n|$)/)?.[2];
        const status = match(block, /(^|\n)Status: ([^[:space:]]+) ([^[:space:]]+) ([^[:space:]]+)(\n|$)/);
        if (!pkg || !status) { uncertain = true; continue; }
        seen = true;
        const provides = match(block, /(^|\n)Provides: ([^\n]+)(\n|$)/)?.[2] || '';
        const aliases = map(split(provides, ','), v => split(trim(v), /[[:space:](=]/)[0]);
        if (index(names, pkg) < 0 && !filter(aliases, v => index(names, v) >= 0)[0]) continue;
        if (status[4] == 'installed') return true;
        if (status[4] != 'not-installed' && status[4] != 'config-files') uncertain = true;
    }
    return uncertain || !seen ? null : false;
};
export function coexist(p) {
    const db=p.packages(), installed='opkg' in db ? opkg_state(db.opkg) : db.installed, objects=p.objects();
    if (installed===true || (type(objects)=='array' && index(objects,'splify2')>=0))
        return ['readonly_splify2','Установлен splify2: правилами управляет другая панель.'];
    if (installed!==false || type(objects)!='array' || length(filter(objects,v=>match(v,/^splify2\.p\./))) || p.residue()!==false)
        return ['readonly_unverified','Не удалось подтвердить отсутствие splify2.'];
    return null;
};
export const untrusted='Каталог /etc/steer принадлежит не root или открыт на запись другим — панель в него не пишет. Так бывает после пакетов steer 2.3.0–2.4.0 для apk: chown root:root /etc/steer и файлы в нём.';
// Only first apply may write without a real source; other RPC mutations still use mode().
export const absent='absent', emptySpec={version:2};
// Демон работает, но спеки нет ни под одним именем: свежая установка steer или удалённый /etc/steer.
// Он отвечает путём по умолчанию — первую спеку можно положить и перезапустить его от неё.
export function idle_daemon(p) {
    if (fs.lstat(p.base+'/spec.json') || fs.lstat(p.base+'/spec.yaml')) return false;
    const v=p.ctl('version');
    return !!v && v.code===0 && !v.error && index([p.base+'/spec.json',p.base+'/spec.yaml'],v.spec_path)>=0;
};
export function bootstrap_mode(p) {
    if (fs.stat(p.cli)?.type!='file' || !fs.access(p.cli,'x')) return ['no_core','Клиент Steer не установлен или не исполняется.'];
    // Каталога настроек нет совсем (например, после rm -rf /etc/steer) — создаём его сами: root, 0755.
    if (!fs.lstat(p.base) && fs.lstat(replace(p.base,/\/[^\/]+\/?$/,'') || '/')?.type=='directory') { fs.mkdir(p.base); fs.chmod(p.base,493); }
    const entries=p.trustedBase() ? fs.lsdir(p.base) : null;
    if (!entries) return ['readonly_unverified',untrusted];
    if (index(entries,'.steer-ui-pending')>=0) return ['readonly_unverified','Предыдущая запись не завершена. Проверьте .steer-ui-pending.'];
    if (index(entries,'spec.json')>=0) {
        if (zm_source(p).source!='zm') return ['no_source','Для записи нужен spec.yaml; чужой spec.json не переносится.'];
        return coexist(p) ?? ['migrate_zm','Найдена конфигурация ZapretManager. Для записи сначала выполните перенос.'];
    }
    const shared=coexist(p); if (shared) return shared;
    if (index(entries,'spec.yaml')>=0) return ['conflict','Файл spec.yaml уже существует.'];
    if ((p.engine('running')!==1 || !p.offline()) && !idle_daemon(p)) return ['no_source','Для создания spec.yaml служба Steer должна быть остановлена, а сокет недоступен.'];
    return ['write'];
};
export function source(p) {
    if (!p.trustedBase()) return {rev:null,spec:null,spec_error:untrusted};
    const before=p.rev(), result=before ? p.source() : null, spec=result?.code===0 ? decode(result.text) : null;
    if (!before || type(spec)!='object' || before!==p.rev()) return {rev:before===p.rev() ? before : null,spec:null,spec_error:'Не удалось прочитать стабильное исходное дерево spec.yaml.'};
    return {rev:before,spec};
};
export function mode(p,s) {
    if (fs.stat(p.cli)?.type!='file') return ['no_core','Клиент Steer не установлен.'];
    if (!s.spec) return !fs.lstat(p.base+'/spec.yaml') && fs.lstat(p.base+'/spec.json') ? bootstrap_mode(p) : ['no_source',s.spec_error];
    const shared=coexist(p); if (shared) return shared;
    const v=p.ctl('version');
    if (fs.lstat(p.base+'/spec.json') || (!v && p.engine('running')===0) || (v && (v.code!==0 || v.spec_path!=p.base+'/spec.yaml')) || fs.lstat(p.base+'/.steer-ui-pending'))
        return ['readonly_unverified','Источник демона неоднозначен либо предыдущая запись не завершена.'];
    return ['write'];
};
// Mode advertised to the UI, including a verified clean router before first apply.
export function panel_mode(p,s) {
    if (s.rev || fs.lstat(p.base+'/spec.yaml')) return mode(p,s);
    const m=bootstrap_mode(p);
    return m[0]=='conflict' ? ['no_source',s.spec_error] : m;
};
export function plugins(p) {
    const rows=installed(p), result={}; if (!rows) return null;
    for (let row in rows) if (type(row.id)=='string') result[row.id]=row.version;
    return result;
};
export function hosts(leases,ethers,arp) {
    const seen={}, rows=[];
    function add(mac,ip,name) {
        if (!mac || !match(mac,/^[a-fA-F0-9]{2}(:[a-fA-F0-9]{2}){5}$/)) return;
        mac=lc(mac); name=name && name!='*' ? substr(name,0,253) : '';
        if (!(mac in seen)) { seen[mac]={mac,ip:'',name:''}; push(rows,seen[mac]); }
        if (ip && !seen[mac].ip) seen[mac].ip=ip;
        if (name && !seen[mac].name) seen[mac].name=name;
    }
    for (let line in split(leases ?? '','\n')) {
        const f=split(trim(line),/[ \t]+/);
        if (match(f[0],/^[0-9]+$/) && (!int(f[0]) || int(f[0])>=time()) && f[2] && iptoarr(f[2])) add(f[1],f[2],f[3]);
    }
    for (let line in split(ethers ?? '','\n')) {
        const f=split(trim(split(line,'#')[0]),/[ \t]+/);
        if (f[1]) add(f[0],iptoarr(f[1]) ? f[1] : '',iptoarr(f[1]) ? '' : f[1]);
    }
    /* Внешний DHCP: аренды могут не обновляться, а роутер всё равно знает соседей по ARP.
     * /proc/net/arp: IP HW-type Flags HW-address Mask Device. */
    for (let line in split(arp ?? '','\n')) {
        const f=split(trim(line),/[ \t]+/);
        if (f[0] && f[3] && f[0]!='IP' && match(f[3],/^([a-fA-F0-9]{2}:){5}[a-fA-F0-9]{2}$/)) add(f[3],f[0],'');
    }
    return rows;
};
export function core_error(code,v) {
    const msg={diag:'Не удалось получить диагностику.',status:'Не удалось получить состояние ядра.',explain:'Ядро не смогло объяснить маршрут.','dns-log':'Не удалось прочитать журнал DNS.',warp:'Команда WARP недоступна.'};
    return fail(code,msg[code] ?? 'Ядро отклонило команду.',v?.stderr || v?.message || (type(v?.error)=='string' ? v.error : null));
};
const proxyProtocols=['trojan','shadowsocks','socks','http','vmess'];
const nodeTypes=[...proxyProtocols,'tcp','grpc','xhttp','ws','httpupgrade','hysteria2'];
function count(v) { return type(v)=='int' && v>=0; }
// Labels may be synthesized from an endpoint. Don't forward links, addresses or opaque tokens.
function node_label(s,host) {
    if (type(s)!='string' || length(s)>256 || index(s,chr(0))>=0 || match(s,/[[:cntrl:]]/)) return '';
    if (type(host)=='string' && host && index(lc(s),lc(host))>=0) return '';
    if (index(s,'://')>=0 || (index(s,'@')>=0 && index(s,':')>=0)) return '';
    if (match(s,/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i) ||
        match(s,/[A-Za-z0-9_+\/=-]{32,}/)) return '';
    return s;
}
// Several core reasons interpolate subscription fields (even host). Only forward constant text.
export function skip_reason(s) {
    if (type(s)!='string' || index(s,chr(0))>=0) return 'Ядро отклонило параметры узла';
    if (index(s,'flow=')===0) return 'Неизвестный flow';
    if (index(s,'vision поверх ')===0) return 'Vision требует TCP';
    if (index(s,'транспорт ')===0 && match(s,/не поддержан$/)) return 'Транспорт не поддержан';
    if (index(s,'obfs ')===0 && match(s,/не поддержан$/)) return 'Тип obfs не поддержан';
    if (match(s,/^неверно задан (initStreamReceiveWindow|maxStreamReceiveWindow|initConnReceiveWindow|maxConnReceiveWindow|maxIdleTimeout|keepAlivePeriod|disablePathMTUDiscovery|lazy)$/)) return s;
    if (index(['Неизвестный flow','Vision требует TCP','Транспорт не поддержан','Тип obfs не поддержан','Недопустимый адрес узла','reality без pbk','allowInsecure: включите insecure у выхода явно','нет адреса или порта',
        'flow должен быть строкой','pinnedPeerCertificateChainSha256: хеш цепочки не поддержан',
        'идентификатор пуст','идентификатор: 31 знак, нужен UUID','идентификатор длиннее UUID','UUID с недопустимым знаком',
        'порты: диапазонов больше 8','порт не разбирается','нулевой байт в значении',
        'порт не задан или вне диапазона','pqv: не ключ ML-DSA-65','encryption не поддержан',
        'tcp headerType=http не поддержан','негодные headers у xhttp','xhttp: обфускация не поддержана',
        'xhttp: неверные пределы xmux','xhttp: неверный scMinPostsIntervalMs','негодный user_agent у grpc',
        'негодный authority у grpc','ech: не ECHConfigList в base64','ech: запрос записи из DNS не поддержан',
        'pcs: не SHA-256 в hex','certificate_public_key_sha256: не SHA-256','vcn: слишком длинный список имён',
        'pinSHA256 не разбирается','pinnedPeerCertSha256 не разбирается','неверное поле Mihomo','подписка Mihomo не разобрана',
        'неверный интервал прыжков','минимум больше максимума','неверный размер пакета Gecko','диапазон Gecko перевёрнут',
        'пароль salamander короче 4 знаков','mport не разбирается','mport: диапазонов больше 8',
        'ошибка в finalmask','неверный JSON в fm','sing-box: неверный выход или TLS','нулевой байт в ссылке',
        'tls по адресу без sni: нечем сверить','vmess id не UUID','salamander без пароля',
        'конфиг подписки не разобран','адрес в скобках не закрыт','trojan без пароля'],s)>=0) return s;
    if (match(s,/не поддерж/)) return 'Параметры узла не поддерживаются';
    if (match(s,/отвечать некому$/)) return 'Недопустимый адрес узла';
    return 'Ядро отклонило параметры узла';
};
function subscription_nodes(p,out) {
    const bad=()=>fail('invalid_args','Нужно имя туннельного выхода из текущей спеки.');
    if (type(out)!='string' || !length(out) || length(out)>63 || out=='.' || out=='..' || substr(out,0,1)=='-' ||
        index(out,chr(0))>=0 || match(out,/[^A-Za-z0-9_.-]/)) return bad();
    const s=source(p), cfg=s.spec?.outputs?.[out];
    if (!s.spec) return fail('no_source',s.spec_error);
    if (cfg?.kind!='tunnel') return bad();
    const proto=cfg.protocol, cmd=index(proxyProtocols,proto)>=0 ? 'proxy-nodes' :
        proto==='hysteria2' ? 'hysteria2-nodes' : proto==='vless' ? 'vless-nodes' : null;
    if (!cmd) return fail('unsupported_protocol','У этого протокола нет команды списка узлов.');
    const v=p.nodeList(cmd,out), invalid=()=>fail('nodes','Не удалось получить список узлов от ядра.');
    if (s.rev!==p.rev()) return fail('no_source','Спека изменилась. Обновите список выходов.');
    if (v.code===1 || v.code===2) return fail('no_subscription','Не удалось прочитать подписку выхода. Возможно, она ещё не скачана.');
    const d=v.code===0 ? decode(v.text) : null;
    if (d?.output!==out || type(d.nodes)!='array' || !count(d.usable) || d.usable!==length(d.nodes) ||
        !count(d.skipped) || !count(d.foreign) || type(d.skipped_reasons)!='array') return invalid();
    const nodes=[], skipped_reasons=[];
    for (let n in d.nodes) {
        if (!count(n?.index) || n.index!==length(nodes) || type(n.name)!='string' || type(n.type)!='string' || type(n.security)!='string') return invalid();
        const flags={};
        if (n.type=='hysteria2') {
            for (let k in ['insecure','pinned','hop']) if (type(n[k])=='bool') flags[k]=n[k];
            if (index(['','salamander','gecko'],n.obfs)>=0) flags.obfs=n.obfs;
        }
        push(nodes,{index:n.index,name:node_label(n.name,n.host),cc:type(n.cc)=='string' && length(n.cc)==2 && !match(n.cc,/[^A-Z]/) ? n.cc : '',
            type:index(nodeTypes,n.type)>=0 ? n.type : '',
            security:index(['none','tls','reality'],n.security)>=0 ? n.security : '',...flags,...(n.excluded===true ? {excluded:true} : {})});
    }
    for (let r in d.skipped_reasons) {
        if (type(r?.reason)!='string' || !count(r.count) || type(r.example)!='string') return invalid();
        // Examples have no host to compare against; Hysteria2 can even return a bare host.
        const ex=match(r.example,/[.:@\/?#=%]/) ? '' : node_label(r.example);
        push(skipped_reasons,{reason:skip_reason(r.reason),count:r.count,example:proto=='hysteria2' && !match(ex,/ /) ? '' : ex});
    }
    if ('skipped_other' in d && (!count(d.skipped_other) || d.skipped_other>d.skipped)) return invalid();
    return {ok:true,out,usable:d.usable,skipped:d.skipped,foreign:d.foreign,skipped_reasons,nodes,
        ...('skipped_other' in d ? {skipped_other:d.skipped_other} : {})};
}
// Накопление трафика и короткой истории скоростей в tmpfs (живёт до перезагрузки роутера).
function traffic_chain(out,outputs) {
    const seen=[];
    let cur=out;
    while (type(cur)=='string' && cur && index(seen,cur)<0 && length(seen)<8) {
        push(seen,cur);
        const g=outputs?.[cur]?.group;
        cur=type(g)=='object' ? (g.selected ?? g.active ?? g.current) : null;
    }
    return seen;
}
const TRAFFIC_STEP=3;
function traffic_empty(now) {
    return {since:now,at:0,mark:now,pend:{},prev_ch:{},tot_ch:{},tot_out:{},hist:{}};
}
export function traffic_record(p,status) {
    const file=p.trafficFile ?? '/tmp/steer-ui-traffic.json', now=time();
    let st=decode(fs.readfile(file,262144));
    if (type(st)!='object' || type(st.tot_out)!='object' || type(st.tot_ch)!='object' || type(st.prev_ch)!='object' || type(st.hist)!='object')
        st=traffic_empty(now);
    if (!st.since) st.since=now;
    if (st.at>0 && now>=st.at && now-st.at<2)
        return {since:st.since,outputs:st.tot_out,channels:st.tot_ch,series:st.hist};
    const outs=type(status?.outputs)=='object' ? status.outputs : {};
    const chs=type(status?.channels)=='array' ? status.channels : [];
    const out_dd={}, out_du={};
    for (let idx=0; idx<length(chs); idx++) {
        const c=chs[idx];
        if (type(c)!='object') continue;
        const cname=type(c.name)=='string' && c.name ? c.name : 'ch_'+idx;
        const cur_d=max(0,int(c.down_bytes ?? 0)), cur_u=max(0,int(c.bytes ?? 0));
        const prev=st.prev_ch[cname], old=st.tot_ch[cname];
        let dd=0, du=0;
        if (type(prev)!='object') {
            st.tot_ch[cname]={d:max(type(old?.d)=='int' ? old.d : 0,cur_d),u:max(type(old?.u)=='int' ? old.u : 0,cur_u)};
        } else {
            dd=cur_d>=prev.d ? cur_d-prev.d : cur_d;
            du=cur_u>=prev.u ? cur_u-prev.u : cur_u;
            st.tot_ch[cname]={d:(type(old?.d)=='int' ? old.d : prev.d)+dd,u:(type(old?.u)=='int' ? old.u : prev.u)+du};
        }
        st.prev_ch[cname]={d:cur_d,u:cur_u};
        const hit=[];
        for (let o in traffic_chain(c.out,outs)) if (index(hit,o)<0) push(hit,o);
        for (let o in keys(outs)) if (type(c.out)=='string' && index(c.out,o+'.')===0 && index(hit,o)<0) push(hit,o);
        for (let o in hit) {
            // Счётчик канала целиком — только при первой встрече с каналом: выход, на который группа переключилась
            // позже, получает лишь прирост, а не всё, что прошло через прежний.
            const known=type(prev)=='object', t=st.tot_out[o];
            st.tot_out[o]={d:int(t?.d ?? 0)+(known ? dd : cur_d),u:int(t?.u ?? 0)+(known ? du : cur_u)};
            out_dd[o]=(out_dd[o] ?? 0)+dd;
            out_du[o]=(out_du[o] ?? 0)+du;
        }
    }
    // Точка истории — не чаще раза в TRAFFIC_STEP с, скорость за весь шаг. live зовут часто и как попало:
    // точка на каждый вызов давала неровный шаг по времени и шумные скорости за 2–3 с.
    if (type(st.pend)!='object') st.pend={};
    for (let o in keys(out_dd)) {
        const q=st.pend[o] ?? {d:0,u:0};
        st.pend[o]={d:q.d+out_dd[o],u:q.u+(out_du[o] ?? 0)};
    }
    if (!st.mark || now<st.mark) st.mark=now;
    const step=now-st.mark;
    if (step>=TRAFFIC_STEP) {
        for (let o in keys(outs)) {
            if (type(st.hist[o])!='array') st.hist[o]=[];
            const q=st.pend[o] ?? {d:0,u:0};
            push(st.hist[o],[now,int(q.d/step+0.5),int(q.u/step+0.5)]);
            if (length(st.hist[o])>40) st.hist[o]=slice(st.hist[o],length(st.hist[o])-40);
        }
        st.pend={};
        st.mark=now;
    }
    st.at=now;
    const tmp=file+'.tmp';
    try {
        if (fs.writefile(tmp,sprintf('%J',st))) fs.rename(tmp,file);
        else fs.unlink(tmp);
    } catch (_) {}
    return {since:st.since,outputs:st.tot_out,channels:st.tot_ch,series:st.hist};
};
// Для live: пишет историю фоновый сборщик (sample_loop), live её только читает. Если бы писали оба, они затирали бы
// файл друг другу и теряли байты. Сам live пишет, лишь когда сборщик молчит дольше 15 с (не запущен, упал).
export function traffic_read(p,status) {
    const st=decode(fs.readfile(p.trafficFile ?? '/tmp/steer-ui-traffic.json',262144)), now=time();
    if (type(st)=='object' && type(st.tot_out)=='object' && type(st.hist)=='object' && st.at>0 && now>=st.at && now-st.at<15)
        return {since:st.since,outputs:st.tot_out,channels:st.tot_ch,series:st.hist};
    return traffic_record(p,status);
};
export function sample_loop(opts) {
    const p=adapter(opts);
    while (true) {
        try {
            const v=p.ctl('status'), st=decode(v?.stdout);
            if (v?.code===0 && !v.error && type(st)=='object') traffic_record(p,st);
        } catch (_) {}
        sleep(TRAFFIC_STEP*1000);
    }
};
function parse_ep(ep) {
    if (type(ep)!='string') return null;
    let m=match(trim(ep),/^\[([0-9a-fA-F:]+)\]:([0-9]{1,5})$/);
    if (m) return {host:m[1],port:int(m[2],10)};
    m=match(trim(ep),/^([a-zA-Z0-9.-]+):([0-9]{1,5})$/);
    if (m) return {host:m[1],port:int(m[2],10)};
    return null;
}
function node_ping(p,a) {
    const out=type(a?.out)=='string' ? a.out : '';
    if (out && (length(out)>63 || out=='.' || out=='..' || substr(out,0,1)=='-' || index(out,chr(0))>=0 || match(out,/[^A-Za-z0-9_.-]/)))
        return fail('invalid_args','Недопустимое имя выхода.');
    const s=source(p);
    if (!s.spec) return fail('no_source',s.spec_error);
    const outs=s.spec.outputs ?? {};
    if (out && outs[out]?.kind=='tunnel') {
        const proto=outs[out].protocol;
        const cmd=index(proxyProtocols,proto)>=0 ? 'proxy-nodes' : proto==='hysteria2' ? 'hysteria2-nodes' : proto==='vless' ? 'vless-nodes' : null;
        if (!cmd) return fail('unsupported_protocol','У этого протокола нет команды списка узлов.');
        const v=p.nodeList(cmd,out), d=v?.code===0 ? decode(v.text) : null;
        if (!d || type(d.nodes)!='array') return fail('nodes','Не удалось получить список узлов.');
        const targets=[], probed=[];
        for (let n in d.nodes) {
            if (n?.excluded===true || length(targets)>=40) continue;
            let host='', port=443;
            if (type(n.host)=='string' && n.host) {
                const ep=parse_ep(n.host);
                if (ep) { host=ep.host; port=ep.port; }
                else host=trim(n.host);
            } else if (type(n.server)=='string' && n.server) host=trim(n.server);
            const np=n.port ?? n.server_port;
            if (type(np)=='int' && np>=1 && np<=65535) port=np;
            if (!host || !match(host,/^[a-zA-Z0-9.:-]{1,253}$/)) continue;
            const id=''+n.index;
            push(targets,{id,host,port,proto:n.type=='hysteria2' ? 'udp' : 'tcp'});
            push(probed,n);
        }
        const res=p.tcpPing?.(targets) ?? {};
        return {ok:true,out,results:map(probed,n=>{
            const r=res[''+n.index];
            return {index:n.index,name:node_label(n.name,n.host),ok:!!r?.ok,rtt_ms:r?.rtt_ms ?? null,method:'server'};
        })};
    }
    const sv=p.ctl('status'), liveOut=(sv?.code===0 && !sv.error ? decode(sv.stdout)?.outputs : null) ?? {};
    const names=out ? (out in outs ? [out] : []) : keys(outs);
    const targets=[], results={}, groups=[];
    for (let name in names) {
        const o=outs[name], k=o?.kind, lo=liveOut[name] ?? {};
        if (!o || k=='direct' || k=='block' || match(name,/^(auto|fast|bal|man|loc)_[0-9a-z]{6}$/)) continue;
        if (k=='group') { push(groups,name); continue; }
        // Работу выхода проверяем через него самого: устройство из живого статуса ядра (у интерфейса — и из спеки).
        // Опущенный выход — не работает, сколько бы ни отвечал его сервер.
        if (lo.up===false) { results[name]={ok:false,rtt_ms:null,method:'down'}; continue; }
        const dev=type(lo.device)=='string' && lo.device ? lo.device : k=='interface' && type(o.device)=='string' ? o.device : '';
        if (dev) { push(targets,{id:name,dev,proto:'tun'}); continue; }
        // Устройства не знаем — остаётся доступность сервера: method 'server', не «через туннель».
        if (k=='awg') {
            let ep=parse_ep(lo.endpoint ?? lo.awg?.endpoint);
            if (!ep && type(o.conf)=='string') {
                const txt=local_text(p.base+'/'+o.conf,65536) ?? '';
                const m=match(txt,/(^|\n)[ \t]*Endpoint[ \t]*=[ \t]*([^\r\n]+)/i);
                if (m) ep=parse_ep(m[2]);
            }
            if (ep) push(targets,{id:name,host:ep.host,proto:'icmp',server:true});
        } else if (k=='tunnel') {
            let ep=parse_ep(lo.endpoint);
            if (!ep) {
                const proto=o.protocol;
                const cmd=index(proxyProtocols,proto)>=0 ? 'proxy-nodes' : proto==='hysteria2' ? 'hysteria2-nodes' : proto==='vless' ? 'vless-nodes' : null;
                const v=cmd ? p.nodeList(cmd,name) : null, d=v?.code===0 ? decode(v.text) : null;
                for (let n in (type(d?.nodes)=='array' ? d.nodes : [])) {
                    if (n?.excluded===true) continue;
                    const h=type(n?.host)=='string' ? trim(n.host) : '';
                    if (!h) continue;
                    ep=parse_ep(h) ?? {host:h,port:type(n.port)=='int' ? n.port : 443};
                    break;
                }
            }
            if (ep) push(targets,{id:name,host:ep.host,port:ep.port,proto:o.protocol=='hysteria2' ? 'udp' : 'tcp',server:true});
        } else if (k=='xsteer') {
            if (type(lo.rtt_us)=='int' && lo.rtt_us>0) results[name]={ok:true,rtt_ms:max(1,int(lo.rtt_us/1000+0.5)),method:'tcp'};
            else {
                const ep=parse_ep(lo.entry ?? lo.endpoint);
                if (ep) push(targets,{id:name,host:ep.host,port:ep.port,proto:'tcp',server:true});
            }
        }
    }
    const pinged=p.tcpPing?.(targets) ?? {};
    for (let t in targets) {
        const r=pinged[t.id];
        if (r) results[t.id]=t.server ? {...r,method:'server'} : r;
    }
    for (let g in groups) {
        let best=null;
        for (let m in (type(outs[g]?.members)=='array' ? outs[g].members : [])) {
            const r=results[m];
            if (r?.ok && type(r.rtt_ms)=='int' && (best===null || r.rtt_ms<best)) best=r.rtt_ms;
        }
        // Группа — лучший из участников, и проверена так же, как он (через туннель или только до сервера).
        let how='tun';
        for (let m in (type(outs[g]?.members)=='array' ? outs[g].members : [])) if (results[m]?.ok && results[m].rtt_ms===best) { how=results[m].method; break; }
        results[g]={ok:best!==null,rtt_ms:best,method:best!==null ? how : 'down'};
    }
    return {ok:true,out,outputs:results};
}
export function reads(p) {
    let last=null;
    function snapshot(cmd) {
        const v=p.ctl(cmd), data=decode(v?.stdout);
        return type(data)=='object' && !v.error && (v.code===0 || (cmd=='diag' && v.code===1 && type(data.checks)=='array')) ? {...data,ok:true} : core_error(cmd,v);
    }
    function diag() {
        const d=snapshot('diag');
        if (d.ok) last={at:time(), counts:{warn:d.warn,fail:d.fail}};
        return d;
    }
    function has_encrypted_default_dns(spec) {
        const dns=spec?.dns;
        if (type(dns)!='object') return false;
        const ups=type(dns.upstreams)=='object' ? dns.upstreams : {}, main=dns.upstream;
        if (type(main)!='string' || !main) return false;
        const u=ups[main];
        if (type(u)!='object') return false;
        const enc=x=>type(x?.url)=='string' && !!match(x.url,/^(https|h3|tls|quic):\/\//i);
        if (enc(u)) return true;
        if (type(u.servers)=='array') for (let s in u.servers) if (enc(ups[s])) return true;
        return false;
    }
    function collect_rule_list_domains(spec) {
        const found=[], has_srs_ref={v:false}, wanted=['instagram.com','facebook.com','x.com','linkedin.com'];
        const list_ids={};
        for (let r in (type(spec?.rules)=='array' ? spec.rules : [])) {
            if (type(r)!='object' || r.enabled===false || r.out=='direct' || r.out=='block') continue;
            for (let t in (type(r.to)=='array' ? r.to : [])) if (type(t)=='string' && t!='all') list_ids[t]=true;
        }
        if (!length(keys(list_ids))) return [];
        const add=d=>{
            if (type(d)!='string') return;
            d=lc(trim(d));
            if (!d || index(d,'*')>=0 || !match(d,/^[a-z0-9]([a-z0-9.-]{0,251}[a-z0-9])?\.[a-z]{2,}$/)) return;
            if (index(found,d)<0 && length(found)<4) push(found,d);
        };
        const lists=type(spec?.lists)=='object' ? spec.lists : {};
        for (let id in keys(list_ids)) {
            const l=lists[id];
            if (type(l)!='object') continue;
            if (type(l.srs)=='array' && length(l.srs)) has_srs_ref.v=true;
            for (let d in (type(l.domains)=='array' ? l.domains : [])) {
                if (length(found)>=4) break;
                add(d);
            }
            for (let rel in (type(l.domains_file)=='array' ? l.domains_file : [])) {
                if (length(found)>=4) break;
                if (type(rel)!='string') continue;
                const txt=local_text(p.base+'/'+rel,65536) ?? '';
                for (let line in split(txt,'\n')) {
                    line=trim(split(line,'#')[0]);
                    if (line) add(line);
                    if (length(found)>=4) break;
                }
            }
        }
        if (has_srs_ref.v && length(found)<4) {
            for (let n in wanted) {
                if (length(found)>=4) break;
                const ex=p.ctl('explain',[n]);
                if (ex?.code===0 && !ex.error && type(ex.stdout)=='string' && !match(ex.stdout,/(direct|напрямую|по умолчанию|не совпало|нет правил|block|блокир)/i))
                    add(n);
            }
        }
        return found;
    }
    function resolve_bad(r) {
        if (!r) return null;
        const text=type(r.text)=='string' ? r.text : '';
        const ans=split(text,/Name:/)[1] ?? '';
        const ips=[];
        for (let m in match(ans,/Address:[ \t]*([0-9a-fA-F.:]+)/g) ?? []) {
            const ip=m[1];
            push(ips,ip);
            if (match(ip,/^(127\.|0\.0\.0\.0$|::$|::1$)/)) return ip;
        }
        if (match(text,/NXDOMAIN|can't find|Non-existent domain/i)) return 'NXDOMAIN';
        if (r.code!==0 || !length(ips)) return 'нет ответа';
        return null;
    }
    // Проверка незащищённого DNS — только при выполнении ВСЕХ 3 условий:
    // 1) по умолчанию включён незащищённый DNS; 2) домен есть в списке активного правила;
    // 3) нет нормального ответа (NXDOMAIN / 127.0.0.1 / 0.0.0.0 / нет ответа).
    function dns_poison() {
        const spec=source(p).spec;
        if (!spec || has_encrypted_default_dns(spec)) return [];
        const cands=collect_rule_list_domains(spec);
        if (!length(cands)) return [];
        const bad=[];
        for (let n in cands) {
            const why=resolve_bad(p.resolve?.(n));
            if (why) push(bad,{name:n,why});
        }
        return bad;
    }
    function diag_full() {
        const d=diag();
        if (!d.ok) return d;
        const bad=dns_poison();
        if (length(bad)) {
            if (type(d.checks)!='array') d.checks=[];
            push(d.checks,{id:'dns_poison',verdict:'warn',what:'Проблема с незащищённым DNS: '+join(', ',map(bad,x=>x.name+' ('+x.why+')')),
                why:'По умолчанию включён незащищённый DNS, и для доменов из ваших списков нет нормального ответа (NXDOMAIN / 127.0.0.1 / 0.0.0.0). Включите зашифрованный DNS (DoH, DoT или DoQ) в разделе «DNS».'});
            d.warn=(d.warn ?? 0)+1;
        }
        return d;
    }
    return {
        state:()=>{
            let s=source(p); const m=panel_mode(p,s);
            if (!s.rev && m[0]=='write') s={rev:absent,spec:emptySpec};
            const version=core_version(p), schema=decode(p.exec(['spec-schema','--json']).text);
            const variants=schema?.properties?.outputs?.additionalProperties?.['x-variants'] ?? {}, kinds=[];
            for (let key in keys(variants)) {
                const k=split(key,':')[0]; if (!variants[key]['x-absent'] && index(kinds,k)<0) push(kinds,k);
            }
            const inv=inventory(p), versions={};
            for (let id in keys(inv?.own ?? {})) versions[id]=inv.own[id].version;
            mask_xsteer(s.spec);
            return {ok:true,...s,mode:m[0],reasons:slice(m,1),core:{version,running:p.engine('running')===0,enabled:p.engine('enabled')===0},plugins:versions,plugins_available:inv?.available ?? [],kinds};
        }, diag:diag_full,
        live:()=>{
            const v=p.ctl('status'), status=decode(v?.stdout);
            if (v?.code!==0 || v.error || type(status)!='object') return core_error('status',v);
            if (!last || time()<last.at || time()-last.at>=60) { const d=diag(); if (!d.ok) return d; }
            const devices=p.devices(); if (type(devices)!='object') return fail('netifd','Нет ответа netifd.');
            return {ok:true,at:time(),status,traffic:traffic_read(p,status),diag:last.counts,hosts:hosts(p.leases(),p.ethers(),p.arp?.()),ifaces:map(keys(devices),name=>({name,up:devices[name].up===true,kind:devices[name].devtype ?? devices[name].type ?? 'unknown'}))};
        },
        nodes:a=>subscription_nodes(p,a?.out),
        node_ping:a=>node_ping(p,a ?? {}),
        dns_log:()=>snapshot('dns-log'),
        conns:()=>snapshot('conns'),
        journal:a=>{
            const n=type(a?.limit)=='int' && a.limit>0 ? min(500,a.limit) : 200;
            const r=p.command(['/bin/sh','-c','logread -e steer 2>/dev/null | tail -n "$1"','sh',''+n],8);
            const text=r?.text ?? '';
            return {ok:true,lines:format('%s',text)};
        },
        dns_map:a=>dns_map(p,source(p),a ?? {}),
        explain:a=>{
            let t=a?.target;
            if (type(t)!='string' || !length(t) || length(t)>1024 || index(t,chr(0))>=0) t=null;
            if (t && !iptoarr(t)) {
                if (match(t,/[^\x01-\x7f]/)) t=p.idn(t);
                if (t && substr(t,-1)=='.') t=substr(t,0,-1);
                if (!t || length(t)>253 || match(t,/^[0-9.]+$/) || length(filter(split(t,'.'),x=>!match(x,/^[a-zA-Z0-9]([a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?$/) || match(x,/[^a-zA-Z0-9-]/)))) t=null;
            }
            if (!t) return fail('invalid_args','Нужен корректный домен или IP-адрес.');
            const v=p.ctl('explain',[t]);
            return v?.code===0 && !v.error ? {ok:true,text:v.stdout} : core_error('explain',v);
        }
    };
};
