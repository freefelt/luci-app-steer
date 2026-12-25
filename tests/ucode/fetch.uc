'use strict';
import * as fs from 'fs';
import {adapter} from 'steer_ui.platform';
import {core_fetch,gh_fetch} from 'steer_ui.core';
const dir=getenv('FIX'), file=dir+'/package', root='https://private.example/SECRET/';
const opts={curl:dir+'/curl',fetch:dir+'/uclient-fetch',wget:dir+'/wget'};
const p=adapter(opts);
function probe(path,expected) {
    const r=p.head(root+path);
    assert((r.code===0 ? int(r.text) : 0)==expected && index(sprintf('%J',r),'SECRET')<0,r);
}
assert(p.download(root+'ok',file,3) && fs.readfile(file)=='uclient-fetch');
for (let name in ['partial','empty','oversize']) assert(!p.download(root+name,file,3) && !fs.stat(file));
assert(!p.download('http://private.example/plain',file,3) && !p.download(root+'ok',file,0));
assert(p.head('http://private.example/plain').code!==0);
probe('ok',200); probe('missing',404); probe('not-found',404); probe('offline?code=404',0);
fs.writefile(opts.curl,'not executable'); fs.unlink(opts.fetch);
assert(p.download(root+'ok',file,3) && fs.readfile(file)=='wget');
probe('missing',404);
fs.unlink(opts.wget);
assert(!p.hasDownloader() && !p.download(root+'ok',file,3)); probe('ok',0);
// GitHub напрямую не отвечает — зеркала по очереди, сработавшее идёт первым дальше.
{
    const curl=dir+'/curl-gh', log=dir+'/gh.log';
    fs.writefile(curl,'#!/bin/sh\nfor a; do u=$a; done\nfor a; do [ "$p" = -o ] && f=$a; p=$a; done\necho "$u" >>"'+log+'"\ncase "$u" in https://ghfast.top/*) printf SRSmirror >"$f";; https://example.org/*) printf direct >"$f";; *) exit 7;; esac\n');
    fs.chmod(curl,0o755);
    const g=adapter({curl,ghMirrors:['https://gh-proxy.org/','https://ghfast.top/']});
    const u='https://raw.githubusercontent.com/splify2/splify2-lists/main/a.srs';
    assert(g.download(u,file,12) && fs.readfile(file)=='SRSmirror');
    assert(fs.readfile(log)==u+'\nhttps://gh-proxy.org/'+u+'\nhttps://ghfast.top/'+u+'\n',fs.readfile(log));
    fs.unlink(log); assert(g.download(u,file,12) && fs.readfile(log)=='https://ghfast.top/'+u+'\n','сработавшее зеркало — первым');
    fs.unlink(log); assert(g.download('https://example.org/x',file,5) && fs.readfile(log)=='https://example.org/x\n','не GitHub — без зеркал');
    fs.unlink(log); assert(!g.download('https://fail.example/x',file,5) && fs.readfile(log)=='https://fail.example/x\n');
}
// Как в ZM: страница вместо файла — неудача, идём дальше; 404 от GitHub — без обхода зеркал.
{
    const curl=dir+'/curl-html', log=dir+'/html.log';
    fs.writefile(curl,'#!/bin/sh\nfor a; do u=$a; done\nfor a; do [ "$p" = -o ] && f=$a; p=$a; done\necho "$u" >>"'+log+'"\ncase "$u" in https://gh-proxy.org/*) printf "<html><body>captcha" >"$f"; printf 200;; https://ghfast.top/*) printf SRS >"$f"; printf 200;; */gone.srs) printf 404; exit 22;; *) printf 000; exit 7;; esac\n');
    fs.chmod(curl,0o755);
    const g=adapter({curl,ghMirrors:['https://gh-proxy.org/','https://ghfast.top/']});
    const u='https://raw.githubusercontent.com/splify2/splify2-lists/main/a.srs';
    assert(g.download(u,file,12) && fs.readfile(file)=='SRS' && length(split(trim(fs.readfile(log)),'\n'))==3,fs.readfile(log));
    const g2=adapter({curl,ghMirrors:['https://gh-proxy.org/','https://ghfast.top/']});
    fs.unlink(log); assert(!g2.download('https://raw.githubusercontent.com/x/y/main/gone.srs',file,12) && !fs.stat(file));
    assert(fs.readfile(log)=='https://raw.githubusercontent.com/x/y/main/gone.srs\n',fs.readfile(log));
}
{
    const seed=dir+'/seed-lists'; fs.mkdir(seed); fs.mkdir(seed+'/core');
    fs.writefile(seed+'/core/a.srs','SRSseed'); fs.writefile(seed+'/core/empty.srs','');
    const s=adapter({seedLists:seed});
    assert(s.seedList('lists/core/a.srs',file) && fs.readfile(file)=='SRSseed','список из пакета');
    assert(!s.seedList('lists/core/empty.srs',file) && !s.seedList('lists/core/none.srs',file) && !s.seedList('lists/../core/a.srs',file));
}
// Подписка: Cloudflare молчит — тот же путь по IP панели; 4xx — ответ, а не повод ходить по IP.
{
    const curl=dir+'/curl-sub', log=dir+'/sub.log';
    fs.writefile(curl,'#!/bin/sh\nfor a; do u=$a; done\nfor a; do [ "$p" = -o ] && f=$a; [ "$p" = -D ] && h=$a; p=$a; done\necho "$u" >>"'+log+'"\n: >"$h"\ncase "$u" in https://192.0.2.1/sub/ok*) printf "{}" >"$f"; printf 200;; https://sub.example/sub/gone*) printf 404;; https://192.0.2.1/*) printf 404;; *) exit 28;; esac\n');
    fs.chmod(curl,0o755);
    const g=adapter({curl,subOrigins:{'sub.example':['192.0.2.1']}});
    let r=g.subGet('https://sub.example/sub/ok/x?format=json',[]);
    assert(r.status==200 && r.body=='{}' && fs.readfile(log)=='https://sub.example/sub/ok/x?format=json\nhttps://192.0.2.1/sub/ok/x?format=json\n',fs.readfile(log));
    fs.unlink(log); r=g.subGet('https://sub.example/sub/gone/x',[]);
    assert(r.status==404 && fs.readfile(log)=='https://sub.example/sub/gone/x\n','404 — без обхода');
    fs.unlink(log); r=g.subGet('https://other.example/sub/ok',[]);
    assert(r.status==0 && fs.readfile(log)=='https://other.example/sub/ok\n','чужой хост — без обхода');
}
// Обновления: GitHub и GitLab молчат — зеркала GitHub; подтверждённый 404 — без зеркал.
{
    let log=[], answer={};
    const st={ghMirrors:['https://m1.test/','https://m2.test/'],coreFetch:(u,f,v)=>{ push(log,u); return answer[u] ?? (index(u,'https://m2.test/')==0 ? 200 : 0); }};
    assert(core_fetch(st,'VERSION',file,true)==200 && length(log)==4 && log[2]=='https://m1.test/https://raw.githubusercontent.com/freefelt/steer/main/dist/VERSION',sprintf('%J',log));
    log=[]; answer={'https://raw.githubusercontent.com/freefelt/steer/main/dist/VERSION':404,'https://github.com/freefelt/steer/raw/main/dist/VERSION':404};
    assert(core_fetch(st,'VERSION',file,true)==404 && length(log)==2,'404 у обоих — без зеркал');
    log=[]; answer={}; const ui='https://raw.githubusercontent.com/freefelt/luci-app-steer/main/dist/VERSION';
    assert(gh_fetch(st,ui,file,true)==200 && join(',',log)==ui+',https://m1.test/'+ui+',https://m2.test/'+ui,sprintf('%J',log));
    log=[]; answer={[ui]:404}; assert(gh_fetch(st,ui,file,true)==404 && length(log)==1);
}
print('HTTPS downloads and private spider probes without curl: OK\n');
