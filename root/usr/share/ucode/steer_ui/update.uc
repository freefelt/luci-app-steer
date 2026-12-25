'use strict';
import * as fs from 'fs';
import {decode,fail,local_text,version_cmp} from 'steer_ui.platform';
import {arch,has_core,core_version,core_fetch,gh_fetch,core_release,latest,cached_release,valid_package,install_package,verify_sum,core_sums} from 'steer_ui.core';
import {job_lock,job_conflict,last_job,launch_update_job,plugin_job,migration_hint} from 'steer_ui.plugin_jobs';
import {trusted_dir} from 'steer_ui.plugin_catalog';
import {coexist} from 'steer_ui.read';

const uiDist='https://raw.githubusercontent.com/freefelt/luci-app-steer/main/dist/', uiName='luci-app-steer';
const valid_target=t=>t==='core' || t==='ui';
const invalid_target=()=>fail('invalid_args','Укажите, что обновить: ядро или панель.');
function version(s,kind) {
    if (type(s)!='string' || length(s)>128 || index(s,chr(0))>=0) return null;
    const m=match(s,kind=='core' ? /^([0-9]+\.[0-9]+\.[0-9]+(?:ka[0-9]+)?)$/ :
        kind=='opkg' ? /^([0-9]+\.[0-9]+\.[0-9]+)-r?([0-9]+)$/ : /^([0-9]+\.[0-9]+\.[0-9]+)-r([0-9]+)$/);
    return m?.[0]===s ? m[1]+(kind=='core' ? '' : '-r'+m[2]) : null;
}
const compare=version_cmp;
function field(text,name) {
    const prefix=name+':';
    const lines=filter(split(text,'\n'),s=>index(s,prefix)===0);
    return length(lines)==1 ? trim(substr(lines[0],length(prefix))) : null;
}
function ui_version(p,apk) {
    const r=p.command(apk ? [p.apk,'--no-network','--repositories-file','/dev/null','list','-I',uiName] :
        [p.opkg,'status',uiName]);
    if (r.code!==0 || !r.text) return null;
    if (apk) {
        const m=match(r.text,/(^|\n)luci-app-steer-([0-9]+\.[0-9]+\.[0-9]+-r[0-9]+)([ \t]|\r?\n|$)/);
        return version(m?.[2],'ui');
    }
    for (let block in split(replace(r.text,/\r\n/g,'\n'),/\n[ \t]*\n/))
        if (field(block,'Package')===uiName && split(field(block,'Status') ?? '',/[ \t]+/)[2]==='installed')
            return version(field(block,'Version'),'opkg');
    return null;
}
function ui_release(p,tmp) {
    const status=gh_fetch(p,uiDist+'VERSION',tmp,true), raw=local_text(tmp,128);
    fs.unlink(tmp);
    if (status!=200) return fail('download','Не удалось скачать версию панели. Проверьте подключение к сети.');
    const m=raw && index(raw,chr(0))<0 && match(raw,/^([0-9]+\.[0-9]+\.[0-9]+-r[0-9]+)(\r?\n)?$/);
    return m && m[0]===raw ? {ok:true,version:m[1]} : fail('version','Некорректный номер версии панели в репозитории.');
}
function available(cur,next) { return !!(cur && next && compare(next,cur)>0); }
// Цель задания (core/ui) из его request — чтобы открытая заново панель продолжила показывать прогресс у своей пилюли.
function update_target(p,id) {
    const t=decode(local_text(p.runtime+'/'+id+'/request',256))?.id;
    return t=='core' || t=='ui' ? t : null;
}
export function update_status(p,a) {
    const installed=has_core(p), cv=version(core_version(p),'core'), uv=ui_version(p,!!fs.stat(p.apk));
    const force=a?.force===true;
    const cl=version(latest(p,force),'core'), ul=version(cached_release(p,'ui-latest',ui_release,force),'ui');
    const id=last_job(p,'update_run'), r=id ? plugin_job(p,{job:id}) : null;
    return {ok:true,
        core:{installed,version:cv,latest:cl,available:installed && available(cv,cl)},
        ui:{version:uv,latest:ul,available:available(uv,ul)},
        job:r?.state ? {id,target:update_target(p,id),state:r.state,step:r.step,message:r.message,...migration_hint(r)} : null};
};
export function update_run(p,a) {
    const target=a?.target;
    if (!valid_target(target)) return invalid_target();
    const begin=()=>job_lock(p,()=>job_conflict(p,'update_run',target) ??
        (target=='core' && !has_core(p) ? fail('not_installed','Ядро steer не установлено.') : launch_update_job(p,target)));
    // A standalone panel can update before /etc/steer is created. If it exists,
    // publish under the panel write lock as well as the shared job launch lock.
    if (!fs.lstat(p.base)) return begin();
    if (!p.trustedBase()) return fail('readonly','Не удалось подтвердить безопасность каталога Steer.');
    const lock=p.lock(0);
    if (!lock) return fail('busy','Другая запись ещё выполняется.');
    let r; try { r=begin(); } catch (_) { r=fail('jobs_io','Не удалось запустить задание.'); }
    lock.close(); return r;
};
function valid_ui_package(p,file,apk,want) {
    if (!valid_package(p,file,apk)) return false;
    if (apk) {
        const r=p.command([p.apk,'adbdump','--format','json',file],30);
        const info=r.code===0 ? decode(r.text)?.info : null;
        return info?.name===uiName && info.version===want && info.arch==='noarch';
    }
    const marker=p.command(['/bin/tar','-xOzf',file,'./debian-binary'],30);
    const r=marker.code===0 && marker.text==='2.0\n' ? p.ipkControl(file) : null;
    const text=r?.code===0 ? r.text : null;
    return !!text && field(text,'Package')===uiName && version(field(text,'Version'),'opkg')===want &&
        field(text,'Architecture')==='all';
}
export function update_worker(p,target,dir) {
    if (!valid_target(target)) return invalid_target();
    if (!trusted_dir(p,dir)) return fail('jobs_io','Недоступен закрытый каталог задания.');
    const step=(step,message)=>{
        if (!fs.writefile(dir+'/step-next',sprintf('%J',{step,message})) || !fs.rename(dir+'/step-next',dir+'/step')) die('step');
    };
    const core=target=='core', apk=!!fs.stat(p.apk), mgr=apk ? p.apk : p.opkg, label=core ? 'steer-core' : uiName;
    if (!fs.access(mgr,'x')) return fail('manager','Не найден пакетный менеджер OpenWrt.');
    if (core && !has_core(p)) return fail('not_installed','Ядро steer не установлено.');
    const cur=core ? version(core_version(p),'core') : ui_version(p,apk);
    if (!cur) return fail('version','Не удалось определить установленную версию '+label+'.');
    const a=core ? arch(p) : null;
    if (core && !a) return fail('arch','Не удалось определить архитектуру OpenWrt.');
    if (core) {
        const shared=coexist(p); if (shared) return fail('readonly',shared[1]);
    }
    step('download','Проверка версии и скачивание '+label+'…');
    const next=(core ? core_release : ui_release)(p,dir+'/VERSION');
    if (!next.ok) return next;
    const v=next.version;
    if (!available(cur,v)) return fail('no_update','Более новой версии '+label+' нет.');
    const name=core ? 'steer-core-'+v+'-1_'+a+(apk ? '.apk' : '.ipk') :
        (apk ? uiName+'-'+v+'.apk' : uiName+'_'+v+'_all.ipk');
    const via={}, file=dir+'/'+name, status=core ? core_fetch(p,name,file,false,via) : gh_fetch(p,uiDist+name,file,false,via);
    if (status==404) return fail('unavailable','Готовый пакет '+label+' не найден.');
    if (status!=200) return fail('download','Не удалось скачать '+label+'. Проверьте сеть и свободное место.');
    if (!(core ? valid_package(p,file,apk) : valid_ui_package(p,file,apk,v)))
        return fail('package','Скачанный файл не является пакетом '+label+' нужного формата и версии.');
    step('verify','Сверка контрольной суммы '+label+'…');
    const bad=verify_sum(p,core ? core_sums() : [uiDist+'SHA256SUMS'],name,file,via.mirror,label); if (bad) return bad;
    // Служба, работавшая до обновления, должна работать и после — иначе маршрутизация стоит.
    const was=core && p.engine('running')===0;
    const failed=install_package(p,mgr,apk,file,label,step); if (failed) return failed;
    // The supervisor publishes the receipt before scheduling rpcd restart.
    if (!core) return {ok:true,message:'Панель SteerKA обновлена. Служба rpcd будет перезапущена.'};
    step('plugins','Обновление плагинов ядра steer…');
    const plugins=p.command([p.cli,'plugin','update','--json'],90), info=decode(plugins.text);
    const hint=migration_hint(info);
    const note=hint.action ? ' Предупреждение: несовместимый ABI библиотеки. Выполните steer plugin migrate.' :
        plugins.code===0 && info?.ok!==false ? '' : ' Предупреждение: не удалось обновить плагины steer.';
    step('verify','Проверка версии ядра steer…');
    const actual=version(core_version(p),'core');
    if (!actual || compare(actual,v)!==0) return {...fail('verify','Ядро steer не подтвердило установленную версию.'+note),...hint};
    let down='';
    if (was) {
        step('verify','Проверка службы steer после обновления…');
        let up=false;
        for (let i=0;i<5 && !up;i++) { up=p.engine('running')===0; if (!up) sleep(p.engineSettleMs ?? 1000); }
        if (!up) { p.engine('restart'); up=p.engine('running')===0; }
        if (!up) down=' Внимание: служба steer не запустилась после обновления — запустите её в настройках и проверьте журнал (logread -e steer).';
    }
    return {ok:true,message:'Ядро steer обновлено.'+note+down,...hint};
};
