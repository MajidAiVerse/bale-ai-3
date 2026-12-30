/** Bale to TeamManager private queue, only explicit loopback service configuration. */
export type BridgeIdentity = { source:string; chatId:number; userId:number; updateId:number; messageDate?:number };
export type BridgeReceipt = {jobId:string; status:"complete"|"failed"; reply:string};
export class BridgePending extends Error {constructor(){super("teammanager_reply_pending");}}
export class BridgeChallengeAccepted extends Error {constructor(){super("owner_challenge_verified");}}
export class BridgeRejected extends Error {constructor(code:string){super(code);}}
export function bridgeConfigured():boolean {
  return Boolean(process.env.BALE_TEAMMANAGER_BRIDGE_URL || process.env.BALE_TEAMMANAGER_BRIDGE_TOKEN);
}
function identityPath(i:BridgeIdentity):string {
  if(!/^[a-f0-9]{24}$/.test(i.source)||!Number.isSafeInteger(i.chatId)||i.chatId<=0||
     i.userId!==i.chatId||!Number.isSafeInteger(i.updateId)||i.updateId<0) throw new BridgeRejected("invalid_bridge_identity");
  return `/internal/bale/v1/${i.source}/${i.chatId}/${i.userId}/${i.updateId}`;
}
export function bridgeClient(config={url:process.env.BALE_TEAMMANAGER_BRIDGE_URL||"",token:process.env.BALE_TEAMMANAGER_BRIDGE_TOKEN||""}, fetchImpl=fetch) {
  const base=new URL(config.url);
  if(base.protocol!=="http:"||base.hostname!=="127.0.0.1"||base.username||base.password||base.pathname!=="/"||base.search||base.hash||config.token.length<32)
    throw new BridgeRejected("bridge_config_invalid");
  async function call(path:string,body?:URLSearchParams) {
    const res=await fetchImpl(base.origin+path,{method:body?"POST":"GET",headers:{authorization:`Bearer ${config.token}`},body,redirect:"error",signal:AbortSignal.timeout(10000)});
    if([401,403,404].includes(res.status))throw new BridgeRejected("bridge_scope_rejected");
    if(!res.ok)throw Error("bridge_transport_unavailable");
    const data=await res.json();
    if(data?.ok!==true)throw Error("bridge_invalid_receipt");
    return data;
  }
  async function read(i:BridgeIdentity,jobId:string):Promise<BridgeReceipt> {
    if(!/^[a-f0-9]{32}$/.test(jobId))throw new BridgeRejected("bridge_invalid_job");
    const data=await call(identityPath(i)+"/jobs/"+jobId);
    if(["queued","sending","thinking","working"].includes(data.status))throw new BridgePending();
    if(data.status==="failed"||data.status==="cancelled")return {jobId,status:"failed",reply:"دریافت پاسخ با مشکل مواجه شد؛ لطفاً بعداً دوباره تلاش کنید."};
    if(data.status==="complete"&&typeof data.reply==="string"&&data.reply.trim())return {jobId,status:"complete",reply:data.reply};
    throw new BridgeRejected("bridge_terminal_reply_missing");
  }
  return {async health():Promise<boolean>{
    const data=await call("/internal/bale/v1/health");
    return data.transport==="teammanager"&&data.ready===true;
  },async reply(i:BridgeIdentity,text:string):Promise<BridgeReceipt>{
    const form=new URLSearchParams({text});
    if(Number.isSafeInteger(i.messageDate)&&Number(i.messageDate)>0)form.set("message_date",String(i.messageDate));
    const data=await call(identityPath(i)+"/send",form);
    if(data.challenge_verified===true)throw new BridgeChallengeAccepted();
    return read(i,String(data.job_id||""));
  },read};
}

let bridgeHealthCache:{at:number;ok:boolean}|undefined;
export async function bridgeHealth(force=false):Promise<boolean>{
  if(!bridgeConfigured())return false;
  if(!force&&bridgeHealthCache&&Date.now()-bridgeHealthCache.at<10000)return bridgeHealthCache.ok;
  let ok=false;try{ok=await bridgeClient().health();}catch{/* no inference, no fallback */}
  bridgeHealthCache={at:Date.now(),ok};return ok;
}
