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
 const result=await pool.query("select i.chat_id::text as chat_id,i.display_name from channel_identities i join conversations c on c.id=i.conversation_id where i.channel='bale' and i.chat_id=i.external_user_id and i.chat_id>0 and c.external_key like $1 order by i.last_seen_at desc limit 200",[source+":%"]);
 return json({ok:true,source,identities:result.rows});
});
