'use strict';
import * as fs from 'fs';
import {p} from './core-platform.uc';
import {api} from 'steer_ui.api';
const m=api(p), f=getenv('FIX');
const put=(n,s)=>fs.writefile(f+'/'+n,s), rm=n=>fs.unlink(f+'/'+n), trace=()=>fs.readfile(f+'/trace') ?? '';
function start() { const r=m.core_install(); assert(r.ok && length(r.job)==36,r); return r.job; }
function poll(job,phase) {
    for (let i=0;i<200;i++) {
        const r=m.plugin_job({job}); assert(index(sprintf('%J',r),'SECRET')<0,r);
        if (r.state!='running' || r.phase==phase) return r;
        sleep(25);
    }
    die('core worker timed out');
}
put('release',"DISTRIB_ARCH='x86_64'\n"); put('version','2.4.1\n'); put('offline','1');
let s=m.core_status(); assert(s.ok && !s.installed && s.mgr=='apk' && s.arch=='x86_64' && !('latest' in s) && !('job' in s),s);
const cache=p.runtime+'/core-latest'; rm('offline'); put('mirror','1'); fs.unlink(cache);
s=m.core_status(); assert(s.latest=='2.4.1' && index(trace(),'github.com/freefelt/steer/raw/main/dist/VERSION')>=0,s);
rm('trace'); put('offline','1'); assert(m.core_status().latest=='2.4.1' && !trace());
const old=json(fs.readfile(cache)); old.at-=3601; fs.writefile(cache,sprintf('%J',old)); assert(!('latest' in m.core_status())); rm('offline'); rm('mirror');
for (let raw in ['2.4.1-beta','2.4.1\nBAD',' 2.4.1','2.4.1'+chr(0)+'bad']) {
    put('version',raw); rm('trace'); const r=poll(start()); assert(r.code=='version' && r.phase=='failed' && index(trace(),'.apk')<0,r);
}
put('version','2.4.1\n'); put('404','1'); rm('trace');
let r=poll(start()); assert(r.code=='unavailable' && index(r.message,'Для архитектуры x86_64 готового пакета нет')>=0,r);
assert(index(trace(),'githubusercontent.com/freefelt/steer/main/dist/steer-core-2.4.1-1_x86_64.apk')>=0 && index(trace(),'github.com/freefelt/steer/raw/main/dist/steer-core-2.4.1-1_x86_64.apk')>=0);
put('mirror','1'); assert(poll(start()).code=='download'); rm('404');
for (let mgr in ['apk','opkg']) {
    if (mgr=='opkg') rm('apk');
    put('html','1'); rm('trace'); r=poll(start()); assert(r.code=='package' && index('\n'+trace(),'\n'+mgr+' ')<0,[r,trace()]); rm('html');
    put('reject','1'); assert(poll(start()).code=='install' && index(trace(),'update')<0); rm('reject');
    rm('trace'); rm('updated'); put('deps','1'); put('hold-install','1'); put('hold-enable','1');
    // A single-UID user namespace can report uid 0 but cannot chown to nobody.
    put('probe',''); if (fs.stat(f).uid===0 && fs.chown(f+'/probe',65534,65534)) put('old-owner','1'); rm('probe');
    const job=start(); assert(start()==job && poll(job,'install').phase=='install');
    rm('hold-install'); r=poll(job,'start'); assert(r.phase=='start',[r,trace()]); // binary now exists; same live job wins
    assert(start()==job && m.core_status().job.id==job); rm('hold-enable');
    r=poll(job); assert(r.ok && r.phase=='done' && r.log_tail,r);
    assert(!fs.stat(f+'/old-owner') || (index(r.log_tail,'root:root')>=0 && fs.stat(p.base).uid===0 && fs.stat(p.coreLib).gid===0));
    s=m.core_status(); assert(s.installed && s.version=='2.4.1' && s.job.state=='done' && s.mgr==mgr,s);
    assert(m.core_install().code=='installed' && !fs.stat(p.base+'/spec.yaml'));
    const name='steer-core-2.4.1-1_x86_64.'+(mgr=='apk' ? 'apk' : 'ipk'), file=p.runtime+'/'+job+'/'+name;
    const cmd=mgr+(mgr=='apk' ? ' add --allow-untrusted ' : ' install ')+file+'\n';
    assert(length(split(trace(),cmd))==3 && length(split(trace(),mgr+' update\n'))==2 && !fs.stat(file),trace());
    assert(index(trace(),'init start')<0 && index(trace(),'init enable')>=0 && index(trace(),'steer --version')>=0);
    rm('steer');
}
print('Core install: mirrors, cache, validation, dependency retry, phases, contention and clean bootstrap: OK\n');
