'use strict';
import * as fs from 'fs';
import {p} from './update-platform.uc';
import {api} from 'steer_ui.api';
import {start_awg_job} from 'steer_ui.plugin_jobs';
const m=api(p), f=getenv('FIX');
const put=(n,s)=>fs.writefile(f+'/'+n,s), rm=n=>fs.unlink(f+'/'+n), trace=()=>fs.readfile(f+'/trace') ?? '';
const cache=(name)=>p.runtime+'/'+name+'-latest';
function expire(name) {
    const path=cache(name), old=json(fs.readfile(path));
    old.at-=3601; fs.writefile(path,sprintf('%J',old));
}
function start(target) {
    const r=m.update_run({target}); assert(r.ok && length(r.job)==36,r); return r.job;
}
function poll(job,step) {
    for (let i=0;i<200;i++) {
        const r=m.plugin_job({job});
        assert(!match(sprintf('%J',r),/SECRET|private\.example|5678/),r);
        if (r.state!='running' || (step!=null && r.step==step)) return r;
        sleep(25);
    }
    die('update worker timed out');
}
function wait_restart(job) {
    for (let i=0;i<140;i++) {
        if (index(fs.readfile(f+'/restarted') ?? '',job)>=0) return;
        sleep(25);
    }
    die('delayed restart did not see a successful committed receipt');
}

put('release',"DISTRIB_ARCH='x86_64'\n"); put('core-latest','2.10.0\n'); put('core-installed','2.9.9\n');
put('ui-latest','0.1.0-r10\r\n'); put('ui-installed','0.1.0-r9\n'); put('ui-state','installed\n');
put('mirror','1');
let s=m.update_status();
assert(s.ok && !s.core.installed && s.core.version===null && s.core.latest=='2.10.0' && !s.core.available &&
    s.ui.version=='0.1.0-r9' && s.ui.latest=='0.1.0-r10' && s.ui.available && s.job===null,s);
assert(index(trace(),'github.com/freefelt/steer/raw/main/dist/VERSION')>=0 &&
    index(trace(),'githubusercontent.com/freefelt/luci-app-steer/main/dist/VERSION')>=0);
assert(m.update_run({target:'core'}).code=='not_installed');
for (let t in ['', 'CORE', '../ui', 'ui\n', 'ui'+chr(0), null, []]) assert(m.update_run({target:t}).code=='invalid_args');
rm('trace'); put('offline','1'); expire('ui');
s=m.update_status(); assert(s.core.latest=='2.10.0' && s.ui.latest===null && !s.ui.available &&
    index(trace(),'/main/dist/VERSION')>=0 && index(trace(),'freefelt/luci-app-steer')<0,s);
rm('trace'); assert(m.update_status().ui.latest===null && index(trace(),'/VERSION')<0);
rm('offline');
for (let bad in ['0.1.0-10', ' 0.1.0-r10', '0.1.0-r10\nBAD', '0.1.0-r10'+chr(0), '0.1.0-r10\n\n']) {
    rm('trace'); put('ui-latest',bad); expire('ui'); assert(m.update_status().ui.latest===null,bad);
}
rm('trace'); put('ui-latest','0.1.0-r10\n'); expire('ui');
assert(m.update_status().ui.available);

put('hold-core-install','1');
const install=m.core_install(); assert(install.ok,install);
assert(m.update_run({target:'ui'}).code=='busy' && m.update_status().job===null);
rm('hold-core-install'); assert(poll(install.job).state=='failed');
assert(fs.symlink(f+'/fake',p.cli));
s=m.update_status(); assert(s.core.installed && s.core.version=='2.9.9' && s.core.available,s);
put('core-installed','2.10.0\n'); rm('trace');
let r=poll(start('core')); assert(r.code=='no_update' && r.step=='download' && index(trace(),'.apk')<0,r);
put('core-installed','2.9.9\n');
for (let item in [['missing','unavailable'],['html','package'],['reject','install'],['keep-old','verify']]) {
    const flag=item[0], code=item[1];
    // Both mirrors must confirm 404 for an unavailable package.
    rm('mirror'); put(flag,'1'); rm('trace');
    r=poll(start('core')); assert(r.code==code,[r,trace()]);
    assert(flag!='reject' || index(trace(),'apk update')<0);
    rm(flag);
}
put('mirror','1');
assert(fs.mkdir(p.base,448));
const lock=p.lock(0); assert(lock && m.update_run({target:'core'}).code=='busy'); lock.close();
for (let mgr in ['apk','opkg']) {
    if (mgr=='opkg') {
        rm('apk'); put('ui-installed','0.1.0-9\n'); put('ui-state','config-files\n');
        s=m.update_status(); assert(s.ui.version===null && !s.ui.available,s);
        put('ui-state','installed\n'); s=m.update_status(); assert(s.ui.version=='0.1.0-r9' && s.ui.available,s);
    }
    put('core-installed','2.9.9\n'); rm('trace'); rm('updated'); put('deps','1');
    put('hold-install','1'); put('hold-plugins','1'); put('plugin-failure','1');
    const job=start('core');
    try {
        r=poll(job,'install'); assert(r.state=='running' && r.step=='install',r);
        s=m.update_status(); assert(s.job.id==job && s.job.state=='running' && s.job.step=='install',s);
        assert(start('core')==job && m.update_run({target:'ui'}).code=='busy' &&
            m.core_install().code=='busy' && start_awg_job(p).code=='busy');
        rm('hold-install'); r=poll(job,'plugins'); assert(r.state=='running' && r.step=='plugins',r);
    } catch (e) { rm('hold-install'); rm('hold-plugins'); die(e.message); }
    rm('hold-plugins'); r=poll(job);
    assert(r.ok && r.state=='done' && r.step=='verify' && index(r.message,'Предупреждение')>=0,r);
    assert(r.plugin_code=='plugin.lib_abi_breaks' && r.action=='plugin_migrate' && index(r.message,'steer plugin migrate')>=0,r);
    const corefile=p.runtime+'/'+job+'/steer-core-2.10.0-1_x86_64.'+(mgr=='apk' ? 'apk' : 'ipk');
    const command=mgr+(mgr=='apk' ? ' add --allow-untrusted ' : ' install ');
    assert(length(split(trace(),command+corefile+'\n'))==3 && !fs.stat(corefile) &&
        index(trace(),'github.com/freefelt/steer/raw/main/dist/steer-core-2.10.0-1_x86_64.')>=0 &&
        index(trace(),mgr+' update\n')>=0 && index(trace(),'steer plugin update --json\n')>=0,trace());
    rm('plugin-failure'); rm('deps');
    s=m.update_status(); assert(s.core.version=='2.10.0' && !s.core.available && s.job.state=='done',s);
    // Служба работала до обновления: упала и не поднялась — «done» с предупреждением; поднялась после restart — без него.
    put('engine-up','1'); put('engine-dies','1'); put('core-installed','2.9.9\n'); rm('engine-log');
    rm('trace'); r=poll(start('core')); assert(r.state=='done' && index(r.message,'не запустилась')>=0 && index(fs.readfile(f+'/engine-log'),'restart')>=0,[r,trace()]);
    put('engine-up','1'); put('engine-revives','1'); put('core-installed','2.9.9\n');
    rm('trace'); r=poll(start('core')); assert(r.state=='done' && index(r.message,'не запустилась')<0,[r,trace()]);
    rm('engine-up'); rm('engine-dies'); rm('engine-revives'); rm('engine-log');
    assert(s.job.plugin_code=='plugin.lib_abi_breaks' && s.job.action=='plugin_migrate',s);
    if (mgr=='opkg') { assert(fs.unlink(p.base+'/steer-ui.lock') && fs.rmdir(p.base)); }

    put('wrong','1'); rm('trace'); r=poll(start('ui')); rm('wrong');
    assert(r.code=='package' && index(trace(),command)<0,[r,trace()]);
    if (mgr=='apk') {
        rm('trace'); put('wrong-version','1'); r=poll(start('ui')); rm('wrong-version'); assert(r.code=='package',r);
    }
    rm('trace'); put('reject','1'); r=poll(start('ui')); rm('reject'); assert(r.code=='install',[r,trace()]);
    // Сверка с SHA256SUMS: чужая сумма — отказ; пакет из зеркала без списка — отказ; список не через зеркало.
    put('sums','0000000000000000000000000000000000000000000000000000000000000000  '+(mgr=='apk' ? 'luci-app-steer-0.1.0-r10.apk' : 'luci-app-steer_0.1.0-r10_all.ipk')+'\n');
    rm('trace'); r=poll(start('ui')); assert(r.code=='checksum' && index(trace(),command)<0,[r,trace()]);
    rm('sums'); put('ui-via-mirror','1'); rm('trace'); r=poll(start('ui'));
    assert(r.code=='checksum' && index(trace(),'https://mirror.test/https://raw.githubusercontent.com/freefelt/luci-app-steer/main/dist/luci-app-steer')>=0 &&
        index(trace(),'https://mirror.test/https://raw.githubusercontent.com/freefelt/luci-app-steer/main/dist/SHA256SUMS')<0 && index(trace(),command)<0,[r,trace()]);
    rm('ui-via-mirror'); put('sums','good');
    rm('trace'); rm('restarted');
    const ui=start('ui'); r=poll(ui);
    const uiname=mgr=='apk' ? 'luci-app-steer-0.1.0-r10.apk' : 'luci-app-steer_0.1.0-r10_all.ipk', uifile=p.runtime+'/'+ui+'/'+uiname;
    assert(r.ok && r.state=='done' && r.step=='install' && !fs.stat(f+'/restarted') && !fs.stat(uifile),[r,trace()]);
    assert(index(trace(),command+uifile+'\n')>=0 && index(trace(),'githubusercontent.com/freefelt/luci-app-steer/main/dist/'+uiname)>=0 &&
        index(trace(),'steer plugin update')<0,trace());
    wait_restart(ui);
    assert(fs.readfile(f+'/restarted')==ui+'\n');
    s=m.update_status(); assert(s.ui.version=='0.1.0-r10' && !s.ui.available && s.job.id==ui,s);
    assert(index(trace(),'freefelt/luci-app-steer/main/dist/SHA256SUMS')>=0,trace()); rm('sums');
    rm('trace'); r=poll(start('ui')); assert(r.code=='no_update' && index(trace(),command)<0,r);
}

for (let name in ['core','ui']) {
    const path=cache(name), old=json(fs.readfile(path));
    old.at=time()-60; assert(fs.writefile(path,sprintf('%J',old)));
}
put('core-latest','2.11.0\n'); put('ui-latest','0.1.0-r11\n');
rm('trace'); s=m.update_status();
assert(s.core.latest=='2.10.0' && s.ui.latest=='0.1.0-r10' && index(trace(),'/VERSION')<0,[s,trace()]);
s=m.update_status({force:true});
assert(s.core.latest=='2.11.0' && s.ui.latest=='0.1.0-r11' &&
    index(trace(),'/dist/VERSION')>=0 && index(trace(),'/main/dist/VERSION')>=0,[s,trace()]);
put('core-latest','2.12.0\n'); put('ui-latest','0.1.0-r12\n');
rm('trace'); s=m.update_status({force:true});
assert(s.core.latest=='2.11.0' && s.ui.latest=='0.1.0-r11' && index(trace(),'/VERSION')<0,[s,trace()]);
print('Updates: versions and independent caches (including force), shared jobs, apk/ipk checks, plugin warning and delayed rpcd restart: OK\n');
