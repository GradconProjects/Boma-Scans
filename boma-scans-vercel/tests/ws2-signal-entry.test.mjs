import test from "node:test";
import assert from "node:assert/strict";
import {fileURLToPath} from "node:url";
import {readFileSync} from "node:fs";
import Module,{createRequire} from "node:module";
import ts from "typescript";
const require=createRequire(import.meta.url);
function load(name){const file=fileURLToPath(new URL("../app/lib/ws2/"+name,import.meta.url)),m=new Module(file);m.require=require;m._compile(ts.transpileModule(readFileSync(file,"utf8"),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,file);return m.exports;}
const gate=load("signal-entry.ts"),{describeSignalSetup}=load("engine.ts");
const lv={entry:100,entryLow:99,entryHigh:101,stop:90,targets:[{price:110},{price:120}]};
test("Usable entry checks require the full zone, directional stop and ordered targets",()=>{
 assert.equal(gate.hasUsableEntryPlan("LONG",lv),true);
 for(const change of [{entry:0},{entry:NaN},{entryLow:102},{stop:101},{targets:[]},{targets:"invalid"},{targets:[{price:100.5}]},{targets:[{price:120},{price:110}]}])
  assert.equal(gate.hasUsableEntryPlan("LONG",{...lv,...change}),false);
 assert.equal(gate.hasUsableEntryPlan("SHORT",{...lv,stop:110,targets:[90,80]}),true);
 assert.equal(gate.hasUsableEntryPlan(null,lv),false);
});
test("Waiting entries qualify without being ENTRY READY; no-direction and invalidated readings do not",()=>{
 const reading={side:"LONG",plans:{LONG:{pullback:lv,market:null}},status:"AWAITING PULLBACK"};
 assert.equal(gate.hasSignalEntry(reading),true);
 for(const status of ["AWAITING CONFIRMATION","SETUP FORMING","CHASING RISK"])assert.equal(gate.hasSignalEntry({...reading,status}),true);
 for(const status of ["NO TRADE","DATA UNAVAILABLE","WATCHING","INVALIDATED","EXPIRED"])assert.equal(gate.hasSignalEntry({...reading,status}),false);
 assert.equal(gate.hasSignalEntry({...reading,side:null}),false);
 assert.equal(gate.hasSignalEntry({...reading,plans:{LONG:{pullback:null,market:null}}}),false);
 assert.equal(gate.hasLoggedSignalEntry({side:"LONG",status:"AWAITING PULLBACK",plan:{...lv,targets:[110,120]}}),true);
});
test("Signal type uses matching closed-1h events; an opposite event cannot masquerade as CHoCH",()=>{
 const none={bos:"NONE",choch:"NONE",sweep:"NONE"};
 assert.equal(describeSignalSetup("LONG",{...none,choch:"BULLISH"}).type,"CHoCH REVERSAL");
 assert.equal(describeSignalSetup("SHORT",{...none,bos:"BEARISH"}).type,"BREAKOUT / BOS");
 assert.equal(describeSignalSetup("LONG",{...none,sweep:"BULLISH"}).type,"LIQUIDITY SWEEP");
 assert.equal(describeSignalSetup("LONG",{...none,choch:"BEARISH"}).type,"UNCLASSIFIED SETUP");
 assert.equal(describeSignalSetup("SHORT",none,"EXTENDED").type,"PULLBACK / RETEST");
 assert.match(describeSignalSetup("SHORT",none).trigger,/closed 15m.*below.*lower or equal high/);
 assert.equal(describeSignalSetup(null,none).type,"UNCLASSIFIED");
});

