'use strict';
// Push-уведомления привязанным устройствам: раз в 5 минут (cron) роутер смотрит на ядро, выходы и
// обновления и при перемене шлёт событие ретранслятору входа (/api/push). В событии только вид и
// число — без имён выходов, адресов и версий; подпись роутера телефон берёт из своей записи.
import * as fs from 'fs';
import {decode,local_text} from 'steer_ui.platform';
import {replace_file} from 'steer_ui.files';
import {push_targets,push_drop,push_url} from 'steer_ui.remote';
import {update_status} from 'steer_ui.update';
import {telegram_enabled,telegram_events,telegram_get,telegram_send} from 'steer_ui.telegram';

const UPDATE_EVERY=6*3600, DOWN_TICKS=2;

function state_file(p) { return p.remoteDir+'/notify.json'; }
function load_state(p) { const v=decode(local_text(state_file(p),65536)); return type(v)=='object' ? v : {}; }
function save_state(p,v) {
    if (!fs.lstat(p.remoteDir)) fs.mkdir(p.remoteDir,448);
    return replace_file(p.remoteDir+'/.notify.json.tmp',state_file(p),sprintf('%J\n',v));
}

// Что сейчас: ядро (null — не установлено или выключено), выходы без связи.
function uptime_sec() {
    const s=trim(fs.readfile('/proc/uptime',64) ?? '');
    const n=split(s,' ')[0] ?? '';
    return int(n) || 0;
}
export function observe(p) {
    const enabled=p.engine('enabled')===0, running=p.engine('running')===0;
    let down=null;
    if (running) {
        const v=p.ctl('status'), s=decode(v?.stdout);
        if (v?.code===0 && type(s?.outputs)=='object') {
            down=[];
            for (let name in keys(s.outputs)) if (type(s.outputs[name])=='object' && s.outputs[name].up===false) push(down,name);
            down=sort(down);
        }
    }
    return {core:enabled ? running : null,down,uptime:uptime_sec()};
};

// Переход состояния → события. prev и now — {core, down, downTicks, update}.
export function events(prev,now) {
    const out=[];
    if (prev.core===true && now.core===false) push(out,{k:'core'});
    if (prev.core===false && now.core===true) push(out,{k:'core_up'});
    if (now.down!=null) {
        const n=length(now.down), was=prev.down_sent ?? 0;
        if (n>0 && now.down_ticks>=DOWN_TICKS && n!==was) push(out,{k:'down',n});
        if (n===0 && was>0) push(out,{k:'up'});
    }
    if (now.update && now.update!==prev.update_sent) push(out,{k:'update'});
    if (now.uptime && prev.uptime && now.uptime<prev.uptime) push(out,{k:'boot'});
    return out;
};

export function tick(p,opts) {
    const targets=push_targets(p);
    const tg=telegram_enabled(p);
    if (!length(targets) && !tg) return true;
    const t=opts?.now ?? time(), prev=load_state(p), seen=observe(p);
    const same=join(',',seen.down ?? [])===join(',',prev.down ?? []);
    const now={core:seen.core,down:seen.down,uptime:seen.uptime,down_ticks:seen.down && length(seen.down) ? (same ? (prev.down_ticks ?? 0)+1 : 1) : 0,
        down_sent:prev.down_sent ?? 0,update_sent:prev.update_sent ?? '',update_at:prev.update_at ?? 0,update:null};
    if (t-now.update_at>=UPDATE_EVERY || t<now.update_at) {
        const u=(opts?.update ?? update_status)(p,{});
        now.update_at=t;
        // Ключ обновления — что именно вышло: одно и то же не напоминаем.
        const parts=[];
        if (u?.core?.available) push(parts,'core:'+u.core.latest);
        if (u?.ui?.available) push(parts,'ui:'+u.ui.latest);
        now.update=length(parts) ? join(',',parts) : '';
        if (!length(parts)) now.update_sent='';
    }
    const evs=events(prev,now), url=length(targets) ? push_url(p) : '';
    if (tg) {
        const allow=telegram_events(p), name=telegram_get(p).name || 'роутер';
        for (let e in evs) {
            if (allow[e.k]===false) continue;
            let text='';
            if (e.k=='core') text='🛑 '+name+': ядро Steer остановлено';
            else if (e.k=='core_up') text='✅ '+name+': ядро Steer запущено';
            else if (e.k=='down') text='⚠️ '+name+': недоступны выходы ('+e.n+'): '+join(', ', now.down ?? []);
            else if (e.k=='up') text='✅ '+name+': выходы снова работают';
            else if (e.k=='update') text='🔄 '+name+': есть обновления: '+replace(replace(now.update,'core:','ядро '),'ui:','SteerUI ');
            else if (e.k=='boot') text='🔁 '+name+': роутер перезапущен';
            if (text) telegram_send(p,text);
        }
    }
    for (let e in evs) for (let d in targets) {
        const r=p.post(url,sprintf('%J',{sub:{endpoint:d.endpoint,keys:{p256dh:d.p256dh,auth:d.auth}},msg:{d:d.dev,...e}}));
        const body=decode(r.body);
        if (r.status==200 && body?.gone===true) push_drop(p,d.dev);
    }
    for (let e in evs) {
        if (e.k=='down') now.down_sent=e.n;
        if (e.k=='up') now.down_sent=0;
        if (e.k=='update') now.update_sent=now.update;
    }
    delete now.update;
    if (now.down==null) { now.down=prev.down; now.down_ticks=prev.down_ticks ?? 0; }
    // Пишем только при перемене: флеш роутера не трём раз в 5 минут.
    if (sprintf('%J',now)!==sprintf('%J',prev)) save_state(p,now);
    return true;
};
