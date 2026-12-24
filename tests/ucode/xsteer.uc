'use strict';
import * as fs from 'fs';
import {methods as m,p,base,save,spec} from './fixture.uc';
const exec=p.exec, ctl=p.ctl;
let version='2.6.0-r1', plugin='2.6.0';
p.exec=args=>args[0]=='version' ? {code:0,text:sprintf('%J',{core:version})} :
    args[0]=='plugin' ? {code:0,text:sprintf('%J',{ok:true,plugins:[{id:'xsteer',version:plugin}]})} : exec(args);
p.firewall=()=>({code:0});
function safe(v) { assert(index(sprintf('%J',v),'NEVER')<0); return v; }
const out='home', dir=base+'/xsteer', req=dir+'/.home.pending', path=dir+'/home.conf';
const invite={out,data:'xs2://2/NEVER',pin:'NEVER $(touch bad) \\ $HOME'};
const add=a=>safe(m.xsteer_import(a)), enroll=()=>safe(m.xsteer_enroll({out}));
const select=choice=>safe(m.xsteer_select({out,choice,rev:p.rev()}));
const rebuild=()=>safe(m.xsteer_rebuild({out,rev:p.rev()}));
const cleanup=drafts=>safe(m.xsteer_cleanup({drafts}));
const receipt=r=>dir+'/.steer-ui-draft-'+r.draft;
const status=()=>safe(m.xsteer_status({out})), nodes=()=>safe(m.xsteer_nodes({out})), probe=()=>safe(m.xsteer_probe({out}));
const change=o=>safe(m.apply({rev:p.rev(),patch:[{op:'set',path:['outputs',out],value:{kind:'xsteer',...o}}]}));
save(spec,'{"version":2,"outputs":{"wg":{"kind":"awg"}}}');
for (let v in ['','../a','a/b','a;b','-x','a\nx','a'+chr(0)+'b','wg',true]) {
    assert(add({...invite,out:v}).code=='invalid_args');
    for (let method in ['xsteer_status','xsteer_nodes','xsteer_probe']) assert(m[method]({out:v}).code=='invalid_args');
}
for (let a in [{data:'xs2://1/NEVER'},{data:'xs2://2/a\nb'},{pin:'bad\npin'},{pin:true},{data:'xs://NEVER'}])
    assert(add({...invite,...a}).code=='invalid_args');
assert(enroll().code=='no_request');
version='2.5.1'; assert(add(invite).code=='upgrade');
assert(change({transport:'auto'}).code=='upgrade');
assert(!fs.stat(base+'/xs-calls'));
assert(add({out:'old',data:'xs://NEVER'}).conf=='xsteer/old.conf');
const conf=fs.readfile(dir+'/old.conf');
assert(index(conf,'PrivateKey=NEVER')>=0 && (fs.stat(dir+'/old.conf').mode & 511)==384);
assert(add({out:'other',data:conf}).ok && fs.readfile(dir+'/other.conf')==conf);
assert(!add({out:'broken',data:'xs://bad'}).ok && !fs.stat(dir+'/broken.conf'));
const old={out:'test',data:'xs://NEVER',draft:'0123456789abcdef0123456789abcdef'};
for (let key in [null,'','../test','xsteer/test.conf','/etc/passwd',old.draft+'\n',substr(old.draft,1)+chr(0)]) {
    assert(cleanup([key]).code=='invalid_args');
    if (key!==null) assert(add({...old,draft:key}).code=='invalid_args');
}
assert(cleanup('xsteer/test.conf').code=='invalid_args');
const draft=add(old), file=base+'/'+draft.conf, mark=receipt(draft);
assert(draft.draft==old.draft && fs.stat(file) && (fs.stat(mark).mode & 511)==384);
assert(!add(old).ok && fs.stat(file));
assert(cleanup([]).ok && fs.stat(file)); // a fresh import may belong to another tab
const drop=()=>cleanup([old.draft]);
const hold=p.lock(); assert(drop().code=='busy'); hold.close();
save(base+'/wrong-source','1'); assert(drop().code=='readonly'); fs.unlink(base+'/wrong-source');
save(base+'/.steer-ui-pending','1'); assert(drop().code=='readonly'); fs.unlink(base+'/.steer-ui-pending');
fs.rename(file,file+'.safe'); fs.symlink(file+'.safe',file);
assert(drop().code=='file' && fs.lstat(file).type=='link' && fs.stat(file+'.safe'));
fs.unlink(file); fs.rename(file+'.safe',file);
assert(p.createLink(file,file+'.link') && drop().code=='file' && fs.stat(file)); fs.unlink(file+'.link');
fs.rename(dir,dir+'.safe'); fs.symlink(dir+'.safe',dir);
assert(drop().code=='file' && fs.stat(file)); fs.unlink(dir); fs.rename(dir+'.safe',dir);
fs.rename(mark,mark+'.safe'); fs.symlink(mark+'.safe',mark);
assert(drop().code=='file' && fs.stat(file)); fs.unlink(mark); fs.rename(mark+'.safe',mark);
const original=fs.readfile(mark);
for (let bad in ['xsteer/../spec.yaml',file,'xsteer/sub/test.conf','xsteer/.home.pending','xsteer/./test.conf']) {
    save(mark,sprintf('%J',{...json(original),conf:bad}));
    assert(drop().code=='file' && fs.stat(spec) && fs.stat(file));
}
save(mark,original);
save(file,'updated'); assert(drop().code=='file' && fs.readfile(file)=='updated'); save(file,conf);
fs.rename(file,file+'.safe'); save(file,conf); fs.chmod(file,384);
assert(drop().code=='file' && fs.stat(file)); fs.unlink(file); fs.rename(file+'.safe',file);
assert(drop().ok && !fs.lstat(file) && !fs.lstat(mark) && drop().ok);
const saveSpec=fs.readfile(spec);
for (let o in [{},{conf:'./'+draft.conf},{conf:file},{conf:'xsteer//test.conf'}]) {
    assert(add(old).ok);
    save(spec,sprintf('%J',{version:2,outputs:{test:{kind:'xsteer',...o}}}));
    assert(drop().ok && fs.stat(file) && !fs.stat(mark));
    save(spec,saveSpec); assert(drop().ok && fs.stat(file)); fs.unlink(file);
}
const link=p.createLink;
p.createLink=()=>false;
assert(add(old).code=='file' && !fs.stat(file) && !fs.stat(mark));
p.createLink=(src,dst)=>{ assert(link(src,dst)); return false; };
assert(add(old).code=='file' && !fs.stat(file) && !fs.stat(mark)); p.createLink=link;
assert(add(old).ok && fs.stat(file));
assert(p.command(['/usr/bin/touch','-d','2 days ago',mark]).code===0);
version='2.6.0'; plugin='2.5.0'; assert(add(invite).code=='plugin'); plugin='2.6.0';
const lock=p.lock(); assert(add(invite).code=='busy'); lock.close();
p.packages=()=>({installed:true}); assert(add(invite).code=='readonly'); p.packages=()=>({installed:false});
assert(!add({...invite,pin:'bad'}).ok);
save(base+'/wait','yes');
let r=add(invite); assert(r.pending,r);
assert(cleanup([]).ok && !fs.stat(mark) && !fs.stat(file) && fs.stat(dir+'/other.conf') && fs.stat(req));
assert((fs.stat(req).mode & 511)==384 && !fs.stat(path) && m.xsteer_pending().outputs[0]==out);
assert(add(invite).code=='pending' && enroll().pending && fs.stat(req));
fs.unlink(base+'/wait'); save(base+'/fail','yes');
assert(enroll().code=='revoked' && fs.stat(req)); fs.unlink(base+'/fail');
r=enroll(); assert(r.ok && r.conf=='xsteer/home.conf' && !r.pending,r);
assert(!fs.stat(req) && !length(m.xsteer_pending().outputs) && fs.readfile(path)=='PrivateKey=NEVER\napproved\n');
assert((fs.stat(path).mode & 511)==384 && (fs.stat(dir).mode & 511)==448);
assert(add(invite).conf!=r.conf && fs.readfile(path)=='PrivateKey=NEVER\napproved\n');
assert(status().code=='invalid_args');
assert(change({conf:r.conf,transport:'auto',receive_kbps:0,on_fail:'direct',future:true}).ok);
assert(!fs.lstat(receipt(r)) && cleanup([r.draft]).ok && fs.stat(path));
save(base+'/status','{"protocol":2,"transport":"auto","node":"n0.test.xst","token_label":"Дом","device_until":4102444800,"key":"NEVER"}');
save(base+'/peers','{"out":"home","up":true,"hub_key":"NEVER","transport":"quic","delivered_kbps":7000,"xlink":{"rtt_us":930,"rate_kbps":8000,"entry":"10.1.1.2:443","unknown":"NEVER"},"path_summary":"Путь"}');
r=status(); assert(r.protocol==2 && r.up && r.token_label=='Дом' && r.node=='n0.test.xst' && r.device_until===4102444800 && r.active_transport=='quic' && r.delivered_kbps==7000 && r.rtt_us==930 && r.rate_kbps==8000 && r.path_summary=='Путь' && !('entry' in r) && index(sprintf('%J',r),'10.1.1.2')<0,r);
assert(m.xsteer_rebuild({out,rev:'old'}).code=='conflict');
assert(m.xsteer_rebuild({out:'wg',rev:p.rev()}).code=='invalid_args');
const before=fs.readfile(spec), originalFile=fs.readfile(path);
assert(rebuild().code=='helper' && fs.readfile(spec)==before);
let helper={schema:1,out,helper:'xsteer',plugin:'xsteer',up:true,running:true}, helpers=[out];
p.ctl=(cmd,args,input)=>{
    if (cmd=='helper') {
        assert(length(args)==1 && args[0]==out);
        return {code:0,stdout:sprintf('%J\n',helper)};
    }
    const result=ctl(cmd,args,input);
    if (cmd=='apply') result.changed={helpers};
    return result;
};
helper.out='another'; assert(rebuild().code=='helper'); helper.out=out;
helper.helper='other'; assert(rebuild().code=='helper'); helper.helper='xsteer';
save(base+'/reject-apply','1'); assert(rebuild().code=='apply' && fs.readfile(spec)==before); fs.unlink(base+'/reject-apply');
const expected=json(before); expected.outputs.home.conf='./xsteer/home.conf';
r=rebuild(); assert(r.ok && !r.warn && sprintf('%J',json(fs.readfile(spec)))===sprintf('%J',expected),r);
assert(status().ok && fs.readfile(path)==originalFile);
helpers=[]; r=rebuild(); assert(r.ok && r.warn && fs.readfile(spec)==before,r);
helpers=[out];
const both=json(before);
both.outputs.home={...both.outputs.home,conf:path,node:'FR',fixed_endpoint:true};
both.outputs.second={kind:'xsteer',conf:'xsteer/home.conf',node:'DE'};
save(spec,sprintf('%J',both));
r=rebuild(); assert(r.ok && !r.warn,r);
both.outputs.home.conf=base+'/./xsteer/home.conf';
assert(sprintf('%J',json(fs.readfile(spec)))===sprintf('%J',both) && fs.readfile(path)==originalFile);
assert(status().ok && rebuild().ok && json(fs.readfile(spec)).outputs.home.conf==path);
save(spec,before);
assert(!fs.stat(base+'/service-log') && !fs.stat(base+'/reloads'));
p.ctl=ctl;
save(base+'/peers','{"out":"home","up":false,"last_down":"отозван NEVER"}'); assert(match(status().warning,/отозван/));
// steer 2.8.2: причины от клиента xsteer по-английски
save(base+'/peers','{"out":"home","up":false,"last_down":"the hub does not answer SYN (3000 ms): it is not running, the port is closed or stream mode is off on the hub"}'); assert(match(status().warning,/Хаб не поддерживает/));
save(base+'/peers','{"out":"home","up":false,"last_down":"the hub did not answer the handshake"}'); assert(match(status().warning,/доступность хаба/));
save(base+'/peers','{"out":"home","up":false,"last_down":"хаб не ответил на SYN (3000 мс)"}'); assert(match(status().warning,/доступность хаба/));
save(base+'/status','{"protocol":2,"device_until":1,"token_label":"xs://NEVER"}'); assert(match(status().warning,/истёк/));
save(base+'/nodes','*\tn0.test.xst\tDE\t\tquic\t0\t0\n \tn1.test.xst\tFR\tПариж\ttcp quic\t78\t12300\n \tn2.test.xst\t\t\ttcp \t21\t2\n \tn3.test.xst\t\t\tquic\t0\t4060086273\n');
r=nodes(); assert(length(r.nodes)==4 && r.nodes[3].rtt_us===0 && r.nodes[0].selected && r.nodes[1].country=='FR' && r.nodes[1].rtt_us==12300 && r.nodes[2].transports[0]=='tcp',r);
r=probe(); assert(r.results[0].rate_kbps===10080 && r.results[0].rtt_us===20790 && r.results[1].transport=='quic',r);
save(base+'/fail','1'); assert(probe().code=='unsupported'); fs.unlink(base+'/fail');
for (let v in ['FR;id','--spec','xx','ZZ','n1.test.xst\n','../a','','$(id)']) assert(select(v).code=='invalid_args',v);
assert(m.xsteer_select({out,choice:'FR',rev:'old'}).code=='conflict');
// Signed updates are written by the helper without the panel lock.
p.ctl=(cmd,args,input)=>{
    if (cmd=='check') save(path,'PrivateKey=NEVER\nupdated\n');
    return ctl(cmd,args,input);
};
assert(select('FR').code=='conflict' && fs.readfile(path)=='PrivateKey=NEVER\nupdated\n');
p.ctl=ctl; save(path,'PrivateKey=NEVER\napproved\n');
const previous=fs.readfile(spec), shared=json(previous);
for (let other in [path,'./xsteer/home.conf','xsteer//home.conf']) {
    shared.outputs.second={kind:'xsteer',conf:other}; save(spec,sprintf('%J',shared));
    assert(select('FR').code=='shared' && fs.readfile(path)=='PrivateKey=NEVER\napproved\n');
}
save(spec,previous);
save(base+'/wrong-source','1');
assert(probe().code=='readonly' && select('FR').code=='readonly' && enroll().code=='readonly');
fs.unlink(base+'/wrong-source');
save(base+'/reject-apply','1'); assert(select('FR').code=='apply'); fs.unlink(base+'/reject-apply');
assert(fs.readfile(path)=='PrivateKey=NEVER\napproved\n' && !json(fs.readfile(spec)).outputs.home.node);
r=select('FR'); assert(r.ok,r);
assert(json(fs.readfile(spec)).outputs.home.node=='FR' && json(fs.readfile(spec)).outputs.home.fixed_endpoint && index(fs.readfile(path),'FR')>0);
assert(select('n1.test.xst').ok && json(fs.readfile(spec)).outputs.home.node=='n1.test.xst');
assert(select('auto').ok);
const auto=json(fs.readfile(spec)).outputs.home;
assert(!('node' in auto) && !('fixed_endpoint' in auto) && auto.future && auto.receive_kbps===0);
save(base+'/nodes','NEVER'); assert(nodes().code=='nodes');
save(base+'/status','{"protocol":2,"token_label":"xs2://2/NEVER"}');
save(base+'/peers','{"out":"wrong","up":true,"node":"NEVER"}');
assert(match(status().warning,/одобрение/));
save(base+'/status','NEVER'); assert(status().code=='status');
version='2.5.0'; assert(nodes().code=='upgrade' && probe().code=='upgrade' && select('auto').code=='upgrade' && rebuild().code=='upgrade');
save(base+'/peers','{"out":"home","up":true,"hub":"vpn.example:9443","stream":true,"hub_key":"NEVER"}');
r=status(); assert(r.protocol===1 && r.up && r.stream && r.hub=='vpn.example:9443',r);
save(base+'/peers','{"out":"home","up":true,"hub":"203.0.113.9:9443","stream":true}');
r=status(); assert(r.up && !r.hub,r); // IP хаба в панель не попадает
save(base+'/peers','{"out":"home","up":true,"hub":"xs://NEVER","stream":false}');
r=status(); assert(!r.hub && r.stream===false);
version='2.6.0';
fs.chmod(path,420); assert(status().code=='file'); fs.chmod(path,384);
fs.rename(path,path+'.save'); fs.symlink(path+'.save',path); assert(status().code=='file' && select('FR').code=='file'); fs.unlink(path); fs.rename(path+'.save',path);
for (let invalid in [{stream_port:80},{stream:true,stream_port:65536},{stream:1},{transport:'udp'},{node:'A'},{fixed_endpoint:'yes'},{receive_kbps:-1},{receive_kbps:10000001},{tls_name:'name'},{conf:'xs://NEVER'},{bootstrap_file:'xs2://2/NEVER'}])
    assert(!change(invalid).ok,invalid);
assert(change({transport:'quic',receive_kbps:10000000,fixed_endpoint:false,node:'n1.test.xst',bootstrap_file:'xsteer/invite'}).ok);
const trust={provider_root:'NEVERAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=',certificate:sprintf('%0256d',0),tls_mode:'legacy'};
assert(!change({...trust,tls_name:'example.test'}).ok);
assert(change({...trust,tls_mode:'required',tls_name:'example.test',tls_ca_file:'xsteer/ca.pem'}).ok);
r=change(trust); assert(r.ok,r);
const visible=safe(m.state()).spec.outputs.home;
assert(visible.provider_root=='***' && visible.certificate=='***');
assert(m.apply({rev:p.rev(),patch:[{op:'set',path:['outputs',out,'stream'],value:true}]}).ok);
assert(json(fs.readfile(spec)).outputs.home.provider_root===trust.provider_root);
p.ctl=(cmd,args,input)=>cmd=='check' ? {code:1,stderr:'NEVER'} : ctl(cmd,args,input);
assert(change({stream:true,stream_port:1}).code=='check'); p.ctl=ctl;
assert(!length(filter(fs.lsdir(dir),v=>index(v,'.steer-ui.')===0)));
print('xsteer: stdin, drafts, cleanup, approval, ACL modes, status, nodes, selection, rebuild, rollback and probe: OK\n');
version='2.7.0-r1';
save(base+'/status','{"protocol":2,"device_until":4102444800}');
save(base+'/peers','{"out":"home","up":true,"resets":1,"dropped":3,"last_down_code":3,"last_down_conn":0,"last_down":"NEVER","drops":{"late":2,"tun":1,"kernel":"NEVER","unknown":"NEVER"}}');
r=status(); assert(r.resets==1 && r.dropped==3 && r.last_down_code==3 && r.last_down_conn===0 && r.drops.tun==1,r);
const saved=fs.readfile(spec), profile=fs.readfile(path), calls=[];
const answer={out,accepted:true,node:'paris.test.xst',country:'FR',transport:'quic',rtt_us:28400,secret:'NEVER'};
let reply={code:0,stdout:sprintf('%J',answer)};
p.ctl=(cmd,args,input,seconds)=>{
    if (cmd=='version') return ctl(cmd,args,input);
    assert(cmd=='xsteer-path' && !input && seconds>15);
    push(calls,join(' ',args)); return reply;
};
assert(rebuild().accepted);
for (let pick in ['FR','paris.test.xst','auto']) {
    r=select(pick);
    assert(r.ok && r.rev===p.rev() && r.node===answer.node && r.country=='FR' && r.transport=='quic' && r.rtt_us===28400,r);
}
assert(join('|',calls)=='home|home FR|home paris.test.xst|home auto');
assert(select('--spec').code=='invalid_args' && select('FR\n').code=='invalid_args');
assert(m.xsteer_rebuild({out,rev:'old'}).code=='conflict' && length(calls)==4);
for (let v in [{out:'other'},{accepted:1},{accepted:false},{node:'bad\n'},{country:'fra'},{transport:'auto'},{rtt_us:-1},{rtt_us:'1'}]) {
    reply.stdout=sprintf('%J',{...answer,...v});
    assert(rebuild().code=='path');
}
reply.stdout='NEVER'; assert(!select('auto').ok);
reply={code:1,stderr:'NEVER'}; assert(!rebuild().ok);
reply={code:1,stderr:'истёк срок ожидания ответа клиента NEVER'}; assert(rebuild().code=='timeout');
reply=null; assert(select('FR').code=='timeout');
assert(fs.readfile(spec)==saved && fs.readfile(path)==profile && !fs.stat(base+'/service-log'));
print('xsteer 2.7: live selection, strict response and no fallback: OK\n');
