import { hasLoggedSignalEntry } from "@/app/lib/ws2/signal-entry";
import { NextRequest, NextResponse } from "next/server";
import { getOwnerUser } from "@/app/server/owner-auth";
import { allEnteredTrades } from "@/app/server/ws2-trade-monitor";
import { startPaper, closePaper, paperTrades } from "@/app/server/ws2-paper-trades";
import { ws2Log, ws2Board } from "@/app/server/ws2/store";
import { ensureSchedule } from "@/app/server/cron-schedule";
export const dynamic="force-dynamic";
const reply=(body:unknown,status=200)=>NextResponse.json(body,{status,headers:{"Cache-Control":"no-store"}});
export async function GET(){
  if(!await getOwnerUser())return reply({error:"Sign in at /login."},401);
  const [entered,paper,signals,board]=await Promise.all([allEnteredTrades(),paperTrades(),ws2Log(),ws2Board()]);
  return reply({entered,paper,signals:signals.filter(hasLoggedSignalEntry),board:Object.values(board).filter(row=>row.hasSignalEntry===true)});
}
export async function POST(request:NextRequest){
  if(!await getOwnerUser())return reply({error:"Sign in at /login."},401);
  if(request.headers.get("origin")!==request.nextUrl.origin)return reply({error:"Origin rejected."},403);
  if(Number(request.headers.get("content-length"))>2048)return reply({error:"Request too large."},413);
  const text=await request.text();if(text.length>2048)return reply({error:"Request too large."},413);
  try{
    const body=JSON.parse(text) as {action?:string;id?:string;kind?:string};
    if(body.action==="paper-close"){await closePaper(String(body.id??""));return reply({ok:true});}
    if(body.action!=="paper-start"||!["pullback","market"].includes(body.kind??""))return reply({error:"Choose a saved entry plan."},400);
    const trade=await startPaper(String(body.id??""),body.kind as "pullback"|"market");
    const schedule=await ensureSchedule(request.nextUrl.origin).catch(()=>null);
    return reply({trade,schedule});
  }catch(error){return reply({error:error instanceof Error?error.message:"Paper trade unavailable."},400);}
}

