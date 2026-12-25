'use strict';
// Вкладка Zapret2: разбор конфига, изолированный тест стратегий (режимы ZM), выбор победителя, автоподбор, расписание и установка.
// zapret2, nftables, nfqws2, curl и GitHub подменены; боевой конфиг и служба во время теста не должны меняться.
import * as fs from 'fs';
import * as uci from 'uci';
import {adapter} from 'steer_ui.platform';
import {api} from 'steer_ui.api';
import * as z2 from 'steer_ui.zapret2';
const f=getenv('FIX'), repo=getenv('REPO');
const conf=f+'/config/zapret2';
for (let d in ['config','state','run','bin']) fs.mkdir(f+'/'+d,448);

const CONF0=`config zapret2 'main'
	option enabled '1'

config list 'list_hosts_user_exclude'
	option path '/opt/zapret2/ipset/zapret_hosts_user_exclude.txt'

config list 'list_hosts_youtube'
	option path '/opt/zapret2/ipset/zapret_hosts_youtube.txt'

config blob 'blob_stun'
	option path '/opt/zapret2/files/fake/stun.bin'
	option enabled '0'

config strategy 'Discord_fixed'
	option enabled '1'
	option port '443'
	list protocol 'tcp'
	list hostlist 'list_hosts_discord'
	option script '--payload=tls_client_hello'

config strategy 'V_circular'
	option port '443'
	list protocol 'tcp'
	list hostlist_exclude 'list_hosts_youtube'
	option script '--payload=tls_client_hello
--lua-desync=circular:fails=2'

config strategy 'v1'
	option enabled '0'
	option port '443'
	list protocol 'tcp'
	list hostlist_exclude 'list_hosts_youtube'
	option script '--payload=tls_client_hello
--lua-desync=multisplit:pos=2:seqovl=681:seqovl_pattern=blob_stun'

config strategy 'v2'
	option enabled '0'
	option port '443'
	list protocol 'tcp'
	option script '--lua-desync=fake:blob=blob_missing'

config strategy 'broken'
	option enabled '0'
	option port '80,443'
	list protocol 'tcp'
	option script '--lua-desync=multisplit:pos=1'

config strategy 'youtube'
	option enabled '1'
	option port '443'
	list protocol 'tcp'
	list hostlist 'list_hosts_youtube'
	option script '--payload=tls_client_hello'

config strategy 'Yv02'
	option enabled '0'
	option port '443'
	list protocol 'tcp'
	list hostlist 'list_hosts_youtube'
	option script '--payload=tls_client_hello
--lua-desync=fake:blob=fake_default_tls'

config strategy 'quic'
	option enabled '1'
	option port '443'
	list protocol 'udp'
	option script '--payload=quic_initial'
`;
const CONF=replace(CONF0,'/opt/zapret2/files/fake/',f+'/opt/files/fake/');
const CAT={strategies:[
    {name:'v1',group:'main',port:'443',protocol:['tcp'],script:'--lua-desync=dup'},
    {name:'v9',group:'main',port:'443',protocol:['tcp'],filter_l7:['tls'],hostlist_exclude:['list_hosts_user_exclude','list_hosts_youtube','list_gone'],script:'--payload=tls_client_hello\n--lua-desync=hostfakesplit:host=ozon.ru'},
    {name:'Yv05',group:'youtube',port:'443',protocol:['tcp'],hostlist:['list_hosts_youtube'],script:'--lua-desync=multisplit:pos=1'},
    {name:'bad name',group:'main',script:'x'},{name:'q',group:'other',script:'x'}]};
fs.writefile(f+'/catalog.json',sprintf('%J',CAT));
fs.writefile(f+'/release',"DISTRIB_ARCH='aarch64_cortex-a55'\nDISTRIB_RELEASE='24.10.4'\n");

// ---------- Подставные служба, nftables, nfqws2 и проверка сайтов ----------
// Служба zapret2 считает по включённым секциям конфига. Тестовый nfqws2 — по --name= своих аргументов.
// Пока тестовая таблица есть, проверка видит только её: с очередью — стратегии тестового nfqws2, без очереди — контроль.
let running=true, calls=[], score={}, stopAfter=-1, checks=0, onCheck=null, boom=false;
let table=null, nfq=null, nfq_hist=[], nft_texts=[], qbusy=[], nft_fail=false, kills=[];
function enabled() {
    const c=uci.cursor(f+'/config',f+'/run/test-uci'), out=[];
    c.foreach('zapret2','strategy',s=>{ if (s.enabled!='0') push(out,s['.name']); });
    return out;
}
const SVC=act=>{
    push(calls,act);
    if (act=='status') return {code:0,text:running ? 'running\n' : 'inactive\n'};
    if (act=='stop') running=false;
    if (act=='restart' || act=='start') running=index(enabled(),'broken')<0;
    return {code:0,text:''};
};
const qof=args=>int(substr(filter(args,a=>index(a,'--qnum=')==0)[0] ?? '--qnum=0',7));
const CHECK=(list,out,stop,n,ports)=>{
    checks++;
    if (boom) die('проверка упала');
    const names=map(filter(split(fs.readfile(list),'\n'),l=>l!=''),l=>split(l,'|')[0]);
    assert(length(names)==n && ports=='30000-31999');
    const yt=index(names,'youtu.be')>=0, pre=yt ? 'yt:' : '';
    let k=0;
    if (table) {
        if (table.q!=null && nfq && table.q==nfq.q) for (let s in nfq.names) k=max(k,score[pre+s] ?? 0);
        else k=score.control ?? 0;
    } else if (!running) k=score.control ?? 0;
    else for (let s in enabled()) k=max(k,score[pre+s] ?? 0);
    let text='';
    for (let i,nm in names) text+=(i<k ? 'ok '+nm : 'fail '+nm+(i==k ? ' dns' : ' dpi'))+'\n';
    fs.writefile(out,text+'ok not-in-list\nok '+names[0]+'\n');
    if (onCheck) onCheck(checks);
    if (stopAfter>=0 && checks>=stopAfter) fs.writefile(stop,'1');
};
const NFT={
    nft_load:text=>{ push(nft_texts,text); if (nft_fail) return false; const q=match(text,/queue num ([0-9]+) bypass/); table={q:q ? int(q[1]) : null}; return true; },
    nft_drop:()=>{ table=null; return true; },
    nft_has:()=>table!=null,
    nfq_start:args=>{
        const names=map(filter(args,a=>index(a,'--name=')==0),a=>substr(a,7));
        push(nfq_hist,{args,names});
        nfq=index(names,'broken')>=0 ? null : {names,q:qof(args)};
        return true;
    },
    nfq_pids:()=>nfq ? [4242] : [],
    kill:(pids,sig)=>{ push(kills,sig); nfq=null; },
    queues:()=>[...qbusy,...(nfq ? [nfq.q] : [])],
    nfq_log:()=>'nfqws2: bad option',
};
let spawned=[], downloads={};
const p=adapter({owner:fs.stat(f).uid,releaseFile:f+'/release',apk:f+'/bin/apk',opkg:f+'/bin/opkg'});
p.zapret2={confdir:f+'/config',init:f+'/bin/zapret2',zapret1:f+'/bin/zapret',run:f+'/run',state:f+'/state',
    catalog:f+'/catalog.json',cron:f+'/cron-helper',unzip:[f+'/bin/unzip'],wait:3,settle:0,base:f+'/opt',nft:f+'/bin/nft',blobdir:f+'/blobs',
    ops:{service:SVC,check:CHECK,sleep:()=>null,spawn:a=>{ push(spawned,a); return true; },...NFT,
        download:(url,file)=>{ const d=downloads[url]; if (d==null) return false; return fs.writefile(file,d)!=null; }}};
const m=api(p);
const put=(path,s)=>assert(fs.writefile(path,s)!=null,path);
function worker(cmd) { const r=z2.worker(p,[cmd]); return r; }
function start(a) {
    const r=m.zapret2_test(a); assert(r.ok,r); assert(length(spawned)>0 && spawned[length(spawned)-1][0]=='test');
    const w=worker('test'); if (!w && getenv('Z2DEBUG')) print(sprintf('%J\n',json(fs.readfile(f+'/run/progress.json'))));
    return w;
}
const res=key=>m.zapret2_results({key}).results;
// После любого теста: таблицы и тестового nfqws2 нет, метки и файла активности нет.
const clean=()=>!table && !nfq && !fs.stat(f+'/run/test/active');

// ---------- Чистые функции ----------
assert(z2.need(0)==2 && z2.need(40)==2 && z2.need(54)==2 && z2.need(60)==3 && z2.need(200)==10);
assert(z2.covers443('443') && z2.covers443('80,443') && z2.covers443('400-500') && !z2.covers443('2053,8443') && !z2.covers443('1024-65535') && z2.covers443(null));
assert(z2.classify('v1',{protocol:['tcp'],port:'443',hostlist_exclude:['list_hosts_youtube']})=='main');
assert(z2.classify('Yv01',{protocol:'tcp',hostlist:['list_hosts_youtube','list_hosts_auto']})=='youtube');
assert(z2.classify('Default_tls',{protocol:['tcp'],hostlist:['list_hosts_auto','list_hosts_user']})===null);
assert(z2.classify('Discord_MAIN_v1',{protocol:['tcp'],port:'443'})===null && z2.classify('DoH_TLS',{port:'853'})===null);
assert(z2.classify('Youtube_UDP',{protocol:['udp'],hostlist:['list_hosts_youtube']})===null && z2.classify('x',{protocol:'tcp udp'})=='main');
assert(join(',',z2.blobs('--lua-desync=fake:blob=blob_stun:x\n--lua-desync=multisplit:seqovl_pattern=blob_tls_a.bin:pattern=blob_stun:blob=fake_default_tls'))=='blob_stun,blob_tls_a.bin');
// Поставляемый набор: каждая стратегия попадает в свою группу по тем же правилам, блобы — из стандартного конфига zapret2.
const shipped=json(fs.readfile(repo+'/root/usr/share/steer-ui/zapret2-strategies.json')).strategies;
assert(length(shipped)>=25);
for (let e in shipped) {
    assert(z2.classify(e.name,e)==e.group,e.name);
    for (let b in z2.blobs(e.script)) assert(match(b,/^blob_(stun|tls_clienthello_(gosuslugi_ru|t2_ru|vk_com|www_4pda_to|www_google_com))$/),b);
    assert(!match(e.script,/['"$`\\]/),e.name);
}
let c=z2.parse_custom('#Мой первый\n--payload=tls_client_hello\n --lua-desync=fake:blob=blob_stun:repeats=6 \n\n#v2\r\n--lua-desync=multisplit:pos=1,midsld\n');
assert(!c.error && length(c.list)==2 && c.list[0].name=='Мой первый' && c.list[0].script=='--payload=tls_client_hello\n--lua-desync=fake:blob=blob_stun:repeats=6',c);
for (let t in ['','--x','#a\n#b\n--x','#a\n--x\n#a\n--y','#a\n--x=$(reboot)','#a\n--x=\'q\'','#a\nnot-dash','#a`\n--x','#a\n--x\\','#a\n--x;reboot',null,1,sprintf('#a\n--%016384d',1)])
    assert(z2.parse_custom(t).error,t);
let d=z2.parse_domains(['https://Example.COM/path?q=1','example.com','sub.example.org:8443','  ','http://xn--80ak6aa92e.com']);
assert(!d.error && join(',',d.list)=='example.com,sub.example.org,xn--80ak6aa92e.com',d);
const many=[]; for (let i=0;i<101;i++) push(many,'a.com');
for (let bad in [[],['localhost'],['a b.com'],['-x.com'],'x.com',[1],many]) assert(z2.parse_domains(bad).error,bad);
assert(length(z2.parse_domains(map(split(sprintf('%040d',0),''),(_,i)=>'s'+i+'.ru')).list)==30);
const B=(name,ok)=>({name,ok,total:50});
assert(z2.decide({best:B('v3',40),ctrl:{ok:10,total:50},cur:{name:'v1',ok:20},nochange:true})=='nochange');
assert(z2.decide({best:null,ctrl:{ok:10,total:50}})=='none' && z2.decide({best:B('v3',40),stopped:true})=='none');
assert(z2.decide({best:B('v3',50),ctrl:{ok:40,total:50},cur:{name:'v1',ok:20}})=='ctrl');
// Правила ZM (_za_main): правила «не лучше контроля» там нет — решает только сравнение с текущей.
assert(z2.decide({best:B('v3',10),ctrl:{ok:10,total:50},cur:{name:'v1',ok:5}})=='apply');
assert(z2.ctrl_high({ok:40,total:50}) && !z2.ctrl_high({ok:39,total:50}) && !z2.ctrl_high(null) && !z2.ctrl_high({ok:0,total:0}));
assert(z2.decide({best:B('v3',40),ctrl:{ok:10,total:50},cur:{name:'v3',ok:20}})=='kept');
assert(z2.decide({best:B('v3',21),ctrl:{ok:10,total:50},cur:{name:'v1',ok:20}})=='close');
assert(z2.decide({best:B('v3',22),ctrl:{ok:10,total:50},cur:{name:'v1',ok:20}})=='apply');
assert(z2.decide({best:B('v3',22),ctrl:{ok:10,total:50},cur:{name:null,ok:25}})=='kept');
assert(z2.decide({best:B('v3',22),ctrl:{ok:10,total:50},cur:null})=='apply');
assert(z2.verified(20,20,null) && !z2.verified(20,19,19) && z2.verified(20,19,21));
const rk=z2.ranked([{name:'a',ok:3},{name:'e',ok:9,error:'start'},{name:'b',ok:5},{name:'c',ok:5},{name:'d',ok:1,probe:true}]);
// sort -k1,1 -nr ZM: при равном числе — строка «имя → ok/tot» целиком в обратном порядке.
assert(join(',',map(rk,x=>x.name))=='c,b,a,d,e' && z2.best_of(rk).name=='c');
const rk2=z2.ranked([{name:'v1',ok:7,total:9},{name:'v10',ok:7,total:9},{name:'Yv02',ok:7,total:9},{name:'alt11',ok:8,total:9},{name:'v2',ok:7,total:9}]);
assert(join(',',map(rk2,x=>x.name))=='alt11,v2,v10,v1,Yv02',rk2);
// Сборки — имена из выпуска alex0310/zapret2-openwrt v1.0.9-r1.
const assets=['zapret2-apk-key.pem','zapret2-openwrt-1.0.9-r1-24.10.5.zip','zapret2-openwrt-1.0.9-r1-25.12.6-apk.zip',
    'zapret2-openwrt-1.0.9-r1-aarch64_cortex-a53-24.10.5.zip','zapret2-openwrt-1.0.9-r1-aarch64_cortex-a53-24.10.3.zip','zapret2-openwrt-1.0.9-r1-aarch64_cortex-a53-25.12.6-apk.zip',
    'zapret2-openwrt-1.0.9-r1-aarch64_generic-24.10.5.zip','zapret2-openwrt-1.0.9-r1-x86_64-24.10.5.zip','zapret2-openwrt-1.0.9-r1-x86_64-25.12.6-apk.zip',
    'zapret2-openwrt-1.0.9-r1-arm_cortex-a7-24.10.5.zip','zapret2-openwrt-1.0.9-r1-riscv64_generic-25.12.6-apk.zip'];
let pk=z2.pick_asset(assets,'v1.0.9-r1','x86_64','24.10.4',false); assert(pk.file=='zapret2-openwrt-1.0.9-r1-x86_64-24.10.5.zip' && pk.arch=='x86_64',pk);
pk=z2.pick_asset(assets,'v1.0.9-r1','x86_64','25.12.2',true); assert(pk.file=='zapret2-openwrt-1.0.9-r1-x86_64-25.12.6-apk.zip',pk);
pk=z2.pick_asset(assets,'v1.0.9-r1','aarch64_cortex-a55','24.10.1',false); assert(pk.file=='zapret2-openwrt-1.0.9-r1-aarch64_cortex-a53-24.10.5.zip' && pk.arch=='aarch64_cortex-a53',pk);
pk=z2.pick_asset(assets,'v1.0.9-r1','aarch64_cortex-a76','24.10.0',false); assert(pk.arch=='aarch64_generic',pk);
pk=z2.pick_asset(assets,'v1.0.9-r1','mipsel_24kc','24.10.5',false); assert(pk.file=='zapret2-openwrt-1.0.9-r1-24.10.5.zip' && pk.arch=='mipsel_24kc',pk);
pk=z2.pick_asset(assets,'v1.0.9-r1','arm_cortex-a7_vfpv4','24.10.5',false); assert(pk.arch=='arm_cortex-a7',pk);
pk=z2.pick_asset(assets,'v1.0.9-r1','riscv64_generic','SNAPSHOT',true); assert(pk.file=='zapret2-openwrt-1.0.9-r1-riscv64_generic-25.12.6-apk.zip',pk);
assert(!z2.pick_asset(assets,'v1.0.9-r1','x86_64','23.05.5',false) && !z2.pick_asset(assets,'v1.0.9-r1','mips_24kc','24.10.5',false));
assert(!z2.pick_asset(assets,'v1.0.9-r1','riscv64_generic','24.10.5',false) && !z2.pick_asset(assets,'../x','x86_64','24.10.5',false));
assert(z2.cron_line('4:05')[0]==4 && z2.cron_line('23:59')[1]==59 && !z2.cron_line('24:00') && !z2.cron_line('4:5') && !z2.cron_line('4:05\n'));

// Проверка сайтов настоящим скриптом с подставным curl: коды 6/7/28 — причины dns/ip/dpi, как в ZM.
fs.mkdir(f+'/curlbin',448);
put(f+'/curlbin/curl',"#!/bin/sh\necho \"$*\" >> "+f+"/curl.args\nfor a; do u=$a; done\ncase $u in *ok.*) printf 0.05; exit 0;; *dns.*) exit 6;; *ip.*) exit 7;; *slow.*) printf 0.000000; exit 28;; *) printf 0.120000; exit 28;; esac\n");
fs.chmod(f+'/curlbin/curl',448);
const real={check:(list,out,stop,n,ports)=>system(['/bin/sh','-c','PATH="$1:$PATH"; shift; exec /bin/sh "$@"','x',f+'/curlbin',repo+'/root/usr/libexec/steer-ui-zapret2-check',list,out,stop,ports ?? ''])};
const hosts=['ok.a','dns.b','ip.c','slow.d','dpi.e','ok.f','ok.g','ok.h','ok.i','dpi.j'];
let mr=z2.measure({...z2.paths(p),ports:'30000-31999'},real,map(hosts,h=>({name:h,url:'https://'+h+'/'})));
assert(mr.ok==5 && mr.total==10 && join(',',sort(mr.fail))=='dns.b,dpi.e,dpi.j,ip.c,slow.d' && mr.why['dns.b']=='dns' && mr.why['ip.c']=='ip' && mr.why['slow.d']=='ip' && mr.why['dpi.e']=='dpi',mr);
// Стоп-файл прерывает проверку после первой пачки из восьми.
put(f+'/run/stop','1');
mr=z2.measure({...z2.paths(p),ports:'30000-31999'},real,map(hosts,h=>({name:h,url:'https://'+h+'/'})));
assert(mr.ok==4 && length(mr.fail)==6,mr);
fs.unlink(f+'/run/stop');
// Соединения проверки — только с портов теста: по ним тестовая таблица nftables отделяет их от трафика устройств.
const cargs=split(trim(fs.readfile(f+'/curl.args')),'\n');
assert(length(cargs)==18 && length(filter(cargs,l=>index(l,'--local-port 30000-31999 ')>=0))==18,cargs);
// Сайты ZM: 18 своих, затем набор dpi-checkers с id как именем и адресом без схемы.
const su=z2.suite_urls([{id:'US.GH-HPRN',host:'hyperion-cs.github.io'},{id:'bad id!',host:'a.ru'},{id:'X.1',host:'bad host'},{id:'US.GH-HPRN',host:'dup.ru'},{id:'DE.AWS-01',host:'Amplifon.com'}]);
assert(join(',',map(su,u=>u.name+'|'+u.url))=='US.GH-HPRN|hyperion-cs.github.io,DE.AWS-01|amplifon.com',su);

// ---------- Не установлен: предложить установку ----------
let s=m.zapret2_status();
assert(s.ok && !s.installed && s.format=='none' && !s.busy && !length(s.groups.main) && s.auto.time=='',s);
assert(m.zapret2_test({mode:'v'}).code=='not_installed' && m.zapret2_test({mode:'current'}).code=='not_installed');
assert(m.zapret2_apply({group:'main',name:'v1'}).code=='not_installed' && m.zapret2_auto({run:true}).code=='not_installed');
assert(m.zapret2_auto({time:'04:00',mode:'v',youtube:false,nochange:false}).code=='not_installed');
put(f+'/bin/zapret','#!/bin/sh\n');
assert(m.zapret2_install().code=='zapret1'); fs.unlink(f+'/bin/zapret');
assert(m.zapret2_install().ok && spawned[0][0]=='install');
assert(m.zapret2_status().busy && m.zapret2_install().code=='busy');
// Установка: выпуск → сборка под a55 (берётся a53) → unzip → opkg → включение службы.
downloads[z2.paths(p).api]=sprintf('%J',{tag_name:'v1.0.9-r1',assets:map(assets,name=>({name}))});
downloads[z2.paths(p).dl+'v1.0.9-r1/zapret2-openwrt-1.0.9-r1-aarch64_cortex-a53-24.10.5.zip']='ZIP';
put(f+'/bin/opkg',`#!/bin/sh\necho "$*" >> ${f}/opkg.log\ncase "$1" in install) printf '#!/bin/sh\\n' > ${f}/bin/zapret2; chmod +x ${f}/bin/zapret2; cp ${f}/conf.orig ${f}/config/zapret2;; esac\n`);
const UZ=`#!/bin/sh\necho "$*" >> ${f}/unzip.log\nwhile [ "$1" != -d ]; do shift; done\n: > "$2/luci-app-zapret2_1.0.9-r1_all.ipk"; : > "$2/zapret2_1.0.9-r1_aarch64_cortex-a53.ipk"\n`;
put(f+'/bin/unzip',UZ);
fs.chmod(f+'/bin/opkg',448); fs.chmod(f+'/bin/unzip',448);
put(f+'/conf.orig',CONF);
calls=[];
assert(worker('install'));
s=m.zapret2_status();
assert(s.installed && !s.busy && s.progress.state=='done' && index(s.progress.message,'v1.0.9-r1')>=0 && index(s.progress.message,'aarch64_cortex-a53')>=0,s.progress);
assert(match(fs.readfile(f+'/opkg.log'),/install .*\/zapret2_1\.0\.9-r1_aarch64_cortex-a53\.ipk/) && index(fs.readfile(f+'/opkg.log'),'luci-app')<0);
assert(index(calls,'enable')>=0 && index(calls,'start')>=0);
assert(m.zapret2_install().code=='installed');
// unzip нет: первая попытка отказана, после update unzip ставится сам; вывод opkg — в журнале задания.
fs.unlink(f+'/bin/zapret2'); fs.unlink(f+'/bin/unzip'); fs.writefile(f+'/uz.src',UZ);
put(f+'/bin/opkg',`#!/bin/sh\necho "$*" >> ${f}/opkg.log\ncase "$1 $2" in "install unzip") if [ -f ${f}/updated2 ]; then cp ${f}/uz.src ${f}/bin/unzip; chmod +x ${f}/bin/unzip; else echo "Collected errors: unzip download failed"; exit 255; fi;; "update "*) [ -f ${f}/updated1 ] && : > ${f}/updated2; : > ${f}/updated1;; install*) printf '#!/bin/sh\\n' > ${f}/bin/zapret2; chmod +x ${f}/bin/zapret2;; esac\n`);
fs.chmod(f+'/bin/opkg',448);
assert(worker('install'));
s=m.zapret2_status();
assert(s.installed && s.progress.state=='done' && fs.access(f+'/bin/unzip','x'),s.progress);
assert(index(join('\n',s.progress.log),'unzip download failed')>=0 && index(join('\n',s.progress.log),'ещё раз')>=0,s.progress.log);
// unzip не ставится и после update: ошибка с выводом менеджера.
fs.unlink(f+'/bin/zapret2'); fs.unlink(f+'/bin/unzip'); fs.unlink(f+'/updated1'); fs.unlink(f+'/updated2');
put(f+'/bin/opkg',`#!/bin/sh\ncase "$1 $2" in "install unzip") echo "Collected errors: no space left"; exit 255;; esac\n`); fs.chmod(f+'/bin/opkg',448);
assert(!worker('install'));
s=m.zapret2_status();
assert(s.progress.code=='unzip' && index(s.progress.message,'no space left')>=0,s.progress);
put(f+'/bin/unzip',UZ); fs.chmod(f+'/bin/unzip',448);
put(f+'/bin/opkg',`#!/bin/sh\necho "$*" >> ${f}/opkg.log\ncase "$1" in install) printf '#!/bin/sh\\n' > ${f}/bin/zapret2; chmod +x ${f}/bin/zapret2; cp ${f}/conf.orig ${f}/config/zapret2;; esac\n`); fs.chmod(f+'/bin/opkg',448);
assert(worker('install') && m.zapret2_status().installed);
// API GitHub молчит: тег берётся со страницы последнего выпуска, сборки — из её списка (как в ZM).
fs.unlink(f+'/bin/zapret2'); delete downloads[z2.paths(p).api];
downloads[z2.paths(p).pages+'latest']='<a href="/alex0310/zapret2-openwrt/releases/tag/v1.0.9-r1">v1.0.9-r1</a>';
downloads[z2.paths(p).pages+'expanded_assets/v1.0.9-r1']=join('',map(assets,n=>'<a href="/alex0310/zapret2-openwrt/releases/download/v1.0.9-r1/'+n+'" rel="nofollow">'));
assert(worker('install'));
s=m.zapret2_status(); assert(s.installed && s.progress.state=='done' && index(join('\n',s.progress.log),'страницу выпусков')>=0,s.progress);
delete downloads[z2.paths(p).pages+'latest']; fs.unlink(f+'/bin/zapret2');
assert(!worker('install') && m.zapret2_status().progress.code=='download');
downloads[z2.paths(p).api]=sprintf('%J',{tag_name:'v1.0.9-r1',assets:map(assets,name=>({name}))});
assert(worker('install') && m.zapret2_status().installed);
// Выпуск без подходящей сборки: понятный отказ, ничего не ставится.
fs.unlink(f+'/bin/zapret2'); fs.writefile(f+'/release',"DISTRIB_ARCH='mips_24kc'\nDISTRIB_RELEASE='24.10.4'\n");
assert(!worker('install') && m.zapret2_status().progress.code=='unavailable');
fs.writefile(f+'/release',"DISTRIB_ARCH='x86_64'\nDISTRIB_RELEASE='23.05.5'\n");
assert(!worker('install') && m.zapret2_status().progress.code=='openwrt');
put(f+'/bin/zapret2','#!/bin/sh\n'); fs.chmod(f+'/bin/zapret2',448);

// ---------- Установлен: группы ----------
// Тесту нужны nfqws2 и lua из пакета zapret2 и nft; служба zapret2 может быть выключена.
for (let dd in ['opt','opt/nfq2','opt/lua','opt/files','opt/files/fake']) fs.mkdir(f+'/'+dd,448);
assert(m.zapret2_test({mode:'v'}).code=='not_installed');
put(f+'/opt/nfq2/nfqws2','#!/bin/sh\n'); fs.chmod(f+'/opt/nfq2/nfqws2',448); put(f+'/opt/lua/zapret-antidpi.lua','');
assert(m.zapret2_test({mode:'v'}).code=='nft');
put(f+'/bin/nft','#!/bin/sh\n'); fs.chmod(f+'/bin/nft',448);
put(f+'/opt/files/fake/stun.bin','S');
s=m.zapret2_status();
assert(s.installed && s.format=='sections' && s.service===true && s.catalog==3 && s.tester.nfqws && s.tester.nft,s);
assert(join(',',map(s.groups.main,x=>x.name+':'+x.source+':'+(x.on ? 1 : 0)))=='V_circular:config:1,v1:config:0,v2:config:0,broken:config:0,v9:catalog:0',s.groups.main);
assert(s.groups.main[2].missing=='blob_missing' && !s.groups.main[1].missing);
assert(join(',',map(s.groups.youtube,x=>x.name+':'+(x.on ? 1 : 0)))=='youtube:1,Yv02:0,Yv05:0');
// Сборка remittor: одна опция NFQWS2_OPT, секций strategy нет — подбирать нечего.
put(conf,"config main 'config'\n\toption NFQWS2_OPT '--filter-tcp=443'\n");
assert(m.zapret2_status().format=='legacy' && m.zapret2_test({mode:'v'}).code=='format');
put(conf,CONF);

// ---------- Проверка аргументов ----------
for (let a in [{mode:'x'},{mode:'main'},{mode:'domain',domains:['bad host']},{mode:'domain'},{mode:'custom',custom:'#a\n--x=$(id)'},{mode:'custom_dom',custom:'#a\n--x',domains:[]},
    {mode:'youtube',extra:'gv1,gv2'},{mode:'youtube',extra:'rm -rf'},{mode:'youtube',extra:'ipid,zz'},{mode:'gvonly'},{mode:'gvonly',extra:'none,Yv01'},{mode:'custom_yt',extra:1}])
    assert(m.zapret2_test(a).code=='invalid_args',a);
assert(z2.parse_extra('youtube','ipid,gv3').gv=='3' && z2.parse_extra('youtube','gvall').gv=='all' && z2.parse_extra('youtube','').ipid===false);
assert(z2.parse_extra('gvonly','Yv02,ipid').base=='Yv02' && z2.parse_extra('gvonly','none,ipid').ipid===false);
assert(z2.key_ok('youtube_ipid_gv3') && z2.key_ok('custom_yt_gv12') && z2.key_ok('v_flowseal') && !z2.key_ok('youtube_gv') && !z2.key_ok('../x') && !z2.key_ok('main'));
for (let a in [{name:''},{group:'main'},{group:'other',name:'v1'},{key:'nope',name:'v1'},{key:'current',name:'x'}]) assert(m.zapret2_apply(a).code=='invalid_args',a);
for (let a in [{time:'25:00',mode:'v',youtube:false,nochange:false},{time:'04:00',mode:'main',youtube:false,nochange:false},{time:'',mode:'v',youtube:1,nochange:false}])
    assert(m.zapret2_auto(a).code=='invalid_args',a);
assert(m.zapret2_results({key:'../x'}).code=='invalid_args' && m.zapret2_results({key:'v'}).results===null);
assert(m.zapret2_stop().code=='idle');

// ---------- Тест «v»: контроль, перебор, пропуски — без касания боевого zapret2 ----------
score={control:5,V_circular:8,v1:12,v9:12};
put(conf,CONF); const orig=fs.readfile(conf); calls=[]; qbusy=[3270];
assert(start({mode:'v'}));
let r=res('v');
assert(r.done && !r.stopped && r.control.ok==5 && r.urls==18 && join(',',r.current)=='V_circular',r);
// Равные 12: «v9 → 12/18» > «v1 → 12/18» в обратном порядке строк — первой идёт v9, как у ZM.
assert(join(',',map(r.items,x=>x.name+'='+x.ok+(x.error ? '!'+x.error : '')))=='v9=12,v1=12,V_circular=8,v2=0!blob,broken=0!start',r.items);
assert(r.items[0].why[r.items[0].fail[0]]=='dns' && length(r.items[0].fail)==6 && r.items[3].detail=='blob_missing' && r.items[4].detail=='nfqws2: bad option');
// Боевой конфиг тот же байт в байт, служба не останавливалась и не перезапускалась.
assert(fs.readfile(conf)===orig && running && !length(calls) && clean(),calls);
// Очередь — первая свободная от 3270; метка — DESYNC_MARK zapret2; порты — только диапазон теста.
const lt=nft_texts[length(nft_texts)-1];
assert(match(lt,/queue num 3271 bypass/) && index(lt,'table inet steerui_z2test')==0 && index(lt,'delete table inet steerui_z2test')>0 && index(lt,'tcp sport 30000-31999')>0);
assert(index(lt,'meta mark set meta mark or 0x40000000')>0 && index(lt,'ct original packets 1-25 meta mark and 0x40000000 == 0 queue')>0);
assert(!match(nft_texts[0],/queue num/),'контрольный замер — без очереди');
const a1=filter(nfq_hist,h=>h.names[0]=='v1')[0].args;
assert(join(' ',a1)==join(' ',['--user=daemon','--fwmark=0x40000000','--lua-init=@'+f+'/opt/lua/zapret-lib.lua','--lua-init=@'+f+'/opt/lua/zapret-antidpi.lua',
    '--lua-init=@'+f+'/opt/lua/zapret-auto.lua','--qnum=3271','--lua-gc=600','--blob=blob_stun:@'+f+'/opt/files/fake/stun.bin',
    '--name=v1','--filter-tcp=443','--payload=tls_client_hello','--lua-desync=multisplit:pos=2:seqovl=681:seqovl_pattern=blob_stun']),a1);
qbusy=[];
s=m.zapret2_status(); assert(s.results.v.best.name=='v9' && s.results.v.control.ok==5 && s.progress.state=='done' && !s.progress.running,s);
const L=s.progress.log, LJ=join('\n',L);
// Журнал как у ZM: сбор, число стратегий и адресов, контроль, «==> [n/N] имя», «результат: x из y», «Лучшая».
for (let l in ['==> Собираем список сайтов','==> Собираем стратегии','==> Стратегий: 5, адресов: 18','==> Контрольный тест: без обхода','   результат: 5 из 18',
    '==> [1/5] V_circular','   результат: 8 из 18','==> [3/5] v2','   пропущена: нет блоба blob_missing','==> Тест завершён','==> Лучшая: v9 → 12/18'])
    assert(index(L,l)>=0,l+'\n'+LJ);
assert(index(LJ,'==> [1/5] V_circular')<index(LJ,'==> [2/5] v1') && index(LJ,'==> [4/5] broken')<index(LJ,'==> Лучшая'));

// Применить кандидата из каталога: секция добавляется, прежняя выключается, блобы включаются — только тут служба перезапускается.
r=m.zapret2_apply({key:'v',name:'v9'}); assert(r.ok,r);
assert(index(calls,'restart')>=0);
let cur=uci.cursor(f+'/config',f+'/run/t2');
assert(cur.get('zapret2','v9','enabled')=='1' && cur.get('zapret2','V_circular','enabled')=='0' && cur.get('zapret2','v1','enabled')=='0');
assert(cur.get('zapret2','youtube','enabled')=='1' && cur.get('zapret2','Discord_fixed','enabled')=='1' && cur.get('zapret2','quic','enabled')=='1');
assert(join(',',cur.get('zapret2','v9','hostlist_exclude'))=='list_hosts_user_exclude,list_hosts_youtube' && index(cur.get('zapret2','v9','script'),'ozon.ru')>0);
r=m.zapret2_apply({group:'main',name:'v1'}); assert(r.ok,r);
cur=uci.cursor(f+'/config',f+'/run/t3');
assert(cur.get('zapret2','v1','enabled')=='1' && cur.get('zapret2','v9','enabled')=='0' && cur.get('zapret2','blob_stun','enabled')=='1');
assert(m.zapret2_apply({group:'main',name:'v2'}).code=='blob' && m.zapret2_apply({key:'v',name:'nope'}).code=='not_found');
const before=fs.readfile(conf);
r=m.zapret2_apply({group:'main',name:'broken'}); assert(r.code=='start' && fs.readfile(conf)===before && running,r);

// Служба zapret2 выключена — тест всё равно идёт своим nfqws2 и не включает её.
put(conf,CONF); running=false; calls=[];
assert(start({mode:'v'}) && res('v').items[0].ok==12 && !running && !length(calls) && clean());
running=true;
// Остановка посреди теста: незаконченный перебор, таблица убрана.
stopAfter=3; checks=0;
assert(start({mode:'v'}));
r=res('v'); assert(r.stopped && r.done && length(r.items)==2 && fs.readfile(conf)===orig && running && clean() && !length(calls),r);
assert(index(m.zapret2_status().progress.log,'==> Тест остановлен')>=0);
stopAfter=-1;
assert(!fs.stat(f+'/run/stop'));
// Ошибка посреди теста: задание падает, таблица и тестовый nfqws2 убраны.
boom=true; checks=0;
assert(!start({mode:'v'}) && clean() && m.zapret2_status().progress.code=='internal');
boom=false;
// Не удалось создать таблицу — понятная ошибка, ничего не осталось.
nft_fail=true;
assert(!start({mode:'v'}) && m.zapret2_status().progress.code=='isolate' && clean());
nft_fail=false;
// Процесс SteerKA убит посреди теста: таблица и nfqws2 остались — их убирает статус и следующий запуск.
table={q:3270}; nfq={names:['v1'],q:3270}; put(f+'/run/test/active','1'); kills=[];
m.zapret2_status(); assert(clean() && index(kills,'TERM')>=0);
table={q:3270}; put(f+'/run/test/nfqws2.pid','4242');
assert(z2.recover(p) && clean() && !fs.stat(f+'/run/test/nfqws2.pid'));
// Копия конфига от прошлых версий панели (тест менял боевой конфиг): статус возвращает её.
put(f+'/state/zapret2.backup',orig); put(f+'/state/zapret2.backup.json','{"running":true}'); put(conf,'broken file'); calls=[];
m.zapret2_status(); assert(fs.readfile(conf)===orig && !fs.stat(f+'/state/zapret2.backup') && index(calls,'restart')>=0);

// ---------- Режимы и состав кандидатов ----------
// Набор ZM для zapret2 скачивается раз в сутки и заменяет поставляемую копию.
const ZM=`config strategy 'v1'
	option port '443'
	list protocol 'tcp'
	list hostlist_exclude 'list_hosts_youtube'
	option script '--lua-desync=multisplit:pos=1'

config strategy 'alt11'
	option port '443'
	list protocol 'tcp'
	option script '--lua-desync=fake:blob=fake_default_tls'

config strategy 'Yv01'
	option port '443'
	list protocol 'tcp'
	list hostlist 'list_hosts_youtube'
	option script '--lua-desync=multidisorder:pos=1,midsld'

config strategy 'Discord_v1'
	option port '443'
	option script '--x'
`;
const P=z2.paths(p);
downloads[P.zm+'Zapret2/zapret2']=ZM;
score={control:1};
assert(start({mode:'v'}));
assert(join(',',map(res('v').items,x=>x.name))=='v1,alt11,V_circular,v2,broken',map(res('v').items,x=>x.name));
assert(json(fs.readfile(f+'/run/src/zm.json')).strategies[1].name=='alt11' && m.zapret2_status().catalog==3);
delete downloads[P.zm+'Zapret2/zapret2'];
// Flowseal: список .bat из GitHub API, псевдонимы блобов из lua/blobs.lua, файлы блобов — в общий каталог для nfqws2.
const BAT=`@echo off
start "zapret: %~n0" /min "%BIN%winws2.exe" --wf-tcp-out=80,443 ^
--blob=zero4:0x00000000 ^
--filter-udp=443 --hostlist="%LISTS%list-general.txt" --payload=quic_initial --lua-desync=fake:blob=quic_google --new ^
--name="Domain TLS" ^
--filter-tcp=80,443 ^
--hostlist="%LISTS%list-general.txt"         --hostlist="%LISTS%list-general-user.txt" ^
--import=h ^
--payload=tls_client_hello,http_req ^
--lua-desync=multisplit:pos=1:seqovl=568:seqovl_pattern=tls_4pda --lua-desync=fake:blob=zero4:repeats=2 --new ^
--filter-tcp=443 --ipset="%LISTS%ipset-all.txt" --lua-desync=multisplit:pos=1
`;
downloads[P.fs_tree]=sprintf('%J',{tree:[{path:'general (ALT2).bat'},{path:'general.bat'},{path:'service.bat'},{path:'general (NEW).bat'}]});
downloads[P.fs_raw+'lua/blobs.lua']='local blobs = {\n    tls_4pda = "tls_clienthello_4pda_to.bin",\n    tls_google = "tls_clienthello_www_google_com.bin",\n}\n';
downloads[P.fs_raw+'general.bat']=BAT;
downloads[P.fs_raw+'general%20%28ALT2%29.bat']=replace(BAT,'pos=1:seqovl=568','pos=2:seqovl=652');
downloads[P.fs_raw+'general%20%28NEW%29.bat']='"%BIN%winws2.exe" --filter-tcp=443 --hostlist="list-general.txt" --lua-desync=fake:blob=%MYBLOB%';
downloads[P.fs_raw+'bin/tls_clienthello_4pda_to.bin']='TLS4PDA';
score={control:2,steerui_flowseal:9,V_circular:4};
assert(start({mode:'flowseal'}));
r=res('flowseal');
assert(join(',',map(r.items,x=>x.name+'='+x.ok))=='general=9,general (ALT2)=9',map(r.items,x=>[x.name,x.ok,x.error,x.detail]));
assert(index(r.notes,'Стратегии Flowseal не скачались.')<0);
let fh=filter(nfq_hist,h=>h.names[0]=='steerui_flowseal')[0].args;
assert(index(fh,'--blob=blob_fs_tls_clienthello_4pda_to:@'+f+'/blobs/tls_clienthello_4pda_to.bin')>=0 && index(fh,'--lua-desync=multisplit:pos=1:seqovl=568:seqovl_pattern=blob_fs_tls_clienthello_4pda_to')>=0,fh);
assert(index(fh,'--lua-desync=fake:blob=0x00000000:repeats=2')>=0 && index(fh,'--filter-tcp=80,443')>=0 && index(fh,'--payload=tls_client_hello,http_req')>=0 && !length(filter(fh,a=>match(a,/import|quic|ipset|%/))),fh);
assert(fs.readfile(f+'/blobs/tls_clienthello_4pda_to.bin')=='TLS4PDA' && (fs.stat(f+'/blobs').mode & 511)==493);
assert(index(join('\n',m.zapret2_status().progress.log),'general (NEW) (переменная %MYBLOB%)')>=0);
// Применить Flowseal: секция steerui_flowseal, блоб копируется к блобам zapret2 под своим именем.
r=m.zapret2_apply({key:'flowseal',name:'general'}); assert(r.ok,r);
cur=uci.cursor(f+'/config',f+'/run/t8');
assert(cur.get('zapret2','steerui_flowseal','enabled')=='1' && cur.get('zapret2','V_circular','enabled')=='0' && index(cur.get('zapret2','steerui_flowseal','script'),'seqovl=568')>0);
assert(cur.get('zapret2','blob_fs_tls_clienthello_4pda_to','path')==f+'/opt/files/fake/fs_tls_clienthello_4pda_to.bin' && cur.get('zapret2','blob_fs_tls_clienthello_4pda_to','enabled')=='1');
assert(fs.readfile(f+'/opt/files/fake/fs_tls_clienthello_4pda_to.bin')=='TLS4PDA' && join(',',cur.get('zapret2','steerui_flowseal','hostlist_exclude'))=='list_hosts_user_exclude,list_hosts_youtube');
put(conf,CONF);
// v + Flowseal: сначала Flowseal, затем основные; на ваших сайтах — то же самое.
assert(start({mode:'v_flowseal'}));
assert(join(',',map(res('v_flowseal').items,x=>x.name))=='general,general (ALT2),V_circular,v1,alt11,v2,broken',map(res('v_flowseal').items,x=>x.name));
let LG=m.zapret2_status().progress.log;
assert(index(LG,'==> [1/7] general')>=0 && index(LG,'==> [2/7] general (ALT2)')>=0 && index(LG,'==> [3/7] V_circular')>=0 && index(LG,'==> [7/7] alt11')>=0,LG);
score={control:0,steerui_flowseal:1,v1:2};
assert(start({mode:'domain',domains:['https://my.example.com/x','other.example.net']}));
r=res('domain'); assert(r.urls==2 && r.items[0].name=='v1' && r.items[0].ok==2 && join(',',m.zapret2_status().domains)=='my.example.com,other.example.net' && length(r.items)==7,r);
// Свои стратегии на своих сайтах: в стратегии со списком сайтов на время теста добавляются ваши домены (_test_hl_inject).
const custom='#мой split\n--payload=tls_client_hello\n--lua-desync=multisplit:pos=1:seqovl=681:seqovl_pattern=blob_stun\n#мой fake\n--lua-desync=fake:blob=blob_nope\n#со списком\n--hostlist-domains=a.ru\n--lua-desync=multisplit:pos=1\n';
score={control:1,steerui_custom:9};
assert(start({mode:'custom',custom}));
r=res('custom'); assert(join(',',map(r.items,x=>x.name+(x.error ? '!'+x.error : '')))=='со списком,мой split,мой fake!blob' && r.items[0].ok==9 && r.items[0].source=='custom',r.items);
assert(m.zapret2_status().custom==custom && fs.readfile(conf)===orig);
assert(start({mode:'custom_dom',domains:['my.example.com']}));
r=res('custom_dom'); assert(r.urls==1 && join(',',m.zapret2_status().custom_domains)=='my.example.com' && join(',',m.zapret2_status().domains)=='my.example.com,other.example.net');
fh=filter(nfq_hist,h=>index(h.args,'--hostlist-domains=a.ru')>=0); fh=fh[length(fh)-1].args;
assert(index(fh,'--hostlist-domains=my.example.com')>=0,fh);
r=m.zapret2_apply({key:'custom',name:'мой split'}); assert(r.ok,r);
cur=uci.cursor(f+'/config',f+'/run/t4');
assert(cur.get('zapret2','steerui_custom','enabled')=='1' && cur.get('zapret2','V_circular','enabled')=='0' && cur.get('zapret2','blob_stun','enabled')=='1');
assert(index(cur.get('zapret2','steerui_custom','script'),'seqovl=681')>0 && join(',',cur.get('zapret2','steerui_custom','hostlist_exclude'))=='list_hosts_user_exclude,list_hosts_youtube');
put(conf,CONF);
// YouTube: как есть, с маскировкой (ip_id=zero) и с отдельным обходом googlevideo — каждый вариант своим результатом.
const GV=`#gVideo1
--filter-tcp=443
--hostlist-domains=googlevideo.com
--dpi-desync=fake,multidisorder
--dpi-desync-split-pos=1,midsld
--dpi-desync-fooling=badseq
--dpi-desync-fake-tls=/opt/zapret/files/fake/stun.bin
#gVideo3
--filter-tcp=443
--hostlist-domains=googlevideo.com
--dpi-desync=multisplit
--wssize=1:6
#gVideo4
--filter-tcp=443
--hostlist-domains=googlevideo.com
--dpi-desync=multidisorder
--dpi-desync-split-pos=midsld
`;
downloads[P.zm+'StrGVideo']=GV;
score={control:3,'yt:youtube':20,'yt:Yv02':28,'yt:Yv05':10,'yt:steerui_gvideo':0};
assert(start({mode:'youtube'}));
r=res('youtube'); assert(r.urls==32 && r.items[0].name=='Yv02' && r.items[0].ok==28 && r.key=='youtube' && !r.extra.ipid,r.items);
assert(start({mode:'youtube',extra:'ipid,gv1'}));
r=res('youtube_ipid_gv1'); assert(r.key=='youtube_ipid_gv1' && r.extra.ipid && r.extra.gv=='1' && r.items[0].tags=='#gVideo1 · ip_id=zero · #Yv02',r.items[0]);
fh=filter(nfq_hist,h=>h.names[1]=='Yv02'); fh=fh[length(fh)-1];
assert(fh.names[0]=='steerui_gvideo' && index(fh.args,'--lua-desync=fake:blob=blob_stun:tcp_seq=-10000:tcp_ack=-66000')>=0 && index(fh.args,'--hostlist-domains=googlevideo.com')>=0,fh);
assert(index(fh.args,'--lua-desync=fake:blob=fake_default_tls:ip_id=zero')>=0,fh.args);
s=m.zapret2_status();
assert(join(',',map(s.gvideo,g=>g.id+(g.why ? '!'+g.why : '')))=='1,3!--wssize,4' && s.results.youtube_ipid_gv1 && s.results.youtube,s.gvideo);
assert(index(join('\n',s.progress.log),'не переносятся в zapret2: gVideo3 (--wssize)')>=0);
// Применить вариант с gVideo: обход googlevideo встаёт перед стратегией YouTube.
r=m.zapret2_apply({key:'youtube_ipid_gv1',name:'Yv02'}); assert(r.ok,r);
cur=uci.cursor(f+'/config',f+'/run/t6');
const order=[]; cur.foreach('zapret2','strategy',x=>{ if (x.enabled!='0') push(order,x['.name']); });
assert(index(order,'steerui_gvideo')>=0 && index(order,'steerui_gvideo')<index(order,'Yv02') && index(order,'youtube')<0 && index(cur.get('zapret2','Yv02','script'),'ip_id=zero')>0,[order,cur.get_all('zapret2','Yv02'),cur.get_all('zapret2','steerui_gvideo')]);
assert(cur.get('zapret2','V_circular','enabled')!='0');
put(conf,CONF);
// Режим «Все»: без gVideo и каждый переносимый вариант — отдельные результаты.
assert(start({mode:'youtube',extra:'gvall'}));
s=m.zapret2_status(); assert(s.results.youtube && s.results.youtube_gv1 && s.results.youtube_gv4 && !s.results.youtube_gv3,s.results);
assert(index(s.progress.log,'==> Тест 3 из 3: gVideo4')>=0,s.progress.log);
// Только gVideo: без основы — каждый вариант один, только на серверах googlevideo; с основой — «без gVideo» и варианты.
assert(start({mode:'gvonly',extra:'none'}));
r=res('gvonly'); assert(r.urls==20 && !r.items[0].tags && join(',',sort(map(r.items,x=>x.name)))=='gVideo1,gVideo4' && r.extra.base=='none',r);
assert(start({mode:'gvonly',extra:'Yv02,ipid'}));
r=res('gvonly'); assert(r.urls==32 && join(',',sort(map(r.items,x=>x.name)))=='gVideo1,gVideo4,без gVideo' && r.extra.base=='Yv02',r);
assert(res('gvonly').items[0].tags=='#'+res('gvonly').items[0].name+' · ip_id=zero · #Yv02' || res('gvonly').items[0].tags=='ip_id=zero · #Yv02',res('gvonly').items[0].tags);
// Применить вариант без основы: обход googlevideo встаёт перед включённой стратегией YouTube, она не выключается.
assert(start({mode:'gvonly',extra:'none'}) && m.zapret2_apply({key:'gvonly',name:'gVideo4'}).ok);
cur=uci.cursor(f+'/config',f+'/run/t7');
const order2=[]; cur.foreach('zapret2','strategy',x=>{ if (x.enabled!='0') push(order2,x['.name']); });
assert(index(order2,'steerui_gvideo')>=0 && index(order2,'steerui_gvideo')<index(order2,'youtube') && index(cur.get('zapret2','steerui_gvideo','script'),'pos=midsld')>0,order2);
put(conf,CONF);
assert(!start({mode:'gvonly',extra:'Yv99'}) && m.zapret2_status().progress.code=='no_candidates');
// Свои стратегии на YouTube.
score={control:3,'yt:steerui_custom_yt':12};
assert(start({mode:'custom_yt',extra:'ipid'}));
r=res('custom_yt_ipid'); assert(r.items[0].ok==12 && r.urls==32,r);
// Текущая настройка: копия всех включённых секций в тестовом nfqws2, сайты и YouTube.
score={control:2,V_circular:14,'yt:youtube':30};
calls=[];
assert(start({mode:'current'}));
r=res('current'); assert(join(',',map(r.items,x=>x.name+'='+x.ok+'/'+x.total))=='Заблокированные сайты=14/18,YouTube=30/32' && r.items[0].probe,r.items);
fh=nfq_hist[length(nfq_hist)-1].names; assert(join(',',fh)=='Discord_fixed,V_circular,youtube,quic',fh);
assert(fs.readfile(conf)===orig && !length(calls) && clean());
assert(m.zapret2_apply({key:'current',name:'YouTube'}).code=='invalid_args');
// Набор dpi-checkers добавляется к сайтам; мусор в нём пропускается.
downloads[P.suite]=sprintf('%J',[{id:'US.CDN-1',host:'cdn.example.org'},{id:'X',host:'bad host'},{id:'RU.GOS',host:'gosuslugi.ru'},{id:1},{id:'NL.UP',host:'Up.Example.NET'}]);
score={control:0,V_circular:1,v1:1,v9:1};
assert(start({mode:'v'})); assert(res('v').urls==21 && index(res('v').names,'NL.UP')>=0);
delete downloads[P.suite];

// ---------- Автоподбор ----------
put(conf,CONF);
put(f+'/cron-helper',`#!/bin/sh\necho "$*" >> ${f}/cron.log\n`); fs.chmod(f+'/cron-helper',448);
assert(m.zapret2_auto({time:'4:05',mode:'v',youtube:true,nochange:false}).ok);
assert(fs.readfile(f+'/cron.log')=='set 4 5\n');
s=m.zapret2_status(); assert(s.auto.time=='04:05' && s.auto.mode=='v' && s.auto.youtube && !s.auto.nochange);
// Основная: v1 заметно лучше текущей — применить. YouTube: Yv02 лучше всего на 1 — в пределах погрешности.
// Тест и замер текущей — изолированно; через службу — только проверка после применения.
score={control:4,V_circular:8,v1:15,v9:9,'yt:youtube':20,'yt:Yv02':21};
assert(m.zapret2_auto({run:true}).ok && spawned[length(spawned)-1][0]=='auto');
calls=[];
assert(worker('auto'));
s=m.zapret2_status();
assert(s.auto.last_main.result=='applied' && s.auto.last_main.best=='v1' && s.auto.last_main.cur=='V_circular' && s.auto.last_main.cur_ok==8 && s.auto.last_main.best_ok==15,s.auto.last_main);
assert(s.auto.last_youtube.result=='close' && s.auto.last_youtube.best=='Yv02' && s.auto.last_youtube.cur_ok==20,s.auto.last_youtube);
assert(join(',',filter(calls,c=>c!='status'))=='restart' && clean(),calls);
cur=uci.cursor(f+'/config',f+'/run/t5'); assert(cur.get('zapret2','v1','enabled')=='1' && cur.get('zapret2','V_circular','enabled')=='0' && cur.get('zapret2','youtube','enabled')!='0');
// Текущая уже лучшая.
assert(worker('auto')); s=m.zapret2_status(); assert(s.auto.last_main.result=='kept',s.auto.last_main);
// Сайты открываются и без zapret2 (80 %) — не трогать.
put(conf,CONF); score={control:15,V_circular:8,v1:18};
assert(worker('auto')); assert(m.zapret2_status().auto.last_main.result=='ctrl');
// Лучшая не лучше текущей.
score={control:2,V_circular:9,v1:9,v9:9};
assert(worker('auto')); assert(m.zapret2_status().auto.last_main.result=='kept');
// После применения открылось меньше дважды — откат к прежнему конфигу.
put(conf,CONF); score={control:1,V_circular:5,v1:15,v9:2,'yt:youtube':20};
onCheck=n=>{ if (n==5) score.v1=3; };
checks=0; assert(worker('auto'));
s=m.zapret2_status(); assert(s.auto.last_main.result=='rollback',s.auto.last_main);
assert(fs.readfile(conf)===orig && clean());
onCheck=null;
// Старый режим «main» в настройках читается как «v».
{
    const st=json(fs.readfile(f+'/state/zapret2.json')); st.mode='main'; put(f+'/state/zapret2.json',sprintf('%J',st));
    assert(m.zapret2_status().auto.mode=='v');
}
// «Не менять стратегию» — тест не запускается.
assert(m.zapret2_auto({time:'4:05',mode:'youtube',youtube:false,nochange:true}).ok);
checks=0; assert(worker('auto')); assert(checks==0 && m.zapret2_status().auto.last_youtube.result=='nochange');
s=m.zapret2_status(); assert(length(s.auto.log)<=10 && s.auto.log[length(s.auto.log)-1].kind=='youtube');
// cron-тик: при остановленной службе ничего не делает.
running=false; checks=0; assert(worker('tick') && checks==0); running=true;
assert(m.zapret2_auto({time:'',mode:'v_flowseal',youtube:false,nochange:false}).ok && index(fs.readfile(f+'/cron.log'),'remove')>=0);
assert(m.zapret2_status().auto.time=='' && m.zapret2_status().auto.mode=='v_flowseal');
put(f+'/cron-helper','#!/bin/sh\nexit 1\n');
assert(m.zapret2_auto({time:'01:00',mode:'v',youtube:false,nochange:false}).code=='cron' && m.zapret2_status().auto.time=='');

// ---------- Игровой режим (Gv1…Gv4 ZM) ----------
// Две свои секции в конце конфига, игровые порты — в nfqws_ports_tcp/udp; другие игровые профили выключаются
// и при выключении включаются обратно, порты возвращаются как были. Основная стратегия при этом не трогается.
const G_UDP='88,1024-2407,2409-4499,4502-19293,19345-49999,50101-65535';
const G_TCP='2099,2802,2302,2502,3478-3480,3724,6000-8000,8085,8090,8100,8903,8904,25565,27015-27030,27036-27037,35500-35600,50001,60442';
const gc=()=>uci.cursor(f+'/config',f+'/run/tg').get_all('zapret2');
let gw=uci.cursor(f+'/config',f+'/run/tg'); gw.set('zapret2','games_udp','strategy'); gw.set('zapret2','games_udp','enabled','1');
gw.set('zapret2','games_udp','protocol','udp'); gw.set('zapret2','games_udp','port','50000'); gw.set('zapret2','games_udp','script','--lua-desync=fake:blob=blob_stun');
assert(gw.commit('zapret2'));
const g0=gc(), mainOn=filter(keys(g0),k=>g0[k]['.type']=='strategy' && g0[k].enabled!='0' && !match(k,/game/i));
let gst=m.zapret2_status().game;
assert(gst.variant===null && join(',',gst.foreign)=='games_udp' && length(gst.fakes)==9 && length(gst.missing)==8 && index(gst.missing,'stun.bin')<0,gst);
for (let a in [{},{variant:'5'},{variant:'1',fake:'../x.bin'},{variant:'1',fake:'evil.bin'}]) assert(m.zapret2_game(a).code=='invalid_args',a);
assert(m.zapret2_game({variant:'2',fake:'quic_initial_www_google_com.bin'}).code=='download' && !fs.stat(f+'/opt/files/fake/quic_initial_www_google_com.bin'));
// Недостающий fake-файл скачивается: Flowseal не ответил — берётся из zapret.
downloads['https://raw.githubusercontent.com/bol-van/zapret/refs/heads/master/files/fake/stun2.bin']='S2';
r=m.zapret2_game({variant:'4',fake:'stun2.bin'}); assert(r.ok,r);
assert(fs.readfile(f+'/opt/files/fake/stun2.bin')=='S2' && (fs.stat(f+'/opt/files/fake/stun2.bin').mode & 511)==420 && index(m.zapret2_status().game.missing,'stun2.bin')<0);
assert(index(gc().steerui_game_udp.script,'blob=blob_stun2:repeats=10')>0 && gc().blob_stun2.path==f+'/opt/files/fake/stun2.bin');
assert(m.zapret2_game({variant:'off'}).ok);
calls=[]; r=m.zapret2_game({variant:'2'}); assert(r.ok && r.game.variant=='2' && r.game.fake=='stun.bin' && index(calls,'restart')>=0,r);
let ga=gc();
assert(ga.steerui_game_udp.port==G_UDP && ga.steerui_game_udp.protocol=='udp' && ga.steerui_game_tcp.port==G_TCP && ga.steerui_game_tcp.protocol=='tcp');
assert(ga.steerui_game_udp.script=='--out-range=<n2\n--payload=known,unknown\n--lua-desync=fake:blob=blob_stun:repeats=10:payload=known,unknown',ga.steerui_game_udp.script);
assert(index(ga.steerui_game_tcp.script,'--lua-desync=multisplit:pos=1:seqovl=582:seqovl_pattern=blob_stun:payload=known,unknown')>0);
assert(ga.main.nfqws_ports_tcp=='80,443,'+G_TCP && ga.main.nfqws_ports_udp=='443,'+G_UDP && ga.games_udp.enabled=='0' && ga.blob_stun.enabled=='1');
assert(ga.steerui_game_udp['.index']>ga[mainOn[0]]['.index']);
for (let k in mainOn) assert(ga[k].enabled!='0',k);
let gs=m.zapret2_status().game; assert(gs.variant=='2' && gs.xtreme===false && gs.fake=='stun.bin' && !length(gs.foreign),gs);
// Gv1 с другим fake-файлом и Xtreme: отсечка d2, свой блоб, широкие порты; прежние порты помнятся с первого включения.
downloads[z2.paths(p).fs_raw+'bin/quic_initial_www_google_com.bin']='Q';
r=m.zapret2_game({variant:'1',fake:'quic_initial_www_google_com.bin',xtreme:true}); assert(r.ok,r);
ga=gc();
assert(match(ga.steerui_game_udp.script,/^--out-range=<d2\n/) && index(ga.steerui_game_udp.script,'blob=blob_quic_initial_www_google_com:payload=')>0);
assert(ga.blob_quic_initial_www_google_com.path==f+'/opt/files/fake/quic_initial_www_google_com.bin' && ga.blob_quic_initial_www_google_com.enabled=='1');
assert(ga.steerui_game_udp.port=='80,88,444-65535' && ga.main.nfqws_ports_tcp=='80,88,443-65535' && ga.main.nfqws_ports_udp=='80,88,443-65535');
gs=m.zapret2_status().game; assert(gs.variant=='1' && gs.xtreme===true && gs.fake=='quic_initial_www_google_com.bin',gs);
// Применение основной стратегии игровые секции не трогает.
r=m.zapret2_apply({group:'main',name:'v1'}); assert(r.ok,r); ga=gc(); assert(ga.v1.enabled=='1' && ga.steerui_game_udp.enabled=='1' && ga.steerui_game_tcp.enabled=='1');
// Служба не поднялась — конфиг возвращается как был.
gw=uci.cursor(f+'/config',f+'/run/tg'); gw.set('zapret2','broken','strategy'); gw.set('zapret2','broken','enabled','1'); assert(gw.commit('zapret2'));
const gb2=fs.readfile(conf);
assert(m.zapret2_game({variant:'3'}).code=='start' && fs.readfile(conf)==gb2);
gw=uci.cursor(f+'/config',f+'/run/tg'); gw.delete('zapret2','broken'); assert(gw.commit('zapret2')); running=true;
gs=m.zapret2_status().game; assert(gs.variant=='1' && gs.xtreme===true,gs);
// Выключение: секций нет, порты и чужой игровой профиль — как до включения.
r=m.zapret2_game({variant:'off'}); assert(r.ok && r.game===null,r);
ga=gc();
assert(!ga.steerui_game_udp && !ga.steerui_game_tcp && ga.main.nfqws_ports_tcp==null && ga.main.nfqws_ports_udp==null && ga.games_udp.enabled=='1');
assert(m.zapret2_status().game.variant===null && !fs.stat(f+'/state/zapret2-game.json'));
assert(m.zapret2_game({variant:'off'}).ok);
// ---------- Голос Discord (UDP) ----------
// Свой профиль на портах голосовых серверов с STUN/discord; добавленные диапазоны снимаются при выключении.
for (let a in [{},{on:'1'},{on:1}]) assert(m.zapret2_discord(a).code=='invalid_args',a);
assert(m.zapret2_status().discord===false);
downloads[z2.paths(p).fs_raw+'bin/quic_initial_steamcommunity_com.bin']='ST';
calls=[]; r=m.zapret2_discord({on:true}); assert(r.ok && r.discord===true && index(calls,'restart')>=0,r);
let gd=gc();
assert(gd.steerui_discord_udp.port=='19294-19344,50000-50100' && join(',',gd.steerui_discord_udp.protocol)=='udp' && join(',',gd.steerui_discord_udp.filter_l7)=='stun,discord',gd.steerui_discord_udp);
assert(gd.steerui_discord_udp.script=='--lua-desync=fake:blob=blob_quic_initial_steamcommunity_com:repeats=6' && gd.blob_quic_initial_steamcommunity_com.enabled=='1');
assert(gd.main.nfqws_ports_udp=='443,19294-19344,50000-50100',gd.main.nfqws_ports_udp);
assert(m.zapret2_status().discord===true);
r=m.zapret2_discord({on:false}); gd=gc();
assert(r.ok && r.discord===false && !gd.steerui_discord_udp && gd.main.nfqws_ports_udp=='443' && !fs.stat(f+'/state/zapret2-discord.json'),gd.main);
assert(m.zapret2_discord({on:false}).ok && m.zapret2_status().discord===false);
gw=uci.cursor(f+'/config',f+'/run/tg'); gw.delete('zapret2','games_udp'); assert(gw.commit('zapret2'));

// ---------- Занятость и очистка ----------
const lk=fs.open(f+'/run/lock','a',384); assert(lk.lock('xn'));
assert(m.zapret2_status().busy && m.zapret2_test({mode:'v'}).code=='busy' && m.zapret2_apply({group:'main',name:'v1'}).code=='busy');
assert(m.zapret2_clear({}).code=='busy' && m.zapret2_stop().ok && fs.stat(f+'/run/stop'));
assert(!worker('test'));
lk.close(); fs.unlink(f+'/run/stop');
assert(m.zapret2_clear({key:'custom'}).ok && m.zapret2_results({key:'custom'}).results===null && m.zapret2_results({key:'v'}).results);
assert(m.zapret2_clear({}).ok && !length(keys(m.zapret2_status().results)) && !length(m.zapret2_status().auto.log));

// ---------- Служба, журнал, обновление, исключения, конфиг (как в ZM) ----------
let fwok=true; p.zapret2.ops.logread=n=>'Dec 20 zapret2: started\nDec 20 nfqws2: bad arg\n'; p.zapret2.ops.fw_ok=()=>fwok;
for (let a in [{},{action:'reload'},{action:1}]) assert(m.zapret2_service(a).code=='invalid_args',a);
calls=[]; r=m.zapret2_service({action:'stop'}); assert(r.ok && r.running===false && index(calls,'disable')>=0 && !running,r);
calls=[]; r=m.zapret2_service({action:'start'}); assert(r.ok && r.running && r.fw && index(calls,'enable')>=0 && running,r);
fwok=false; r=m.zapret2_service({action:'restart'}); assert(r.ok && !r.fw && index(r.warn,'inet zapret2')>=0,r); fwok=true;
gw=uci.cursor(f+'/config',f+'/run/tg'); gw.set('zapret2','broken','strategy'); gw.set('zapret2','broken','enabled','1'); assert(gw.commit('zapret2'));
r=m.zapret2_service({action:'restart'}); assert(r.code=='service' && index(r.detail,'zapret2: started\nDec 20 nfqws2: bad arg')>0,r);
gw=uci.cursor(f+'/config',f+'/run/tg'); gw.delete('zapret2','broken'); assert(gw.commit('zapret2')); assert(m.zapret2_service({action:'start'}).ok);
assert(join('|',m.zapret2_log().lines)=='Dec 20 zapret2: started|Dec 20 nfqws2: bad arg');
// Список исключений: свой текст (проверка доменов), список ZM, копия прежнего.
const ZP=z2.paths(p);
assert(m.zapret2_exclude().ok && m.zapret2_exclude().text=='' && !m.zapret2_exclude().exists);
assert(m.zapret2_exclude_set({}).code=='invalid_args' && m.zapret2_exclude_set({text:'a.ru',fetch:true}).code=='invalid_args');
assert(m.zapret2_exclude_set({text:'good.ru\nbad domain/x\n'}).code=='invalid_args' && !fs.stat(ZP.excl));
calls=[]; r=m.zapret2_exclude_set({text:'# мои\ngosuslugi.ru\n*.sber.ru'}); assert(r.ok && r.count==2 && r.restarted && index(calls,'restart')>=0,r);
let ex=m.zapret2_exclude(); assert(ex.exists && ex.count==2 && ex.text=='# мои\ngosuslugi.ru\n*.sber.ru\n',ex);
assert(m.zapret2_exclude_set({fetch:true}).code=='download' && fs.readfile(ZP.excl)==ex.text);
downloads[ZP.excl_url]='<!DOCTYPE html><html>'; assert(m.zapret2_exclude_set({fetch:true}).code=='download');
downloads[ZP.excl_url]='vk.com\nya.ru\nmail.ru\n'; r=m.zapret2_exclude_set({fetch:true});
assert(r.ok && r.count==3 && fs.readfile(ZP.excl+'.old')==ex.text,r);
// Стандартный конфиг ZM и откат к прежнему.
const cbefore=fs.readfile(conf);
assert(m.zapret2_conf({action:'x'}).code=='invalid_args' && m.zapret2_conf({action:'undo'}).code=='no_backup');
assert(m.zapret2_conf({action:'default'}).code=='download');
downloads[ZP.def_url]="config zapret2 'main'\n\toption x 'unclosed\n"; assert(m.zapret2_conf({action:'default'}).code=='download' && fs.readfile(conf)==cbefore);
const DEF="config zapret2 'main'\n\toption run_on_boot '1'\n";
downloads[ZP.def_url]=DEF; calls=[]; r=m.zapret2_conf({action:'default'});
assert(r.ok && r.restarted && fs.readfile(conf)==DEF && fs.readfile(f+'/state/zapret2.prev')==cbefore && index(calls,'restart')>=0,r);
r=m.zapret2_conf({action:'undo'}); assert(r.ok && fs.readfile(conf)==cbefore && fs.readfile(f+'/state/zapret2.prev')==DEF,r);
const lk2=fs.open(f+'/run/lock','a',384); assert(lk2.lock('xn'));
assert(m.zapret2_service({action:'start'}).code=='busy' && m.zapret2_conf({action:'undo'}).code=='busy' && m.zapret2_exclude_set({text:'a.ru'}).code=='busy');
lk2.close();
// Проверка обновления (кеш 6 часов) и обновление тем же установщиком.
put(f+'/bin/opkg',`#!/bin/sh\necho "$*" >> ${f}/opkg.log\ncase "$1" in status) echo "Version: $(cat ${f}/ver)";; install) echo 1.0.9-r1 > ${f}/ver;; esac\n`);
put(f+'/ver','1.0.8-r1\n');
r=m.zapret2_latest({}); assert(r.ok && r.installed=='1.0.8-r1' && r.latest=='v1.0.9-r1' && r.newer,r);
const api0=downloads[ZP.api]; delete downloads[ZP.api];
assert(m.zapret2_latest({}).latest=='v1.0.9-r1' && m.zapret2_latest({force:true}).code=='download');
downloads[ZP.api]=api0;
spawned=[]; assert(m.zapret2_install({update:true}).ok && spawned[0][0]=='update');
fs.unlink(f+'/run/starting'); calls=[];
fs.writefile(f+'/release',"DISTRIB_ARCH='aarch64_cortex-a55'\nDISTRIB_RELEASE='24.10.4'\n");
assert(worker('update'));
s=m.zapret2_status(); assert(s.progress.state=='done' && index(s.progress.message,'обновлён')>=0 && index(calls,'restart')>=0 && index(calls,'enable')<0,s.progress);
assert(!m.zapret2_latest({}).newer && m.zapret2_latest({}).installed=='1.0.9-r1');
assert(worker('update') && index(m.zapret2_status().progress.message,'последняя')>=0);
print('Zapret2: изоляция теста, режимы ZM, сортировка, источники, применение, автоподбор, cron, установка, служба, обновление, исключения и конфиг: OK\n');
