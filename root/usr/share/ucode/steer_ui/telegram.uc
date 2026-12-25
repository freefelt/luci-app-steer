'use strict';
// Telegram-уведомления: настройки живут локально на каждом роутере в /etc/steer-ui/telegram.json.
// Токен бота — секрет: наружу (в панель) уходит только признак token_set, в журнал и сообщения он не пишется.
import * as fs from 'fs';
import {decode,local_text,fail} from 'steer_ui.platform';
import {replace_file} from 'steer_ui.files';
import {push_targets} from 'steer_ui.remote';

const FILE='telegram.json';
const KEYS={core:true,core_up:true,down:true,up:true,switch:true,error:true,update:true,boot:true};
const TOKEN=/^[0-9]{5,}:[A-Za-z0-9_-]{20,}$/;
const CHAT=/^-?[0-9]{1,20}$/;
function dir(p) { return p.uiState ?? '/etc/steer-ui'; };
function file(p) { return dir(p)+'/'+FILE; };
function load(p) { const v=decode(local_text(file(p),65536)); return type(v)=='object' ? v : {}; };
function save(p,v) {
    const d=dir(p); if (!fs.lstat(d)) fs.mkdir(d,448);
    return replace_file(d+'/.telegram.json.tmp',file(p),sprintf('%J\n',v));
};
function events(c) {
    const e=type(c?.events)=='object' ? c.events : {};
    const out={};
    for (let k in keys(KEYS)) { out[k]=e[k]!==false; }
    return out;
};
export function telegram_enabled(p) {
    const c=load(p);
    return c.enabled===true && type(c.token)=='string' && !!match(c.token,TOKEN) &&
        type(c.chat)=='string' && !!match(c.chat,CHAT);
};
export function telegram_events(p) { return events(load(p)); };
export function telegram_get(p) {
    const c=load(p);
    return {ok:true,enabled:c.enabled===true,chat:type(c.chat)=='string' ? c.chat : '',
        name:type(c.name)=='string' ? c.name : '',token_set:type(c.token)=='string' && !!match(c.token,TOKEN),
        events:events(c)};
};
function send(p,c,text) {
    const r=p.post('https://api.telegram.org/bot'+c.token+'/sendMessage',
        sprintf('%J',{chat_id:c.chat,text,disable_web_page_preview:true}));
    const body=decode(r?.body);
    return r?.status==200 && body?.ok===true;
};
export function telegram_set(p,a) {
    if (type(a)!='object') return fail('invalid_args','Проверьте параметры Telegram.');
    const old=load(p), c={...old};
    if ('enabled' in a) c.enabled=a.enabled===true;
    if (type(a.chat)=='string') c.chat=trim(a.chat);
    if (type(a.name)=='string') c.name=substr(trim(a.name),0,64);
    if (type(a.token)=='string' && length(a.token)) c.token=trim(a.token);
    if (type(a.events)=='object') {
        const e={};
        for (let k in keys(KEYS)) { e[k]=a.events[k]!==false; }
        c.events=e;
    }
    if (c.chat!='' && !match(c.chat,CHAT)) return fail('invalid_args','Chat ID должен быть числом, например -1001234567890.');
    if (type(c.token)=='string' && c.token!='' && !match(c.token,TOKEN)) return fail('invalid_args','Токен Telegram-бота имеет вид 123456789:AA...');
    if (c.enabled===true && (!type(c.token) || !match(c.token,TOKEN) || !type(c.chat) || !match(c.chat,CHAT)))
        return fail('invalid_args','Для включения уведомлений нужны токен бота и Chat ID.');
    if (!save(p,c)) return fail('io','Не удалось сохранить настройки Telegram.');
    if (p.notifyCron) p.notifyCron(length(push_targets(p))>0);
    if (p.command) p.command(['/etc/init.d/steer-ui-telegram','restart'],10,true);
    return telegram_get(p);
};
export function telegram_test(p) {
    const c=load(p);
    if (!type(c.token) || !match(c.token,TOKEN) || !type(c.chat) || !match(c.chat,CHAT))
        return fail('telegram','Сначала укажите токен бота и Chat ID.');
    const ok=send(p,c,'🔔 Steer: тестовое сообщение от '+(c.name || 'роутера'));
    return ok ? {ok:true} : fail('telegram','Telegram не принял сообщение. Проверьте токен, Chat ID и доступ роутера к api.telegram.org.');
};
export function telegram_send(p,text) {
    const c=load(p);
    if (c.enabled!==true || !type(c.token) || !match(c.token,TOKEN) || !type(c.chat) || !match(c.chat,CHAT)) return false;
    return send(p,c,text);
};
