import { fileURLToPath } from "node:url";
import test from 'node:test';
import assert from 'node:assert/strict';
import ts from 'typescript';
import Module,{createRequire} from 'node:module';
import {readFileSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
const require=createRequire(import.meta.url);
const realModules=new Map();
function loadReal(relative){
 const file=fileURLToPath(new URL('../'+relative,import.meta.url));
 if(realModules.has(file))return realModules.get(file).exports;
 const m=new Module(file);realModules.set(file,m);
 m.require=spec=>spec.startsWith('@/')?loadReal(spec.slice(2)+'.ts'):require(spec);
 m._compile(ts.transpileModule(readFileSync(file,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,file);
 return m.exports;
}
const memoryFile=fileURLToPath(new URL('../app/server/memory-store.ts',import.meta.url));
const memoryMod=new Module(memoryFile);memoryMod.require=require;
memoryMod._compile(ts.transpileModule(readFileSync(memoryFile,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,memoryFile);
const sqlite=new DatabaseSync(':memory:');
sqlite.exec(readFileSync(new URL('../drizzle/0000_stiff_leader.sql',import.meta.url),'utf8'));
sqlite.exec(readFileSync(new URL('../drizzle/0001_abnormal_zemo.sql',import.meta.url),'utf8'));
let user={userId:'alice'};
const env={DB:{prepare(sql){return {async run(){return sqlite.prepare(sql).run();},bind(...args){return {async run(){return sqlite.prepare(sql).run(...args);},async first(){return sqlite.prepare(sql).get(...args)??null;},async all(){return {results:sqlite.prepare(sql).all(...args)};}};}};}}};
const file=fileURLToPath(new URL('../app/api/sync/route.ts',import.meta.url));
const mod=new Module(file);
mod.require=spec=>{
 if(spec==='@/app/server/env')return {env};
 if(spec==='@/app/server/memory-store')return memoryMod.exports;
 if(spec==='@/app/server/owner-auth')return {getOwnerUser:async()=>user};
 if(spec==='@/app/lib/trade-manager')return {parseStoredTrades:value=>JSON.parse(value).filter(item=>item.id&&item.entryPrice>0)};
 return require(spec);
};
mod._compile(ts.transpileModule(readFileSync(file,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,file);
const api=mod.exports;
function request(method,body,origin='https://app.local'){
 return {nextUrl:new URL('https://app.local/api/sync?scope=workspace'),headers:new Headers({origin}),text:async()=>JSON.stringify(body)};
}
const workspace={symbol:'BTCUSDT',interval:'60',style:'DAY'};
test('Account sync rejects anonymous writes and cross-origin requests',async()=>{
 user=null;assert.equal((await api.GET(request('GET'))).status,401);
 assert.equal((await api.PUT(request('PUT',{key:'workspace',value:workspace,revision:0}))).status,401);
 user={userId:'alice'};
 assert.equal((await api.PUT(request('PUT',{key:'workspace',value:workspace,revision:0},'https://other.local'))).status,403);
});
test('Two devices cannot overwrite a shared revision, and users are isolated',async()=>{
 user={userId:'alice'};
 assert.equal((await api.PUT(request('PUT',{key:'workspace',value:workspace,revision:0}))).status,200);
 const first=await (await api.GET(request('GET'))).json();
 assert.equal(first.records[0].revision,1);
 assert.equal((await api.PUT(request('PUT',{key:'workspace',value:{...workspace,symbol:'ETHUSDT'},revision:1}))).status,200);
 assert.equal((await api.PUT(request('PUT',{key:'workspace',value:{...workspace,symbol:'SOLUSDT'},revision:1}))).status,409);
 const final=await (await api.GET(request('GET'))).json();
 assert.equal(final.records[0].value.symbol,'ETHUSDT');
 user={userId:'bob'};assert.deepEqual((await (await api.GET(request('GET'))).json()).records,[]);
 assert.equal((await api.PUT(request('PUT',{key:'workspace',value:workspace,revision:0}))).status,200);
 user={userId:'alice'};assert.equal((await (await api.GET(request('GET'))).json()).records[0].value.symbol,'ETHUSDT');
});
test('Sync rejects invalid symbols, invalid revisions and malformed records',async()=>{
 user={userId:'alice'};
 for(const body of [{key:'workspace',value:{...workspace,symbol:'bad'},revision:1},{key:'workspace',value:workspace,revision:-1},{key:'other',value:workspace,revision:0}]) assert.equal((await api.PUT(request('PUT',body))).status,400);
});

const telegramFile=fileURLToPath(new URL('../app/api/telegram/route.ts',import.meta.url));
const telegramMod=new Module(telegramFile);
telegramMod.require=spec=>{
 if(spec==='@/app/server/env')return {env};
 if(spec==='@/app/server/memory-store')return memoryMod.exports;
 if(spec==='@/app/server/owner-auth')return {getOwnerUser:async()=>user};
 if(spec==='@/app/server/telegram')return {telegramCall:async(...args)=>{telegramSent.push(args);return {};},telegramChunks:text=>[text]};
 if(spec==='@/app/lib/signal-alerts')return loadReal('app/lib/signal-alerts.ts');
 if(spec==='@/app/lib/push-policy')return loadReal('app/lib/push-policy.ts');
 if(spec==='@/app/server/whale-align')return {whaleAlignment:async()=>({stance:'NEUTRAL',detail:'',coin:null})};
 if(spec==='@/app/server/cron-auth')return {cronKey:async()=>"",cronAuthorized:async()=>false};
 if(spec==='@/app/server/cron-schedule')return {ensureSchedule:async()=>null};
 if(spec==='@/app/server/push-settings')return {pushSettings:async()=>({tradingWindows:'ALL'}),savePushSettings:async()=>({tradingWindows:'ALL'})};
 if(spec.startsWith('@/')) return {};
 return require(spec);
};
const telegramSent=[];
telegramMod._compile(ts.transpileModule(readFileSync(telegramFile,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,telegramFile);
test('Default Telegram destination is owner-only and can be disabled persistently',async()=>{
 env.TELEGRAM_BOT_TOKEN='TEST_ONLY';env.TELEGRAM_CHAT_ID='123456';env.TELEGRAM_OWNER_EMAIL='alice@example.test';
 user={userId:'alice',email:'alice@example.test'};
 assert.equal((await (await telegramMod.exports.GET()).json()).enabled,true);
 assert.equal((await telegramMod.exports.POST(request('POST',{action:'disable'}))).status,200);
 assert.equal((await (await telegramMod.exports.GET()).json()).enabled,false);
 user={userId:'other',email:'other@example.test'};
 assert.equal((await (await telegramMod.exports.GET()).json()).chatId,'');
});
test('Monitored-pair and trade follow-ups are pushed to Telegram once per key',async()=>{
 env.TELEGRAM_BOT_TOKEN='TEST_ONLY';env.TELEGRAM_CHAT_ID='123456';env.TELEGRAM_OWNER_EMAIL='alice@example.test';
 user={userId:'alice',email:'alice@example.test'};
 await telegramMod.exports.POST(request('POST',{action:'connect',chatId:'123456'}));
 const before=telegramSent.length;
 // Automatic monitor alerts for a pair the owner has not entered are refused by the quiet policy.
 const blocked=await (await telegramMod.exports.POST(request('POST',{action:'events',events:[{key:'monitor:XYZUSDT:LONG:1:0.9:0:AT TRIGGER',symbol:'XYZUSDT',lines:['🔔 XYZUSDT LONG · AT TRIGGER']}]}))).json();
 assert.equal(blocked.sent,0);assert.equal(blocked.blocked,1,JSON.stringify(blocked));
 // Once the pair is entered (armed on the server), its alerts go through.
 sqlite.prepare("INSERT INTO account_records(user_id,record_key,payload,revision,updated_at) VALUES(?,?,?,1,?)").run('alice','monitor-memory',JSON.stringify({symbols:{ABCUSDT:{armed:{symbol:'ABCUSDT',side:'LONG',planKey:'k',entry:100,stop:95,targets:[101],weights:[100],hit:0,armedAt:1}}}}),Date.now());
 const events=[{key:'monitor:ABCUSDT:LONG:100:95:0:AT TRIGGER',symbol:'ABCUSDT',lines:['🔔 ABCUSDT LONG · AT TRIGGER','📍 Price 100.5','<b>not html</b>']},{key:'bad key',lines:['x']}];
 const first=await (await telegramMod.exports.POST(request('POST',{action:'events',events}))).json();
 assert.equal(first.sent,0,JSON.stringify(first));
 assert.equal(telegramSent.length,before);
 const second=await (await telegramMod.exports.POST(request('POST',{action:'events',events}))).json();
 assert.equal(second.sent,0,'automatic follow-ups stay off');
});
sqlite.exec(readFileSync(new URL('../drizzle/0002_sour_bloodscream.sql',import.meta.url),'utf8'));
const pollFile=fileURLToPath(new URL('../app/api/telegram/poll/route.ts',import.meta.url));
const pollMod=new Module(pollFile);const commands=[];let rejectAcknowledgement=false;const pollCalls=[];
pollMod.require=spec=>{
 if(spec==='@/app/server/env')return {env};
 if(spec==='@/app/server/memory-store')return memoryMod.exports;
 if(spec==='@/app/server/owner-auth')return {getOwnerUser:async()=>user};
 if(spec==='@/app/server/telegram-controls')return {handleCommand:async(...args)=>commands.push(args)};
 if(spec==='@/app/server/telegram-poll'){const f=fileURLToPath(new URL('../app/server/telegram-poll.ts',import.meta.url));const pm=new Module(f);pm.require=pollMod.require;pm._compile(ts.transpileModule(readFileSync(f,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,f);return pm.exports;}
 if(spec==='@/app/server/telegram')return {telegramCall:async(_token,method,body)=>{pollCalls.push({method,body});if(rejectAcknowledgement&&method==='answerCallbackQuery')throw new Error('query is too old');return {};}};
 return require(spec);
};
pollMod._compile(ts.transpileModule(readFileSync(pollFile,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,pollFile);
test('Telegram command processor ignores foreign chats and duplicate updates',async()=>{
 const original=globalThis.fetch;
 user={userId:'alice',email:'alice@example.test'};
 try{
  globalThis.fetch=async()=>({ok:true,json:async()=>({ok:true,result:[
   {update_id:1,message:{text:'/timeframe 2h',date:Math.floor(Date.now()/1000),chat:{id:123456},from:{id:123456}}},
   {update_id:2,message:{text:'/equity 5',date:Math.floor(Date.now()/1000),chat:{id:999999},from:{id:999999}}},
  ]})});
  assert.equal((await pollMod.exports.POST(request('POST'))).status,200);
  assert.equal(commands.length,1);
  assert.equal(commands[0][2],'/timeframe 2h');
  await pollMod.exports.POST(request('POST'));
  assert.equal(commands.length,1);
 }finally{globalThis.fetch=original;}
});

test('Telegram buttons on an old menu still process a fresh user click',async()=>{
 const original=globalThis.fetch;
 user={userId:'alice',email:'alice@example.test'};
 const before=commands.length;
 try{
  globalThis.fetch=async()=>({ok:true,json:async()=>({ok:true,result:[{update_id:3,callback_query:{id:'new-click',data:'tf:4h',from:{id:123456},message:{date:1,chat:{id:123456}}}}]})});
  assert.equal((await pollMod.exports.POST(request('POST'))).status,200);
  assert.equal(commands.length,before+1);
  assert.equal(commands.at(-1)[2],'/timeframe 4h');
 }finally{globalThis.fetch=original;}
});


test('WS2 Telegram callbacks preserve the exact plan choice and custom fill reply',async()=>{
 const original=globalThis.fetch; user={userId:'alice',email:'alice@example.test'};
 const id='a'.repeat(24), before=commands.length;
 try {
  globalThis.fetch=async()=>({ok:true,json:async()=>({ok:true,result:[
   {update_id:4,callback_query:{id:'entry-click',data:'ws2enter:'+id+':m',from:{id:123456},message:{date:1,chat:{id:123456}}}},
   {update_id:5,message:{text:'101.25',date:Math.floor(Date.now()/1000),chat:{id:123456},from:{id:123456},reply_to_message:{text:'WS2 fill '+id+' p'}}},
   {update_id:6,callback_query:{id:'close-click',data:'ws2close:'+id+'m',from:{id:123456},message:{date:1,chat:{id:123456}}}},
   {update_id:7,callback_query:{id:'pause-click',data:'ws2pause:'+id+'p',from:{id:123456},message:{date:1,chat:{id:123456}}}},
   {update_id:8,callback_query:{id:'resume-click',data:'ws2resume:'+id+'p',from:{id:123456},message:{date:1,chat:{id:123456}}}},
  ]})});
  await pollMod.exports.POST(request('POST'));
  assert.deepEqual(commands.slice(before).map(c=>c[2]),['/ws2enter '+id+' m','/ws2enter '+id+' p 101.25','/ws2close '+id+'m','/ws2pause '+id+'p','/ws2resume '+id+'p']);
 } finally {globalThis.fetch=original;}
});

test('Expired Telegram acknowledgements do not discard monitor buttons or subsequent updates',async()=>{
 const original=globalThis.fetch;const before=commands.length;const callsBefore=pollCalls.length;
 user={userId:'alice',email:'alice@example.test'};rejectAcknowledgement=true;
 try{
  globalThis.fetch=async()=>({ok:true,json:async()=>({ok:true,result:[
   {update_id:100,callback_query:{id:'expired-monitor',data:'ws2fill:'+ 'a'.repeat(24)+':p',from:{id:123456},message:{date:1,chat:{id:123456}}}},
   {update_id:101,callback_query:{id:'expired-list',data:'tradecentre',from:{id:123456},message:{date:1,chat:{id:123456}}}},
  ]})});
  const response=await pollMod.exports.POST(request('POST'));assert.equal(response.status,200);
  assert.ok(pollCalls.slice(callsBefore).some(c=>c.method==='sendMessage'&&c.body.reply_markup.force_reply&&c.body.text.includes('WS2 fill')));
  assert.equal(commands.length,before+1);assert.equal(commands.at(-1)[2],'/tradecentre');
  await pollMod.exports.POST(request('POST'));assert.equal(commands.length,before+1,'duplicate click remains deduplicated');
 }finally{globalThis.fetch=original;rejectAcknowledgement=false;}
});
