'use strict';
import * as fs from 'fs';
import {decode,fail,local_text,release_field} from 'steer_ui.platform';
import {private_dir,trusted_dir} from 'steer_ui.plugin_catalog';
import {active_job,job_lock,last_job,launch_core_job,plugin_job} from 'steer_ui.plugin_jobs';
import {coexist} from 'steer_ui.read';

const mirrors=['https://raw.githubusercontent.com/freefelt/steer/main/dist/','https://github.com/freefelt/steer/raw/main/dist/'];
export function arch(p) {
    return release_field(p,'DISTRIB_ARCH');
};
export function has_core(p) { return fs.stat(p.cli)?.type=='file' && fs.access(p.cli,'x'); };
export function core_version(p) {
    if (!has_core(p)) return null;
    const r=p.command([p.cli,'version','--json']);
    return r.code===0 ? decode(r.text)?.core : null;
};
// Зеркала GitHub (как в Zapret Manager): когда ни GitHub, ни GitLab не ответили. Подтверждённый 404
// зеркалами не перепроверяется; пакет потом сверяется с версией и форматом.
// via (необязательно): via.mirror=true, если файл пришёл через стороннее зеркало — такой пакет
// ставится только после сверки с SHA256SUMS из первоисточника (verify_sum).
export function gh_fetch(p,url,file,version,via) {
    const status=p.coreFetch(url,file,version);
    if (status!=0) return status;
    for (let m in (p.ghMirrors ?? [])) if (p.coreFetch(m+url,file,version)==200) { if (via) via.mirror=true; return 200; }
    return 0;
};
export function core_fetch(p,name,file,version,via) {
    let missing=true;
    for (let base in mirrors) {
        const status=p.coreFetch(base+name,file,version);
        if (status==200) return status;
        if (status!=404) missing=false;
    }
    if (missing) return 404;
    for (let m in (p.ghMirrors ?? [])) if (p.coreFetch(m+mirrors[0]+name,file,version)==200) { if (via) via.mirror=true; return 200; }
    return 0;
};
export const core_sums=()=>map(mirrors,m=>m+'SHA256SUMS');
/* Сверка пакета с SHA256SUMS выпуска. Список берётся только из первоисточников (GitHub, GitLab), не через
   зеркала: зеркало видит адрес и могло бы подменить и пакет, и список. Нет списка — пакет из первоисточника
   ставится (его защищает TLS), пришедший через зеркало — нет. Есть список — строка для файла обязательна. */
export function verify_sum(p,sums,name,file,mirrored,label) {
    let text=null;
    for (let url in sums) {
        const tmp=file+'.sums';
        if (p.coreFetch(url,tmp,true)==200) text=local_text(tmp,4096);
        fs.unlink(tmp);
        if (text!=null) break;
    }
    if (text==null)
        return mirrored ? fail('checksum',label+' скачан через стороннее зеркало GitHub, а сверить его не с чем: '+
            'список SHA256SUMS с GitHub и GitLab недоступен. Пакет не установлен; повторите, когда GitHub или GitLab откроются.') : null;
    let want=null;
    for (let line in split(replace(text,/\r/g,''),'\n')) {
        const m=match(line,/^([0-9a-f]{64}) [ *](.+)$/);
        if (m && m[2]===name) { want=m[1]; break; }
    }
    if (!want) return mirrored ? fail('checksum','В SHA256SUMS выпуска нет '+name+': пакет из зеркала не установлен.') : null;
    return p.sha(file)==='sha256:'+want ? null : fail('checksum','Контрольная сумма '+label+' не совпала с SHA256SUMS выпуска: пакет повреждён или подменён, он не установлен.');
};
export function core_release(p,tmp) {
    const status=core_fetch(p,'VERSION',tmp,true), raw=local_text(tmp,128);
    fs.unlink(tmp);
    if (status!=200) return fail('download','Не удалось скачать версию steer-core. Проверьте подключение к сети.');
    const m=raw && index(raw,chr(0))<0 && match(raw,/^([0-9]+\.[0-9]+\.[0-9]+(?:\.[0-9]+)*)(\r?\n)?$/);
    return m && m[0]===raw ? {ok:true,version:m[1]} : fail('version','Некорректный номер версии steer-core в репозитории.');
};
export function cached_release(p,key,release,force) {
    if (!private_dir(p,p.runtime)) return null;
    const path=p.runtime+'/'+key, cache=decode(local_text(path,512)), now=time();
    if (cache && now>=cache.at && now-cache.at<(force ? 15 : 3600)) return cache.version;
    const tmp=p.temp(p.runtime); if (!tmp) return null;
    const v=release(p,tmp).version;
    // Use a fresh private tempfile for atomic publication, including a negative result.
    const next=p.temp(p.runtime);
    if (next && !(fs.writefile(next,sprintf('%J',{at:time(),version:v})) && fs.rename(next,path))) fs.unlink(next);
    return v;
};
export function latest(p,force) { return cached_release(p,'core-latest',core_release,force); };
export function core_status(p) {
    const installed=has_core(p), version=core_version(p);
    const v=latest(p), id=last_job(p,'core_install'), r=id ? plugin_job(p,{job:id}) : null;
    return {ok:true,installed,arch:arch(p),mgr:fs.stat(p.apk) ? 'apk' : 'opkg',...(version ? {version} : {}),...(v ? {latest:v} : {}),
        ...(r?.state ? {job:{id,state:r.state,phase:r.phase ?? r.state,message:r.message}} : {})};
};
function begin(p) {
    const active=active_job(p);
    if (active?.op=='core_install') return {ok:true,job:active.job};
    if (active) return active.error ?? fail('busy','Другая запись ещё выполняется.');
    if (has_core(p)) return fail('installed','Ядро steer уже установлено.');
    const shared=coexist(p); if (shared) return fail('readonly',shared[1]);
    return launch_core_job(p);
}
export function core_install(p) {
    // /etc/steer need not exist yet. Serialize publication outside the package's tree.
    return job_lock(p,()=>begin(p));
};
export function valid_package(p,file,apk) {
    if (apk) return fs.readfile(file,3)=='ADB';
    const r=p.command(['/bin/tar','-tzf',file],30);
    const files=map(split(r.text ?? '','\n'),name=>replace(name,/^\.\//,''));
    return r.code===0 && index(files,'control.tar.gz')>=0 && index(files,'data.tar.gz')>=0;
};
/* Последние строки вывода apk/opkg — в журнал задания и в текст ошибки: без них «не удалось» не объяснить. */
export function pm_tail(text,n) {
    // Адреса репозиториев могут нести ключ или закрытый хост: адрес целиком заменяется словом.
    const clean=l=>replace(replace(l,/[[:cntrl:]]/g,''),/[a-zA-Z][a-zA-Z0-9+.-]*:\/\/[^[:space:]]*/g,'<адрес>');
    const lines=filter(map(split(text ?? '','\n'),l=>trim(clean(l))),l=>length(l)>0);
    return join('\n',map(slice(lines,-(n ?? 4)),l=>substr(l,0,240)));
};
export function install_package(p,mgr,apk,file,label,step) {
    step('install','Установка пакета '+label+'…');
    const args=[mgr,...(apk ? ['add','--allow-untrusted'] : ['install']),file];
    let r=p.packageInstall(args);
    if (r.code!==0 && match(lc(r.text ?? ''),/cannot satisfy|unresolved dependenc|cannot find dependency|no such package|required by:|unsatisfiable constraints/)) {
        step('install','Обновление индекса для установки зависимостей…');
        if (p.command([mgr,'update'],90,true).code!==0) return fail('index','Не удалось обновить индекс пакетов для установки зависимостей.');
        r=p.packageInstall(args);
    }
    if (r.code!==0) { const t=pm_tail(r.text); return fail('install','Пакетный менеджер отклонил '+label+'. Проверьте зависимости и свободное место.'+(t ? '\n'+t : '')); }
    fs.unlink(file); // The supervisor also removes partial downloads and failed installs.
    return null;
};
export function install_worker(p,dir) {
    if (!trusted_dir(p,dir)) return fail('jobs_io','Недоступен закрытый каталог задания.');
    if (has_core(p)) return fail('installed','Ядро steer уже установлено.');
    const a=arch(p), apk=!!fs.stat(p.apk), mgr=apk ? p.apk : p.opkg;
    if (!fs.access(mgr,'x')) return fail('manager','Не найден пакетный менеджер OpenWrt.');
    if (!a) return fail('arch','Не удалось определить архитектуру OpenWrt.');
    const step=(phase,message)=>fs.writefile(dir+'/step',sprintf('%J',{phase,message}));
    step('download','Скачивание steer-core…');
    const v=core_release(p,dir+'/VERSION'); if (!v.ok) return v;
    const name='steer-core-'+v.version+'-1_'+a+(apk ? '.apk' : '.ipk'), file=dir+'/'+name;
    const via={}, status=core_fetch(p,name,file,false,via);
    if (status==404) return fail('unavailable','Для архитектуры '+a+' готового пакета нет.');
    if (status!=200) return fail('download','Не удалось скачать steer-core. Проверьте сеть и свободное место.');
    if (!valid_package(p,file,apk)) return fail('package','Скачанный файл не является пакетом steer-core нужного формата.');
    const bad=verify_sum(p,core_sums(),name,file,via.mirror,'steer-core'); if (bad) return bad;
    const failed=install_package(p,mgr,apk,file,'steer-core',step); if (failed) return failed;
    let note='';
    for (let path in [p.base,p.coreLib]) {
        const st=fs.lstat(path); if (!st) continue;
        if (st.type!='directory' || fs.realpath(path)!=path) return fail('owner','Небезопасный путь к каталогу установленного ядра.');
        if (st.uid!==0 || st.gid!==0) {
            if (p.command(['/bin/chown','-Rh','root:root',path],30,true).code!==0) return fail('owner','Не удалось исправить владельца файлов steer-core.');
            note+=' Исправлен владелец '+path+' (root:root).';
        }
    }
    step('start','Включение автозапуска steer без запуска службы.'+note);
    if (p.engine('enable')!==0) return fail('enable','Не удалось включить автозапуск steer.'+note);
    const check=has_core(p) ? p.exec(['--version']) : null;
    if (check?.code!==0 || !trim(check.text ?? '')) return fail('verify','Установленное ядро steer не отвечает на проверку версии.'+note);
    return {ok:true,message:'Ядро steer установлено.'+note};
};
