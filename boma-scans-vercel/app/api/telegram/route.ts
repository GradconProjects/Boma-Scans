import {handleCommand} from "@/app/server/telegram-controls";
import {marketRead,bars} from "@/app/server/market-analysis";
import { NextRequest, NextResponse } from "next/server";
import { env } from "@/app/server/env";
import { getOwnerUser } from "@/app/server/owner-auth";
import { GET as bybit } from "@/app/api/bybit/route";
import { analyzeMarket, analyzeBtcRelationship, normalizeTicker, contextIntervals, INTERVAL_MS, type Candle } from "@/app/lib/market";
import { restoreEntryExecutionPlan, entryExecutionBlocker } from "@/app/lib/entry-execution";
import { appLink, parseSignalLedger, renderTelegramHtml, telegramSignalHtml } from "@/app/lib/signal-alerts";
import { keyboardRows, signalButtons, type TelegramButton } from "@/app/lib/telegram-events";
import { majorEventGate, tradingWindowGate } from "@/app/lib/push-policy";
import { pushSettings, savePushSettings } from "@/app/server/push-settings";
import { whaleAlignment } from "@/app/server/whale-align";
import { scannerRowFromAnalysis } from "@/app/lib/market";
import { telegramCall, telegramChunks } from "@/app/server/telegram";
import { memory, recordKey } from "@/app/server/memory-store";
import { cronKey } from "@/app/server/cron-auth";
import { ensureSchedule } from "@/app/server/cron-schedule";
export const dynamic="force-dynamic";

const reply=(body:unknown,status=200)=>NextResponse.json(body,{status,headers:{"Cache-Control":"no-store"}});
type Config={chatId:string;enabled:boolean};
async function readRecord(userId:string,key:string):Promise<{payload:string}|null>{
  if(env.DB)return env.DB.prepare("SELECT payload FROM account_records WHERE user_id=? AND record_key=?").bind(userId,key).first<{payload:string}>();
  const row=memory().records.get(recordKey(userId,key));return row?{payload:row.payload}:null;
}
async function writeRecord(userId:string,key:string,payload:string){
  if(env.DB){await env.DB.prepare("INSERT INTO account_records(user_id,record_key,payload,revision,updated_at) VALUES(?,?,?,1,?) ON CONFLICT(user_id,record_key) DO UPDATE SET payload=excluded.payload,revision=account_records.revision+1,updated_at=excluded.updated_at").bind(userId,key,payload,Date.now()).run();return;}
  const store=memory().records,id=recordKey(userId,key),current=store.get(id);
  store.set(id,{payload,revision:(current?.revision??0)+1,updatedAt:Date.now()});
}
async function configuration(userId:string,email:string):Promise<Config|null>{
  const row=await readRecord(userId,"telegram");
  // TELEGRAM_OWNER_EMAIL is optional on single-owner hosting; when set, only that owner gets the default destination.
  if(env.TELEGRAM_OWNER_EMAIL && email.toLowerCase()!==env.TELEGRAM_OWNER_EMAIL.toLowerCase())return null;
  return row ? JSON.parse(row.payload) : env.TELEGRAM_CHAT_ID ? {chatId:env.TELEGRAM_CHAT_ID,enabled:true} : null;
}
export async function GET(request:NextRequest) {
  const user=await getOwnerUser();if(!user)return reply({error:"Sign in at /login to configure Telegram."},401);
  const config=await configuration(user.userId,user.email);
  let senders:unknown=[];
  try {const raw=await readRecord(user.userId,"telegram-senders");senders=raw?JSON.parse(raw.payload):[];} catch { /* none yet */ }
  // Which bot does the configured token belong to? (so the owner messages the right one)
  let bot:string|null=null;
  if(env.TELEGRAM_BOT_TOKEN){try {const me=await telegramCall(env.TELEGRAM_BOT_TOKEN,"getMe",{}) as {username?:string}|undefined;bot=me?.username??null;} catch { bot=null; }}
  let server:{lastRunAt?:number;autoMonitored?:string[];inTrade?:string[];armed?:unknown[];skipped?:string[];lastError?:string}={};
  try {const raw=await readRecord(user.userId,"monitor-memory");if(raw){const parsed=JSON.parse(raw.payload) as {lastRunAt?:number;autoMonitored?:string[];lastError?:string;symbols?:Record<string,{armed?:unknown;skipped?:string}>};server={lastRunAt:parsed.lastRunAt,autoMonitored:parsed.autoMonitored??[],inTrade:Object.entries(parsed.symbols??{}).filter(([,m])=>m.armed).map(([s])=>s),armed:Object.values(parsed.symbols??{}).map(m=>m.armed).filter(Boolean),skipped:Object.entries(parsed.symbols??{}).filter(([,m])=>m.skipped&&!m.armed).map(([,m])=>m.skipped as string),lastError:parsed.lastError};}} catch { /* none yet */ }
  let lastScan:{at:number;ms:number;scanned:number;universe:number;skipped:number;qualified:string[];held:string[];sent:number;problems:number}|null=null;
  try {const raw=await readRecord(user.userId,"scan-last-run");if(raw)lastScan=JSON.parse(raw.payload);} catch { /* none yet */ }
  const key=await cronKey();
  const origin=request?.nextUrl?.origin??"";
  const schedule=config?.enabled?await ensureSchedule(origin,request?.nextUrl?.searchParams.get("schedule")==="retry").catch(()=>null):null;
  // What actually went out: the last deliveries, newest first (keys name the source).
  let deliveries:Array<{key:string;status:string;at:number}>=[];
  try { if(env.DB) deliveries=(await env.DB.prepare("SELECT signal_key AS key,status,created_at AS at FROM telegram_deliveries WHERE user_id=? ORDER BY created_at DESC LIMIT 60").bind(user.userId).all<{key:string;status:string;at:number}>()).results; } catch { /* diagnostics only */ }
  return reply({lastScan,configured:!!env.TELEGRAM_BOT_TOKEN,chatId:config?.chatId??"",enabled:config?.enabled??false,persistent:!!env.DB,senders,bot,server,cron:key?{monitorUrl:origin+"/api/cron/monitor?key="+key,scanUrl:origin+"/api/cron/scan?key="+key,derived:!process.env.CRON_SECRET,schedule}:null,deliveries,push:{...await pushSettings(),window:tradingWindowGate(Date.now(),(await pushSettings()).tradingWindows)}});
}
export async function POST(request:NextRequest) {
  const user=await getOwnerUser();if(!user)return reply({error:"Sign in at /login to configure Telegram."},401);
  if(request.headers.get("origin") && request.headers.get("origin")!==request.nextUrl.origin)return reply({error:"Origin rejected."},403);
  if(!env.TELEGRAM_BOT_TOKEN)return reply({error:"Telegram is not configured: add TELEGRAM_BOT_TOKEN in Vercel (Settings → Environment Variables), then Redeploy."},503);
  let body;
  try {const raw=await request.text();if(raw.length>120000)return reply({error:"Request too large."},413);body=JSON.parse(raw);}catch{return reply({error:"Invalid request."},400);}
  if(!body || typeof body!=="object")return reply({error:"Invalid request."},400);
  try {
    if(body.action==="connect") {
      if(typeof body.chatId!=="string" || !/^-?\d{5,20}$/.test(body.chatId))return reply({error:"Enter your numeric Telegram chat ID."},400);
      await telegramCall(env.TELEGRAM_BOT_TOKEN,"sendMessage",{chat_id:body.chatId,text:"✅ Boma Main Scan connected. Qualified scan alerts will include fixed entry, stop, five targets, technical reasoning and cancellation rules. Keep the scanner open for automatic delivery. No Bybit orders are placed."});
      const config={chatId:body.chatId,enabled:true};
      await writeRecord(user.userId,"telegram",JSON.stringify(config));
      return reply({message:env.DB?"Connected. Test message delivered.":"Connected. Test message delivered. No database is connected, so also set TELEGRAM_CHAT_ID="+body.chatId+" in Vercel to keep this after a restart.",enabled:true});
    }
    const config=await configuration(user.userId,user.email);
    if(body.action==="disable") {
      if(config) await writeRecord(user.userId,"telegram",JSON.stringify({...config,enabled:false}));
      return reply({message:"Telegram alerts disabled."});
    }
    if(body.action==="menu" && config) {await handleCommand(user.userId,config.chatId,"/menu",request.nextUrl.origin);return reply({message:"Telegram controls sent."});}
    if(body.action==="monitor-set"||body.action==="clear-monitored") {
      let memoryRec:{symbols?:Record<string,{armed?:unknown}>;autoMonitored?:string[];autoMonitoredAt?:Record<string,number>;ignored?:string[]}={};
      try{const raw=await readRecord(user.userId,"monitor-memory");if(raw)memoryRec=JSON.parse(raw.payload);}catch{/* fresh */}
      const auto=new Set(memoryRec.autoMonitored??[]);const ignored=new Set(memoryRec.ignored??[]);const symbols=memoryRec.symbols??{};
      if(body.action==="clear-monitored"){for(const s of auto)ignored.add(s);auto.clear();for(const s of Object.keys(symbols))if(!symbols[s].armed)delete symbols[s];memoryRec.autoMonitoredAt={};}
      else {const symbol=String(body.symbol??"").toUpperCase();if(!/^[A-Z0-9]{2,24}USDT$/.test(symbol))return reply({error:"Invalid symbol."},400);
        if(body.on){auto.add(symbol);ignored.delete(symbol);memoryRec.autoMonitoredAt={...(memoryRec.autoMonitoredAt??{}),[symbol]:Date.now()};}
        else {auto.delete(symbol);ignored.add(symbol);if(symbols[symbol]&&!symbols[symbol].armed)delete symbols[symbol];if(memoryRec.autoMonitoredAt)delete memoryRec.autoMonitoredAt[symbol];}}
      await writeRecord(user.userId,"monitor-memory",JSON.stringify({...memoryRec,symbols,autoMonitored:Array.from(auto).slice(0,12),ignored:Array.from(ignored).slice(-60)}));
      return reply({autoMonitored:Array.from(auto),ignored:Array.from(ignored)});
    }
    if(body.action==="windows") {
      const mode=body.mode==="ALL"?"ALL":"BACKTESTED";
      return reply({push:await savePushSettings({tradingWindows:mode}),window:tradingWindowGate(Date.now(),mode)});
    }
    if(body.action==="events") {
      return reply({sent:0,blocked:Array.isArray(body.events)?body.events.length:0,message:"Automatic Telegram follow-ups are off. Whale System 2 screenshot reports are the only automatic messages."});
    }
    if(body.action!=="signals")return reply({error:"Unknown Telegram action."},400);
    return reply({sent:0,message:"Automatic scanner entry signals are not sent to Telegram. Whale System 2 screenshot reports are the only automatic messages."});
  } catch(error) {return reply({error:(error instanceof Error && error.message?error.message:"Telegram or fresh market analysis is unavailable.")+" No delivery was confirmed."},502);}
}
