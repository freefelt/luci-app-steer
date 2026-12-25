'use strict';
import {api} from 'steer_ui.api';
import {adapter,fail} from 'steer_ui.platform';
import * as ubus from 'ubus';
const platform=adapter(), methods=api(platform);
const signatures={
    dns_map:{name:'',ip:'',channel:'',limit:0,cursor:''},awg_options:{out:'',draft:''},
    amnezia_preview:{data:''},amnezia_import:{data:'',drafts:[]},amnezia_cleanup:{drafts:[]},
    xsteer_pending:{},xsteer_status:{out:''},xsteer_nodes:{out:''},xsteer_import:{out:'',data:'',pin:'',draft:''},xsteer_enroll:{out:'',draft:''},xsteer_cleanup:{drafts:[]},xsteer_sub_import:{out:'',url:'',draft:''},xsteer_sub_status:{out:'',refresh:false},xsteer_sub_reenroll:{out:'',rev:''},xsteer_rebuild:{out:'',rev:''},xsteer_select:{out:'',choice:'',rev:''},xsteer_probe:{out:''},
    zapret2_status:{},zapret2_results:{key:''},zapret2_test:{mode:'',extra:'',domains:[],custom:''},zapret2_stop:{},zapret2_apply:{key:'',name:'',group:''},
    zapret2_auto:{time:'',mode:'',youtube:false,nochange:false,run:false},zapret2_install:{update:false},zapret2_clear:{key:''},zapret2_game:{variant:'',fake:'',xtreme:false},zapret2_discord:{on:false},zapret2_service:{action:''},zapret2_log:{},zapret2_latest:{force:false},zapret2_exclude:{},zapret2_exclude_set:{text:'',fetch:false},zapret2_conf:{action:''},
    home_url:{},push_set:{dev:'',endpoint:'',p256dh:'',auth:'',off:false},telegram_get:{},telegram_set:{enabled:false,token:'',chat:'',name:'',events:{}},telegram_test:{},remote_status:{},remote_journal:{limit:0},remote_set:{enabled:false,label:'',host:'',profile:''},remote_pair:{},remote_confirm:{id:'',sas:'',role:'',days:0,name:''},remote_cancel:{id:''},remote_revoke:{id:''},
    takeover_scan:{},takeover_apply:{confirm:false},takeover_reset:{confirm:false},zm_migrate_scan:{},zm_migrate_preview:{},zm_migrate_apply:{plan:"",confirm:false},zm_migrate_undo:{backup:"",confirm:false},core_install:{},core_status:{},update_status:{force:false},update_run:{target:''},awg_install:{},awg_status:{},warp_zm_status:{},spec_history:{},spec_history_get:{id:''},warp_zm:{cmd:'',count:0,repick:false,minutes:0,cfg:{}},state:{},live:{},diag:{},conns:{},journal:{limit:0},nodes:{out:''},node_ping:{out:''},explain:{target:''},dns_log:{},catalog:{},node_settings:{out:''},plugin_status:{},plugin_update:{id:''},plugin_migrate:{},plugin_job:{job:''},plugin_install:{id:''},plugin_remove:{id:''},apply:{rev:'',patch:[],files:[]},subs:{},sub_set:{path:'',every:0},sub_refresh:{path:''},fetch_lists:{},lists_source:{url:'',reset:false},list_view:{name:'',list:{},q:'',limit:0},select:{group:'',member:'',auto:false},engine:{action:''}};
const object={};
function handler(name) {
    return req=>{
        try {
            const a=req.args, mutation=index(['amnezia_preview', 'amnezia_import', 'amnezia_cleanup', 'xsteer_import', 'xsteer_enroll', 'xsteer_select', 'xsteer_probe', 'xsteer_rebuild', 'xsteer_cleanup','xsteer_sub_import','xsteer_sub_reenroll','takeover_apply', 'takeover_reset','zm_migrate_apply','zm_migrate_undo','core_install','update_run','awg_install','warp_zm','apply','select','plugin_install','plugin_remove','plugin_update','plugin_migrate','fetch_lists','lists_source','sub_set','sub_refresh','engine','zapret2_test','zapret2_service','zapret2_exclude_set','zapret2_conf','zapret2_stop','zapret2_apply','zapret2_auto','zapret2_install','zapret2_clear','zapret2_game','zapret2_discord','remote_set','remote_pair','remote_confirm','remote_cancel','remote_revoke','telegram_set','telegram_test'],name)>=0;
            const invoke=()=>methods[name](a);
            if (mutation) {
                const sid=a.ubus_rpc_session;
                const denied=()=>fail('auth','Нет права на запись.');
                // session.access lives inside this same rpcd process. A synchronous
                // call would block the event loop that must service the request.
                if (sid!=null) {
                    const conn=ubus.connect(); if (!conn) return denied();
                    const d=conn.defer('session','access',{ubus_rpc_session:sid,scope:'ubus',object:'steer-ui',function:name},(code,v)=>{
                        let result=denied();
                        try { if (code===0 && v?.access===true) result=invoke(); }
                        catch (e) { warn(sprintf('steer-ui %s: %s\n',name,e)); result=fail('internal','Не удалось обработать запрос.'); }
                        try { conn.disconnect(); } catch (_) {}
                        req.reply(type(result)=='object' ? result : fail('internal','Не удалось обработать запрос.'));
                    });
                    if (!d) { try { conn.disconnect(); } catch (_) {} return denied(); }
                    return d;
                }
                if (req.info?.acl?.user!=='root') return denied();
            }
            return invoke();
        } catch (e) { warn(sprintf('steer-ui %s: %s\n',name,e)); return fail('internal','Не удалось обработать запрос.'); }
    };
}
for (let name in keys(signatures)) object[name]={args:signatures[name],call:handler(name)};
return {'steer-ui':object};
