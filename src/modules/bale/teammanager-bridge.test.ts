import {describe,it,expect,vi} from "vitest";
import {bridgeClient,BridgePending,BridgeRejected} from "./teammanager-bridge";
const ident={source:"a".repeat(24),chatId:11,userId:11,updateId:1};
const cfg={url:"http://127.0.0.1:8796",token:"x".repeat(40)};
const job="f".repeat(32);
const resp=(body:unknown,status=200)=>new Response(JSON.stringify(body),{status,headers:{"content-type":"application/json"}});
describe("TeamManager Bale adapter",()=>{
 it("restart/retry uses same durable identity, does not deliver queued reply",async()=>{
   const fetcher=vi.fn().mockResolvedValueOnce(resp({ok:true,job_id:job})).mockResolvedValueOnce(resp({ok:true,status:"queued"})).mockResolvedValueOnce(resp({ok:true,job_id:job,deduplicated:true})).mockResolvedValueOnce(resp({ok:true,status:"complete",reply:"answer"}));
   await expect(bridgeClient(cfg,fetcher).reply(ident,"hello")).rejects.toBeInstanceOf(BridgePending);
   expect(await bridgeClient(cfg,fetcher).reply(ident,"hello")).toEqual({jobId:job,status:"complete",reply:"answer"});
   expect(fetcher.mock.calls[0][0]).toBe(fetcher.mock.calls[2][0]);
   expect(fetcher.mock.calls[0][1].body.toString()).toBe(fetcher.mock.calls[2][1].body.toString());
   expect(fetcher.mock.calls[0][1].redirect).toBe("error");
 });
 it("revocation never becomes an outgoing reply",async()=>{
   const f=vi.fn().mockResolvedValue(resp({},403));
   await expect(bridgeClient(cfg,f).reply(ident,"hello")).rejects.toBeInstanceOf(BridgeRejected);
   expect(f).toHaveBeenCalledTimes(1);
 });
 it("provider failure terminal sanitized",async()=>{
   const f=vi.fn().mockResolvedValueOnce(resp({ok:true,job_id:job})).mockResolvedValueOnce(resp({ok:true,status:"failed",error:"internal-provider-secret"}));
   const out=await bridgeClient(cfg,f).reply(ident,"hello");
   expect(out.status).toBe("failed");expect(out.reply).not.toContain("internal-provider-secret");
 });
 it("requests scope revoked after queue read",async()=>{
   const f=vi.fn().mockResolvedValueOnce(resp({ok:true,job_id:job})).mockResolvedValueOnce(resp({},403));
   await expect(bridgeClient(cfg,f).reply(ident,"hello")).rejects.toBeInstanceOf(BridgeRejected);
 });
 it("never sends credentials away from loopback",()=>expect(()=>bridgeClient({url:"https://evil.invalid",token:cfg.token})).toThrow());
 it("rejects cross-chat identity before requests",async()=>{const f=vi.fn();await expect(bridgeClient(cfg,f).reply({...ident,userId:22},"hello")).rejects.toBeInstanceOf(BridgeRejected);expect(f).not.toHaveBeenCalled()});
 it("never accepts a complete job with no exact reply",async()=>{const f=vi.fn().mockResolvedValueOnce(resp({ok:true,job_id:job})).mockResolvedValueOnce(resp({ok:true,status:"complete",reply:null}));await expect(bridgeClient(cfg,f).reply(ident,"hello")).rejects.toBeInstanceOf(BridgeRejected)});
 it("health is authorized GET without a message body or inference",async()=>{
  const f=vi.fn().mockResolvedValue(resp({ok:true,transport:"teammanager",ready:true}));
  expect(await bridgeClient(cfg,f).health()).toBe(true);
  expect(f.mock.calls[0][0]).toBe("http://127.0.0.1:8796/internal/bale/v1/health");
  expect(f.mock.calls[0][1].body).toBeUndefined();expect(f.mock.calls[0][1].method).toBe("GET");
  const denied=vi.fn().mockResolvedValue(resp({},401));await expect(bridgeClient(cfg,denied).health()).rejects.toBeInstanceOf(BridgeRejected);
 });
});
