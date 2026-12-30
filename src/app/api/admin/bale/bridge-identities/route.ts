import {timingSafeEqual} from "node:crypto";
import {NextRequest} from "next/server";
import {requireAdmin} from "@/lib/auth";
import {json,withRoute} from "@/lib/http";
import {getSettings} from "@/lib/settings";
import {sha256} from "@/lib/crypto";
import {pool} from "@/db";
export const runtime="nodejs";
export const GET=withRoute(async()=>{
 await requireAdmin(); const {bale}=await getSettings();
 if(!bale.token)return json({ok:true,source:null,identities:[]});
 const source=sha256(bale.token).slice(0,24);
 const result=await pool.query("select i.chat_id::text as chat_id,i.display_name,(select max((j.payload->>'updateId')::bigint)::text from job_records j where j.conversation_id=i.conversation_id and j.type='bale.inbound' and j.payload->>'source'=$2 and j.payload->>'updateId' ~ '^[0-9]{1,16}$') as last_update from channel_identities i join conversations c on c.id=i.conversation_id where i.channel='bale' and i.chat_id=i.external_user_id and i.chat_id>0 and c.external_key like $1 order by i.last_seen_at desc limit 200",[source+":%",source]);
 return json({ok:true,source,identities:result.rows});
});

// Only existing local TeamManager bridge service can attest an exact cutover frontier.
export const POST=withRoute(async(req:NextRequest)=>{
 const key=process.env.BALE_TEAMMANAGER_BRIDGE_TOKEN||"",raw=req.headers.get("authorization")||"",expected="Bearer "+key;
 let local:URL;try{local=new URL(process.env.APP_BASE_URL||"");}catch{return json({ok:false,error:"unauthorized"},{status:401});}
 if(key.length<32||local.protocol!=="http:"||local.hostname!=="127.0.0.1"||req.headers.get("host")!==local.host||req.headers.get("cookie")||req.headers.get("forwarded")||!([null,"127.0.0.1"].includes(req.headers.get("x-forwarded-for")))||!([null,local.host].includes(req.headers.get("x-forwarded-host")))||!([null,local.port].includes(req.headers.get("x-forwarded-port")))||!([null,"http"].includes(req.headers.get("x-forwarded-proto")))||Buffer.byteLength(raw)!==Buffer.byteLength(expected)||!timingSafeEqual(Buffer.from(raw),Buffer.from(expected)))return json({ok:false,error:"unauthorized"},{status:401});
 const data=await req.json().catch(()=>null);
 if(!data||Object.keys(data).sort().join(",")!=="chat_id,source,user_id"||typeof data.source!=="string"||!Number.isSafeInteger(data.chat_id)||data.chat_id<=0||data.chat_id!==data.user_id)return json({ok:false,error:"invalid_identity"},{status:400});
 const {bale}=await getSettings();
 if(!bale.token||data.source!==sha256(bale.token).slice(0,24))return json({ok:false,error:"unknown_source"},{status:403});
 const row=await pool.query("select max((j.payload->>'updateId')::bigint)::text as last_update from job_records j join channel_identities i on i.conversation_id=j.conversation_id where i.channel='bale' and i.chat_id=$1 and i.external_user_id=$1 and j.type='bale.inbound' and j.payload->>'source'=$2 and j.payload->>'updateId' ~ '^[0-9]{1,16}$'",[data.chat_id,data.source]);
 const mark=row.rows[0]?.last_update;
 if(typeof mark!=="string"||!Number.isSafeInteger(Number(mark)))return json({ok:false,error:"missing_frontier"},{status:409});
 return json({ok:true,last_update:Number(mark)});
});
