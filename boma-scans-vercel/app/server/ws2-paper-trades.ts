import { env } from "@/app/server/env";
import { OWNER_ID } from "@/app/server/owner-auth";
import { readOwnerRecord } from "@/app/server/telegram-delivery";
import { freshWindow } from "@/app/server/ws2-trade-monitor";
import { createPaperTrade, evaluatePaperTrade, closePaperAt, type PaperTrade } from "@/app/lib/ws2/paper-trade";
import type { TradePlan } from "@/app/lib/ws2/trade-monitor";
const key=(id:string)=>"ws2-paper:"+id;
const valid=(id:string)=>/^[a-f0-9]{24}[pm]$/.test(id);
function database(){if(!env.DB)throw new Error("Paper trading requires the connected database.");return env.DB;}
export async function paperTrades():Promise<PaperTrade[]>{
  if(!env.DB)return [];
  const rows=await env.DB.prepare("SELECT payload FROM account_records WHERE user_id=? AND record_key LIKE 'ws2-paper:%' ORDER BY updated_at DESC").bind(OWNER_ID).all<{payload:string}>();
  return rows.results.map(r=>JSON.parse(r.payload) as PaperTrade);
}
export async function startPaper(id:string,kind:"pullback"|"market"):Promise<PaperTrade>{
  const db=database();if(!/^[a-f0-9]{24}$/.test(id)||!["pullback","market"].includes(kind))throw new Error("Choose a saved entry plan.");
  const tradeId=id+(kind==="pullback"?"p":"m"),previous=await readOwnerRecord(key(tradeId));if(previous)return JSON.parse(previous);
  if((await paperTrades()).filter(t=>["WAITING","OPEN"].includes(t.status)).length>=20)throw new Error("20 paper trades are active. Close or cancel one first.");
  const raw=await readOwnerRecord("ws2-plan:"+id);if(!raw)throw new Error("Saved plan not found. Analyse the pair again.");
  const settings=JSON.parse(await readOwnerRecord("ws2-settings")??"{}") as {feePct?:number;slippagePct?:number};
  const trade=createPaperTrade(JSON.parse(raw) as TradePlan,kind,Date.now(),settings.feePct??0.055,settings.slippagePct??0.02);
  await db.prepare("INSERT INTO account_records(user_id,record_key,payload,revision,updated_at) VALUES(?,?,?,1,?) ON CONFLICT(user_id,record_key) DO NOTHING").bind(OWNER_ID,key(tradeId),JSON.stringify(trade),Date.now()).run();
  return JSON.parse((await readOwnerRecord(key(tradeId)))!);
}
export async function closePaper(id:string){
  const db=database();if(!valid(id))throw new Error("Unknown paper trade.");
  for(let attempt=0;attempt<3;attempt++){
    const row=await db.prepare("SELECT payload,revision FROM account_records WHERE user_id=? AND record_key=?").bind(OWNER_ID,key(id)).first<{payload:string;revision:number}>();
    if(!row)throw new Error("Paper trade not found.");
    const trade=JSON.parse(row.payload) as PaperTrade;
    if(["CLOSED","CANCELLED"].includes(trade.status))return;
    const window=trade.status==="OPEN"?await freshWindow(trade):null;
    const next=trade.status==="OPEN" ? (window!.gap ? {...trade,status:"REVIEW",reason:"History gap; excluded from results. Review or cancel."} : closePaperAt(trade,window!.price,Date.now(),"Manual paper exit"))
      :{...trade,status:"CANCELLED",reason:"Simulation cancelled by owner"};
    const saved=await db.prepare("UPDATE account_records SET payload=?,revision=revision+1,updated_at=? WHERE user_id=? AND record_key=? AND revision=? RETURNING revision").bind(JSON.stringify(next),Date.now(),OWNER_ID,key(id),row.revision).first();
    if(saved)return;
  }throw new Error("Paper trade changed; try again.");
}
export async function checkPaperTrades(budgetMs=6_000){
  if(!env.DB)return {checked:0};
  const db=env.DB,deadline=Date.now()+budgetMs;
  const trades=(await paperTrades()).filter(t=>["WAITING","OPEN"].includes(t.status)).sort((a,b)=>(a.attemptedAt??a.createdAt)-(b.attemptedAt??b.createdAt));
  let checked=0;
  for(const t of trades){
    if(Date.now()>deadline)break;
    const row=await db.prepare("SELECT payload,revision FROM account_records WHERE user_id=? AND record_key=?").bind(OWNER_ID,key(t.id)).first<{payload:string;revision:number}>();if(!row)continue;
    const current=JSON.parse(row.payload) as PaperTrade;if(!["WAITING","OPEN"].includes(current.status))continue;
    let next:PaperTrade;
    try{next=evaluatePaperTrade(current,await freshWindow(current),Date.now());}
    catch(error){next={...current,error:error instanceof Error?error.message:"Paper price check failed"};}
    next.attemptedAt=Date.now();
    const saved=await db.prepare("UPDATE account_records SET payload=?,revision=revision+1,updated_at=? WHERE user_id=? AND record_key=? AND revision=? RETURNING revision").bind(JSON.stringify(next),Date.now(),OWNER_ID,key(t.id),row.revision).first();
    if(saved)checked++;
  }return {checked};
}

