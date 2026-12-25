'use strict';
'require view';
'require rpc';

var bundle;
var methodArgs = {
	dns_map: ['name', 'ip', 'channel', 'limit', 'cursor'], awg_options: ['out', 'draft'],
	amnezia_preview: ['data'], amnezia_import: ['data', 'drafts'], amnezia_cleanup: ['drafts'],
	xsteer_pending: [], xsteer_status: ['out'], xsteer_nodes: ['out'], xsteer_import: ['out', 'data', 'pin', 'draft'], xsteer_enroll: ['out', 'draft'], xsteer_cleanup: ['drafts'], xsteer_rebuild: ['out', 'rev'], xsteer_select: ['out', 'choice', 'rev'], xsteer_probe: ['out'],
	xsteer_sub_import: ['out', 'url', 'draft'], xsteer_sub_status: ['out', 'refresh'], xsteer_sub_reenroll: ['out', 'rev'],
	takeover_scan: [], takeover_apply: ['confirm'], takeover_reset: ['confirm'],
	zm_migrate_scan: [], zm_migrate_preview: [], zm_migrate_apply: ['plan', 'confirm'], zm_migrate_undo: ['backup', 'confirm'],

	core_status: [], core_install: [], update_status: ['force'], update_run: ['target'], awg_status: [], awg_install: [], state: [], live: [], diag: [], conns: [], journal: ['limit'], nodes: ['out'], node_ping: ['out'], explain: ['target'], dns_log: [], catalog: [],
	node_settings: ['out'], plugin_status: [], plugin_update: ['id'], plugin_migrate: [], plugin_install: ['id'], plugin_remove: ['id'], plugin_job: ['job'], apply: ['rev', 'patch', 'files'],
	zapret2_status: [], zapret2_results: ['key'], zapret2_test: ['mode', 'extra', 'domains', 'custom'], zapret2_stop: [], zapret2_apply: ['key', 'name', 'group'],
	zapret2_auto: ['time', 'mode', 'youtube', 'nochange', 'run'], zapret2_install: ['update'], zapret2_clear: ['key'], zapret2_game: ['variant', 'fake', 'xtreme'], zapret2_discord: ['on'],
	zapret2_service: ['action'], zapret2_log: [], zapret2_latest: ['force'], zapret2_exclude: [], zapret2_exclude_set: ['text', 'fetch'], zapret2_conf: ['action'],
	remote_status: [], remote_journal: ['limit'], remote_set: ['enabled', 'label', 'host', 'profile'], remote_pair: [],
	remote_confirm: ['id', 'sas', 'role', 'days', 'name'], remote_cancel: ['id'], remote_revoke: ['id'],
	telegram_get: [], telegram_set: ['enabled', 'token', 'chat', 'name', 'events'], telegram_test: [],
	warp_zm_status: [], spec_history: [], spec_history_get: ['id'], warp_zm: ['cmd', 'count', 'repick', 'minutes', 'cfg'],
	select: ['group', 'member', 'auto'], subs: [], sub_set: ['path', 'every'], sub_refresh: ['path'], fetch_lists: [], lists_source: ['url', 'reset'], list_view: ['name', 'list', 'q', 'limit'], engine: ['action']
};

// Unbatched calls with a long timeout: they download, install or rebuild.
var longCalls = ['zm_migrate_preview', 'sub_refresh', 'core_status', 'core_install', 'update_status', 'awg_status', 'awg_install', 'node_ping',
	'zapret2_apply', 'zapret2_game', 'zapret2_discord', 'zapret2_service', 'zapret2_latest', 'zapret2_exclude_set', 'zapret2_conf', 'warp_zm', 'telegram_test', 'apply', 'fetch_lists'];

function loadBundle() {
	if (!bundle) {
		var script = E('script', { src: L.resource('steer-ui/app.js') + '?v=@STEER_ASSET_VERSION@', async: true });
		var style = E('link', { rel: 'stylesheet', href: L.resource('steer-ui/app.css') + '?v=@STEER_ASSET_VERSION@' });
		function load(node) {
			return new Promise(function(resolve, reject) {
				node.onload = resolve;
				node.onerror = reject;
				document.head.appendChild(node);
			});
		}
		bundle = Promise.all([load(script), load(style)]).then(function() {
			if (!window.SteerLuci || typeof window.SteerLuci.mount !== 'function')
				throw new Error('Steer bundle did not register');
			return window.SteerLuci.mount;
		}).catch(function(error) {
			script.remove(); style.remove(); bundle = null;
			throw error;
		});
	}
	return bundle;
}

return view.extend({
	handleSave: null,
	handleSaveApply: null,
	handleReset: null,
	// Do not make LuCI wait for the bundle: render the node at once and mount when assets are ready.
	load: function() { return { bundle: loadBundle() }; },
	render: function(data) {
		var node = E('div', { style: 'position:relative' }), mount = null;
		data.bundle.then(function(m) {
			mount = m;
			if (node.isConnected && !dispose) dispose = mount(node, bridge);
		}, function() {
			node.replaceChildren(E('p', { 'class': 'alert-message error' }, _('Unable to load Steer UI assets.')));
		});
		var bridge = {};
		Object.keys(methodArgs).forEach(function(method) {
			var keys = methodArgs[method];
			var migration = method === 'zm_migrate_apply' || method === 'zm_migrate_undo' || method === 'takeover_apply' || method === 'takeover_reset';
			var longCall = migration || method.indexOf('amnezia_') === 0 || method.indexOf('xsteer_') === 0 || longCalls.indexOf(method) >= 0;
			var call = rpc.declare({ object: 'steer-ui', method: method, params: keys, reject: true, nobatch: longCall });
			bridge[method] = function(args) {
				var values = keys.map(function(key) { return args && args[key]; });
				if (!longCall || !L.env) return call.apply(null, values);
				// LuCI reads rpctimeout synchronously when starting an unbatched request.
				// Leave the rest of the panel (including polling) at its own timeout.
				var timeout = L.env.rpctimeout;
				L.env.rpctimeout = Math.max(timeout || 0, migration ? 180 : 65);
				try { return call.apply(null, values); }
				finally { if (timeout === undefined) delete L.env.rpctimeout; else L.env.rpctimeout = timeout; }
			};
		});
		var access = rpc.declare({ object: 'session', method: 'access', params: ['scope', 'object', 'function'], reject: true });
		bridge.write_access = function(args) {
			var method = args && args.method;
			// Any known method is asked for by name; anything else falls back to the apply right.
			return L.env ? access('ubus', 'steer-ui', methodArgs.hasOwnProperty(method) ? method : 'apply') : undefined;
		};
		var dispose;
		var observer = new MutationObserver(function() {
			if (node.isConnected && !dispose && mount) dispose = mount(node, bridge);
			else if (!node.isConnected && dispose) cleanup();
		});
		function cleanup() {
			observer.disconnect();
			window.removeEventListener('pagehide', onHide);
			if (dispose) dispose();
		}
		function onHide(event) { if (!event.persisted) cleanup(); }
		observer.observe(document.body, { childList: true, subtree: true });
		window.addEventListener('pagehide', onHide);
		return node;
	}
});
