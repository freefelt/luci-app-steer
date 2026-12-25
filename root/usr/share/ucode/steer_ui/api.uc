'use strict';
import * as fs from 'fs';
import {reads,source,mode,panel_mode,core_error} from 'steer_ui.read';
import {fail,decode,local_text,core_version,since} from 'steer_ui.platform';
import {apply,locked,error} from 'steer_ui.apply';
import {put} from 'steer_ui.files';
import {subs,sub_set,refresh} from 'steer_ui.subs';
import {catalog,fetch_lists,set_lists_source} from 'steer_ui.catalog';
import {list_view} from 'steer_ui.list_edit';
import {start_job,plugin_job,manage_plugins,start_warp_zm_job,active_job} from 'steer_ui.plugin_jobs';
import {plugin_status} from 'steer_ui.plugin_catalog';
import {node_settings} from 'steer_ui.node_settings';
import {core_status,core_install} from 'steer_ui.core';
import {update_status,update_run} from 'steer_ui.update';
import {zm_scan,zm_preview,zm_apply,zm_undo} from 'steer_ui.zm_migrate';
import {takeover_scan,takeover_apply,takeover_reset,plugin_repo_missing,restore_plugin_repo} from 'steer_ui.takeover';
import {awg_status,awg_install} from 'steer_ui.awg';
import {xs_pending,xs_import,xs_query,xs_path} from 'steer_ui.xsteer';
import {sub_import,sub_status,sub_reenroll,sub_titles} from 'steer_ui.xssub';
import {cleanup} from 'steer_ui.drafts';
import {awg_options} from 'steer_ui.awg_options';
import {amnezia} from 'steer_ui.amnezia';
import {status as remote_status,set as remote_set,pair as remote_pair,confirm as remote_confirm,cancel as remote_cancel,revoke as remote_revoke,journal as remote_journal,home_url,push_set} from 'steer_ui.remote';
import {z2_status,z2_results,z2_test,z2_stop,z2_apply,z2_auto,z2_install,z2_clear,z2_game,z2_discord,z2_service,z2_log,z2_latest,z2_exclude,z2_exclude_set,z2_conf} from 'steer_ui.zapret2';
import {history_list,history_get} from 'steer_ui.history';
import {telegram_get,telegram_set,telegram_test} from 'steer_ui.telegram';
function bad() { return fail('invalid_args','Проверьте параметры запроса.'); }
function id(s) { return type(s)=='string' && length(s)<=63 && index(s,chr(0))<0 && !!match(s,/^[a-zA-Z0-9_]/) && !match(s,/[^a-zA-Z0-9_.-]/); }
function select_member(p,spec,a) {
    if (!id(a.group)) return bad();
    const group=spec.outputs?.[a.group], pick=group?.pick ?? 'order';
    if (group?.kind!='group' || type(group.members)!='array' || index(['manual','order','latency'],pick)<0) return bad();
    if ('auto' in a) {
        if (a.auto!==true || 'member' in a || pick=='manual') return bad();
    } else if (!id(a.member) || index(group.members,a.member)<0) return bad();
    const v=p.ctl('select',[a.group,a.auto ? '--auto' : a.member]);
    return v?.code===0 && !v.error ? {ok:true} : core_error('select',v);
}
// WARP как в ZM LuCI: туннели AmneziaWG через netifd (suwarpN).
function warp_zm_status(p) {
    const r=p.warpZmStatus?.(), v=r?.code===0 ? decode(r.text) : null;
    if (!v?.ok) return fail('warp_zm','Не удалось прочитать состояние туннелей WARP.');
    const a=type(v.autofix)=='object' ? v.autofix : {};
    const af={
        minutes:type(a.minutes)=='int' ? a.minutes : 0,
        max:type(a.max)=='int' ? a.max : 4,
        last_check:type(a.last_check)=='int' ? a.last_check : 0,
        nonet:a.nonet===true,
        dead:filter(type(a.dead)=='array' ? a.dead : [],x=>type(x?.n)=='int' && type(x?.device)=='string' && type(x?.since)=='int' && type(x?.tries)=='int' && type(x?.last)=='int' && type(x?.why)=='string'),
        log:filter(type(a.log)=='array' ? a.log : [],x=>type(x?.at)=='int' && type(x?.text)=='string')
    };
    const act=active_job(p);
    return {ok:true,keys:v.keys ?? 0,awg_v3:v.awg_v3===true,awg_v30:v.awg_v30===true,tunnels:v.tunnels ?? [],autofix:af,
        ...(type(v.config)=='object' ? {config:v.config} : {}),
        ...(type(v.scan)=='object' ? {scan:v.scan} : {}),
        job:act && !act.error && act.op=='warp_zm' ? act.job : null};
}
function warp_zm_cfg_args(cfg) {
    if (type(cfg)!='object') return null;
    const nums={mtu:[576,9000],keepalive:[0,600],jc:[0,128],jmin:[0,1280],jmax:[0,1280],s1:[0,1132],s2:[0,1188],s3:[0,1132],s4:[0,1188],h1:[1,4294967295],h2:[1,4294967295],h3:[1,4294967295],h4:[1,4294967295],ping_count:[5,25],port:[0,65535],max_rtt:[0,2000],max_loss:[0,50]};
    const bools=['ipv6','no_santa','auto_junk','random_trailers','disable_cookies','awg30','sweep_ports'];
    const ranges=['cpa','rekey_after','rekey_timeout','reject_after','keepalive_timeout','max_handshake'];
    const enums={i1_mode:['auto','quic','quic2','dns','stun','sip','sip_call','icloud','custom','none'],scan_mode:['fast','normal','deep']};
    const out=['config'];
    for (let k in keys(cfg)) {
        const v=cfg[k];
        if (k in nums) {
            if (type(v)!='int' || v<nums[k][0] || v>nums[k][1]) return null;
            push(out,k+'='+v);
        } else if (index(bools,k)>=0) {
            if (type(v)!='bool') return null;
            push(out,k+'='+(v ? '1' : '0'));
        } else if (index(ranges,k)>=0) {
            const m=type(v)=='string' ? match(v,/^([0-9]{1,4})-([0-9]{1,4})$/) : null;
            if (!m || int(m[1])>int(m[2])) return null;
            push(out,k+'='+v);
        } else if (k=='ping_target') {
            if (type(v)!='string' || (length(v) && (!match(v,/^[0-9.]+$/) || !iptoarr(v)))) return null;
            push(out,'ping_target='+v);
        } else if (k in enums) {
            if (type(v)!='string' || index(enums[k],v)<0) return null;
            push(out,k+'='+v);
        } else if (k=='i1_host') {
            if (type(v)!='string' || length(v)>253 || (length(v) && !match(v,/^[A-Za-z0-9]([A-Za-z0-9-]*[A-Za-z0-9])?(\.[A-Za-z0-9]([A-Za-z0-9-]*[A-Za-z0-9])?)+$/))) return null;
            push(out,'i1_host='+v);
        } else if (k=='i1_custom') {
            if (type(v)!='string' || length(v)>=8192 || (length(v) && !match(v,/^<[a-zA-Z0-9 xX<>]+>$/))) return null;
            push(out,'i1_custom='+v);
        } else if (k=='targets') {
            if (type(v)!='string' || length(v)>2048 || (length(v) && match(v,/[^0-9.,\/ ]/))) return null;
            push(out,'targets='+v);
        } else if (k=='include_colos' || k=='exclude_colos') {
            if (type(v)!='string' || length(v)>256 || (length(v) && match(v,/[^A-Za-z, ]/))) return null;
            push(out,k+'='+v);
        } else if (k=='include_countries' || k=='exclude_countries') {
            if (type(v)!='string' || length(v)>256 || (length(v) && match(v,/[^A-Za-z, ]/))) return null;
            push(out,k+'='+v);
        } else return null;
    }
    if ('jmin' in cfg && 'jmax' in cfg && cfg.jmin>cfg.jmax) return null;
    if (cfg.ipv6===true && 'mtu' in cfg && cfg.mtu<1280) return null;
    return length(out)>1 ? out : null;
}
function warp_zm_args(a) {
    if (type(a)!='object') return null;
    if (a.cmd=='down' || a.cmd=='forget') return [a.cmd];
    if (a.cmd=='fix') {
        const c=a.cfg;
        if (type(c)!='object' || type(c.n)!='int' || c.n<1 || c.n>3) return null;
        if ('keys' in c && type(c.keys)!='bool') return null;
        return c.keys===true ? ['fix',''+c.n,'keys'] : ['fix',''+c.n];
    }
    if (a.cmd!='up' || type(a.count)!='int' || a.count<1 || a.count>3) return null;
    return a.repick===true ? ['up',''+a.count,'repick'] : ['up',''+a.count];
}
// The cron worker shares apply's nonblocking flock, plugin-job and mode checks.
// Списки каталога обновляются сами раз в сутки (после неудачи — через 3 ч), если каталог хоть раз
// скачивался: раньше их обновляла только кнопка, и списки на роутере старели без предела.
const LISTS_AUTO='/ui-lists-auto.json';
function lists_due(p) {
    if (!fs.lstat(p.base+'/lists/lists.json')) return false;
    const last=decode(local_text(p.base+LISTS_AUTO,4096));
    if (type(last?.at)!='int') return true;
    return time()-last.at>=(last.ok ? 86400 : 3*3600) || last.at>time();
}
export function scheduled(p) {
    const subs=!!fs.lstat(p.base+'/ui-subs.json'), lists=lists_due(p);
    if (!subs && !lists) return {ok:true,changed:0};
    return locked(p,()=>{
        const s=source(p);
        if (mode(p,s)[0]!='write') return error('readonly');
        const r=subs ? refresh(p,s.spec,null,s.rev) : {ok:true,changed:0};
        if (lists) {
            const l=fetch_lists(p,subs ? (source(p).spec ?? s.spec) : s.spec,300);
            put(p.base+LISTS_AUTO,sprintf('%J\n',{at:time(),ok:!!l.ok && !length(l.failed ?? [])}));
        }
        return r;
    });
};
export function api(p) {
    const r=reads(p);
    function write(fn,pluginStart) { return locked(p,()=>{
        const s=source(p); return mode(p,s)[0]=='write' ? fn(s.spec,s.rev) : error('readonly');
    },pluginStart); }
    function profile_write(fn) { return locked(p,()=>{
        const s=source(p);
        return panel_mode(p,s)[0]=='write' ? fn(s) : error('readonly');
    }); }
    return {...r,state:()=>{
        // Панель сама знает, откуда брать плагины: пропавший официальный репозиторий (тот же файл, что
        // кладёт пакет steer) возвращается при открытии, без кнопок. Чужие репозитории не трогаются.
        if (p.trustedBase() && plugin_repo_missing(p)) restore_plugin_repo(p);
        const x=r.state(); if (x?.ok && x.spec) x.xs_titles=sub_titles(p,x.spec); return x; },takeover_scan:()=>takeover_scan(p),takeover_apply:a=>takeover_apply(p,a),takeover_reset:a=>takeover_reset(p,a),zm_migrate_scan:()=>zm_scan(p),zm_migrate_preview:()=>zm_preview(p),
        zm_migrate_apply:a=>zm_apply(p,a),zm_migrate_undo:a=>zm_undo(p,a),core_status:()=>core_status(p),core_install:()=>core_install(p),
        update_status:a=>update_status(p,a),update_run:a=>update_run(p,a),awg_status:()=>awg_status(p),
        awg_install:()=>!p.trustedBase() ? error('readonly') : locked(p,()=>panel_mode(p,source(p))[0]=='write' ? awg_install(p) : error('readonly'),true),
        select:a=>write(spec=>select_member(p,spec,a)),plugin_job:a=>plugin_job(p,a),
        plugin_install:a=>write(spec=>start_job(p,spec,'install',a.id),true),
        plugin_remove:a=>write(spec=>start_job(p,spec,'remove',a.id),true),
        plugin_status:()=>plugin_status(p),
        node_settings:a=>node_settings(p,a),
        awg_options:a=>awg_options(p,source(p),a),
        amnezia_preview:a=>profile_write(s=>amnezia(p,s,a,true)),
        amnezia_import:a=>profile_write(s=>amnezia(p,s,a,false)),
        amnezia_cleanup:a=>profile_write(s=>since(core_version(p),7) ? cleanup(p,s,a,true) :
            fail('upgrade','Для импорта AmneziaVPN нужен Steer от 2.7.0.')),
        xsteer_pending:()=>xs_pending(p),
        xsteer_import:a=>profile_write(s=>xs_import(p,s,a,false)),
        xsteer_enroll:a=>profile_write(s=>xs_import(p,s,a,true)),
        xsteer_cleanup:a=>profile_write(s=>cleanup(p,s,a)),
        xsteer_sub_import:a=>profile_write(s=>sub_import(p,s,a)),
        xsteer_sub_status:a=>sub_status(p,source(p),a),
        xsteer_sub_reenroll:a=>apply(p,{rev:a.rev},spec=>sub_reenroll(p,spec,a)),
        xsteer_status:a=>xs_query(p,source(p),a,'status'),
        xsteer_nodes:a=>xs_query(p,source(p),a,'nodes'),
        xsteer_probe:a=>write((spec,rev)=>xs_query(p,{spec,rev},a,'probe')),
        xsteer_select:a=>apply(p,{rev:a.rev},spec=>xs_path(p,spec,a,true)),
        xsteer_rebuild:a=>apply(p,{rev:a.rev},spec=>xs_path(p,spec,a,false)),
        plugin_update:a=>write(()=>manage_plugins(p,'update',a ?? {}),true),
        plugin_migrate:a=>write(()=>manage_plugins(p,'migrate',a ?? {}),true),
        zapret2_status:()=>z2_status(p),zapret2_results:a=>z2_results(p,a),zapret2_test:a=>z2_test(p,a),
        zapret2_stop:()=>z2_stop(p),zapret2_apply:a=>z2_apply(p,a),zapret2_auto:a=>z2_auto(p,a),
        zapret2_install:a=>z2_install(p,a),zapret2_clear:a=>z2_clear(p,a),zapret2_game:a=>z2_game(p,a),zapret2_discord:a=>z2_discord(p,a),
        zapret2_service:a=>z2_service(p,a),zapret2_log:()=>z2_log(p),zapret2_latest:a=>z2_latest(p,a),
        zapret2_exclude:()=>z2_exclude(p),zapret2_exclude_set:a=>z2_exclude_set(p,a),zapret2_conf:a=>z2_conf(p,a),
        remote_status:()=>remote_status(p),remote_journal:a=>remote_journal(p,a),remote_set:a=>remote_set(p,a),
        remote_pair:a=>remote_pair(p,a),remote_confirm:a=>remote_confirm(p,a),remote_cancel:a=>remote_cancel(p,a),remote_revoke:a=>remote_revoke(p,a),home_url:()=>home_url(p),push_set:a=>push_set(p,a),telegram_get:()=>telegram_get(p),telegram_set:a=>telegram_set(p,a),telegram_test:()=>telegram_test(p),
        catalog:()=>catalog(p),apply:a=>apply(p,a),
        node_ping:a=>reads(p).node_ping(a),
        warp_zm_status:()=>warp_zm_status(p),
        spec_history:()=>history_list(p),spec_history_get:a=>history_get(p,a),
        warp_zm:a=>{
            // Автопочинка: только интервал и строка cron, без задания — отвечает сразу.
            if (a?.cmd=='autofix') {
                if (index([0,5,15,30],a.minutes)<0) return bad();
                if (!p.trustedBase()) return error('readonly');
                return locked(p,()=>{
                    if (panel_mode(p,source(p))[0]!='write') return error('readonly');
                    const r=p.command([p.warpZmWorker,'autofix',a.minutes ? ''+a.minutes : 'off'],15), v=decode(r?.text);
                    return v?.ok===true ? {ok:true} : fail(v?.code ?? 'warp_zm',v?.error ?? 'Не удалось изменить автопочинку WARP.');
                },true);
            }
            if (a?.cmd=='autofix_reset') {
                if (!p.trustedBase()) return error('readonly');
                return locked(p,()=>{
                    if (panel_mode(p,source(p))[0]!='write') return error('readonly');
                    const r=p.command([p.warpZmWorker,'autofix_reset'],15), v=decode(r?.text);
                    return v?.ok===true ? {ok:true} : fail(v?.code ?? 'warp_zm',v?.error ?? 'Не удалось сбросить счётчик автопочинки WARP.');
                },true);
            }
            if (a?.cmd=='config') {
                const args=warp_zm_cfg_args(a.cfg);
                if (!args) return bad();
                if (!p.trustedBase()) return error('readonly');
                return locked(p,()=>{
                    if (panel_mode(p,source(p))[0]!='write') return error('readonly');
                    const r=p.command([p.warpZmWorker,...args],15), v=decode(r?.text);
                    return v?.ok===true ? {ok:true} : fail(v?.code ?? 'warp_zm',v?.error ?? 'Не удалось сохранить параметры WARP.');
                },true);
            }
            if (a?.cmd=='genkey') {
                if (!p.trustedBase()) return error('readonly');
                return locked(p,()=>{
                    if (panel_mode(p,source(p))[0]!='write') return error('readonly');
                    const r=p.command([p.warpZmWorker,'genkey'],55), v=decode(r?.text);
                    return v?.ok===true && type(v.priv)=='string' && type(v.peer)=='string'
                        ? {ok:true,priv:v.priv,pub:v.pub ?? '',peer:v.peer,v4:v.v4 ?? '',v6:v.v6 ?? '',source:v.source ?? ''}
                        : fail(v?.code ?? 'warp_zm',v?.error ?? 'Не удалось получить ключи WARP.');
                },true);
            }
            if (a?.cmd=='pin') {
                const c=a.cfg, ep=type(c?.endpoint)=='string' ? match(c.endpoint,/^([0-9.]+):([0-9]{1,5})$/) : null;
                const n=c?.n, colo=type(c?.colo)=='string' && match(c.colo,/^[A-Z?]{1,4}$/) ? c.colo : '';
                if (type(n)!='int' || n<1 || n>3 || !ep || !iptoarr(ep[1]) || int(ep[2])<1 || int(ep[2])>65535) return bad();
                if (!p.trustedBase()) return error('readonly');
                return locked(p,()=>{
                    if (panel_mode(p,source(p))[0]!='write') return error('readonly');
                    const r=p.command([p.warpZmWorker,'pin',''+n,ep[1],ep[2],colo],15), v=decode(r?.text);
                    return v?.ok===true ? {ok:true} : fail(v?.code ?? 'warp_zm',v?.error ?? 'Не удалось закрепить точку входа WARP.');
                },true);
            }
            const w=warp_zm_args(a); return !w ? bad() : !p.trustedBase() ? error('readonly') : locked(p,()=>panel_mode(p,source(p))[0]=='write' ? start_warp_zm_job(p,w) : error('readonly'),true); },
        subs:()=>{ const s=source(p); return s.spec ? subs(p,s.spec) : fail('no_source',s.spec_error); },
        sub_set:a=>write(spec=>sub_set(p,spec,a)), sub_refresh:a=>write((spec,rev)=>refresh(p,spec,a ?? {},rev)),
        fetch_lists:()=>write(spec=>fetch_lists(p,spec)),
        lists_source:a=>write(()=>set_lists_source(p,a ?? {})),list_view:a=>list_view(p,a ?? {}),
        // Служба управляется и на чистом роутере до первой спеки: демон без спеки ничего не меняет,
        // а первая запись теперь работает и при запущенной службе.
        engine:a=>index(['start','stop','restart'],a.action)<0 ? bad() : profile_write(()=>{
            const running=p.engine('running')===0;
            if ((a.action=='start' && running) || (a.action=='stop' && !running)) return {ok:true,running};
            return p.engine(a.action)===0 ? {ok:true,running:p.engine('running')===0} : fail('engine','Служба Steer отклонила команду.');
        })};
};
