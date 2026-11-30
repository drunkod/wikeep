import { extractFullWikiMarkdownFromRsc } from "./vendor/wikeep/src/parser/deepwikiRscSource";
import { parseFullWiki, parseWikiPage } from "./vendor/wikeep/src/parser/deepwikiWikiParser";
import { parseDeepWikiDomSnapshot } from "./vendor/wikeep/src/parser/deepwikiDomParser";
import { buildCapturePayloadFromDeepWikiSession, extractQueryIdFromUrl, fetchDeepWikiSession } from "./vendor/wikeep/src/api/deepwikiApi";
import { parseWikiUrl } from "./vendor/wikeep/src/shared/wikiUrl";
import { stableHash } from "./vendor/wikeep/src/shared/utils";
import { buildConversationFromSnapshot } from "./vendor/wikeep/src/storage/conversationMapper";
import { exportWikiMarkdown } from "./vendor/wikeep/src/export/markdown/wiki";
import { exportSessionMarkdown } from "./vendor/wikeep/src/export/markdown/session";

declare const GM_getValue: (key:string, fallback?:any)=>any;
declare const GM_setValue: (key:string, value:any)=>void;
declare const GM_deleteValue: (key:string)=>void;
declare const GM_listValues: ()=>string[];
declare const GM_xmlhttpRequest: undefined | ((options:any)=>void);

const PREFIX = "wikeep-webmcp:v1:";
const VERSION = "0.2.1";
const ORIGIN = "https://deepwiki.com";
const MAX_BACKUP_BYTES = 20 * 1024 * 1024;
const now = () => Date.now();
const sleep = (ms:number) => new Promise(resolve=>setTimeout(resolve,ms));
const text = (v:any) => typeof v==="string" ? v : "";
const json = (v:any) => JSON.stringify(v);
const asObject = (v:any) => !!v && typeof v==="object" && !Array.isArray(v);
const validUrl = (v:any) => {try{return new URL(v).origin===ORIGIN;}catch{return false;}};
const slug = (s:string) => s.replace(/[^\p{L}\p{N}._-]+/gu,"-").slice(0,100);
const norm = (s:string) => s.toLowerCase().replace(/^\d+(?:\.\d+)*\.?\s*/,"").replace(/[^\p{L}\p{N}]+/gu,"");
const settingsDefault = {autoCaptureEnabled:false,autoRefreshWikiPages:false};
type Settings = typeof settingsDefault;
type Entry = {type:"wiki",page:any,verification?:any}|{type:"session",conversation:any,messages:any[],pending:boolean};

export function rscFromDocument(doc:Document) {
  const chunks:string[]=[];
  for(const script of doc.querySelectorAll("script")) {
    const m=/^\s*(?:self|window)\.__next_f\.push\(([\s\S]+)\)\s*;?\s*$/.exec(script.textContent||"");
    if(!m) continue;
    try {
      const row=JSON.parse(m[1]);
      if(Array.isArray(row)&&row[0]===1&&typeof row[1]==="string")chunks.push(row[1]);
    } catch { /* Do not execute arbitrary scripts. */ }
  }
  return chunks.join("");
}
export function outline(doc:Document, url:string) {
  const parts=parseWikiUrl(url);
  if(!parts)return [];
  const prefix="/"+parts.owner+"/"+parts.repo+"/";
  const seen=new Set<string>(); const result:{title:string,url:string}[]=[];
  for(const a of doc.querySelectorAll("a[href]")){
    try{
      const u=new URL(a.getAttribute("href")!,url);
      const title=(a.textContent||"").trim();
      if(u.origin!==ORIGIN || !u.pathname.startsWith(prefix) || !/^\d+(?:\.\d+)*-/.test(u.pathname.slice(prefix.length)) || !title || seen.has(u.pathname))continue;
      seen.add(u.pathname);result.push({title,url:u.origin+u.pathname});
    }catch{}
  }
  return result;
}
export function verifyMarkdown(md:string,toc:{title:string,url:string}[]){
  // Ignore headings inside code fences; match all known chapter headings in order.
  let fence:string|null=null; const headings:string[]=[];
  for(const line of md.split("\n")){
    const fm=/^\s{0,3}(`{3,}|~{3,})/.exec(line);
    if(fm){if(!fence)fence=fm[1];else if(fm[1][0]===fence[0]&&fm[1].length>=fence.length)fence=null;continue;}
    if(fence)continue;
    const h=/^#\s+(.+?)\s*$/.exec(line);if(h)headings.push(norm(h[1]));
  }
  let last=-1;const missing:string[]=[];
  for(const t of toc){const i=headings.indexOf(norm(t.title),last+1);if(i<0)missing.push(t.title);else last=i;}
  return {expected:toc.length,matched:toc.length-missing.length,missing,complete:toc.length>0&&missing.length===0,characters:md.length,bytes:new TextEncoder().encode(md).length,mermaidBlocks:(md.match(/^```mermaid\s*$/gm)||[]).length};
}
function canonicalWikiUrl(url:string){
  const u=new URL(url);
  if(u.origin!==ORIGIN)throw Error("Open a DeepWiki repository first.");
  u.hash="";u.search="";
  return u.href;
}
function rootUrl(url:string){
  const p=parseWikiUrl(canonicalWikiUrl(url));if(!p)throw Error("Open a DeepWiki repository first.");
  return ORIGIN+"/"+encodeURIComponent(p.owner)+"/"+encodeURIComponent(p.repo);
}
function indexCommit(doc:Document){
  for(const a of doc.querySelectorAll("a[href]")){const m=(a.getAttribute("href")||"").match(/\/commits\/([0-9a-f]{7,40})(?:[/?#]|$)/i);if(m)return m[1];}
  return undefined;
}
async function sourceDocument(url:string){
  const root=rootUrl(url);
  const local=location.origin===ORIGIN && location.pathname.replace(/\/$/,"")===new URL(root).pathname;
  if(local){
    const raw=rscFromDocument(document),toc=outline(document,root);
    const md=extractFullWikiMarkdownFromRsc(raw);
    if(md&&verifyMarkdown(md,toc).complete)return {doc:document,raw,toc,root};
  }
  // Exactly one ordinary same-origin repository request; no section crawl.
  const response=await fetch(root,{credentials:"same-origin",headers:{Accept:"text/html"},cache:"no-store",signal:AbortSignal.timeout(20000)});
  if(!response.ok||new URL(response.url).origin!==ORIGIN)throw Error("Repository source unavailable: "+response.status);
  const doc=new DOMParser().parseFromString(await response.text(),"text/html");
  const raw=rscFromDocument(doc),toc=outline(doc,root);
  return {doc,raw,toc,root};
}
async function captureFull(url=location.href){
  const {doc,raw,toc,root}=await sourceDocument(url);
  const md=extractFullWikiMarkdownFromRsc(raw);
  if(!md)throw Error("Wikeep RSC parser found no complete wiki Markdown.");
  const verification=verifyMarkdown(md,toc);
  if(!verification.complete)throw Error("Incomplete full wiki: "+json(verification));
  const parts=parseWikiUrl(root)!;
  // Reuse Wikeep full-wiki snapshot builder; fallback only for inert DOM metadata.
  const snap=parseFullWiki(doc,root,raw)??{owner:parts.owner,repo:parts.repo,kind:"full-wiki",sectionPath:"__full-wiki",title:parts.owner+"/"+parts.repo+" Full Wiki",url:root+"#wikeep-full-wiki",capturedAt:now(),relatedSections:toc.map(t=>new URL(t.url).pathname)};
  return {snapshot:{...snap,markdown:md,markdownSource:"rsc",contentHash:stableHash(md),wordCount:md.split(/\s+/).filter(Boolean).length,hasDiagrams:verification.mermaidBlocks>0,indexedCommit:indexCommit(doc)||snap.indexedCommit},verification};
}
async function capturePage(url=location.href){
  url=canonicalWikiUrl(url);
  if(!parseWikiUrl(url)||!validUrl(url))throw Error("Open a DeepWiki wiki page first.");
  const {raw}=await sourceDocument(url);
  const live=new URL(location.href).pathname===new URL(url).pathname;
  let doc=document;
  if(!live){
    const response=await fetch(url,{credentials:"same-origin",signal:AbortSignal.timeout(20000)});
    if(!response.ok||new URL(response.url).origin!==ORIGIN)throw Error("Page unavailable");
    doc=new DOMParser().parseFromString(await response.text(),"text/html");
  }
  const snap=parseWikiPage(doc,url,raw);
  if(!snap)throw Error("Wiki page is not ready.");
  return {...snap,indexedCommit:indexCommit(doc)||snap.indexedCommit};
}

function storeAvailable(){return typeof GM_getValue==="function"&&typeof GM_setValue==="function"&&typeof GM_deleteValue==="function"&&typeof GM_listValues==="function";}
function mustStore(){if(!storeAvailable())throw Error("Violentmonkey GM storage unavailable. Install the updated userscript with its declared grants.");}
function key(id:string){return PREFIX+"entry:"+id;}
function get(id:string):Entry|null{mustStore();return GM_getValue(key(id),null);}
function put(id:string,entry:Entry){mustStore();GM_setValue(key(id),entry);}
function entries():Entry[]{mustStore();return GM_listValues().filter(k=>k.startsWith(PREFIX+"entry:")).map(k=>GM_getValue(k,null)).filter(Boolean);}
function getSettings():Settings{mustStore();return {...settingsDefault,...GM_getValue(PREFIX+"settings",{})};}
function updateSettings(patch:any){const next=getSettings();for(const k of Object.keys(settingsDefault) as (keyof Settings)[]){if(typeof patch[k]==="boolean")next[k]=patch[k];}GM_setValue(PREFIX+"settings",next);return next;}
function summary(e:Entry){
  if(e.type==="wiki"){
    const {markdown,...page}=e.page;
    return {type:"wiki",...page,characters:markdown.length,verification:e.verification};
  }
  return {type:"session",...e.conversation,messageCount:e.messages.length,pending:e.pending};
}
function upsertWiki(snapshot:any,verification?:any){
  const id="wiki:"+snapshot.owner+"/"+snapshot.repo+(snapshot.kind==="full-wiki"?"/__full-wiki":snapshot.sectionPath?"/"+snapshot.sectionPath:"");
  const prior=get(id);const old=prior?.type==="wiki"?prior.page:null;
  const rich=(v:any)=>v==="rsc"||v==="fiber";
  const preserve=old&&rich(old.markdownSource)&&!rich(snapshot.markdownSource);
  const changed=!!old&&(old.contentHash!==snapshot.contentHash||old.indexedCommit!==snapshot.indexedCommit||old.markdown!==snapshot.markdown);
  const page={...snapshot,id,source:"deepwiki-wiki",kind:snapshot.kind||"page",repoFullName:snapshot.owner+"/"+snapshot.repo,createdAt:old?.createdAt??now(),updatedAt:preserve?old.updatedAt:now(),lastCheckedAt:now(),isStale:!!(preserve&&changed),schemaVersion:1};
  if(preserve){for(const k of ["markdown","markdownSource","contentHash","indexedCommit","wordCount","hasDiagrams","relatedSections"])page[k]=old[k];}
  const entry:Entry={type:"wiki",page,verification:preserve?prior?.verification:verification};
  put(id,entry);return {entry,created:!old,changed:!!changed&&!preserve,preservedRich:!!preserve};
}
async function readPublicSession(queryId:string){
  // The DeepWiki endpoint is public. Do not copy tokens or auth state from Devin.
  if(typeof GM_xmlhttpRequest==="function"){
    return await new Promise<any>((resolve,reject)=>GM_xmlhttpRequest!({method:"GET",url:"https://api.devin.ai/ada/query/"+encodeURIComponent(queryId),anonymous:true,timeout:15000,responseType:"json",onload:(r:any)=>{try{if(r.status<200||r.status>=300)throw Error("Public session request: "+r.status);resolve(r.response??JSON.parse(r.responseText));}catch(e){reject(e);}},onerror:()=>reject(Error("Public session request failed")),ontimeout:()=>reject(Error("Public session timeout"))}));
  }
  return fetchDeepWikiSession(queryId);
}
async function captureSession(){
  const url=location.href,queryId=extractQueryIdFromUrl(url);
  if(!queryId||!validUrl(url))throw Error("Open a DeepWiki /search/ session first.");
  let snapshot:any,pending:boolean,method:string;
  try{const r=buildCapturePayloadFromDeepWikiSession(await readPublicSession(queryId),url,"deepwiki");snapshot=r.snapshot;pending=r.pending;method="api";}
  catch(error){snapshot=parseDeepWikiDomSnapshot(document,url);if(!snapshot)throw error;pending=true;method="dom";}
  if(location.href!==url)throw Error("Page changed during capture.");
  if(!snapshot.messages.length)throw Error("No session messages.");
  const id="deepwiki:"+queryId;const old=get(id);const existing=old?.type==="session"?old:null;
  if(method==="dom"&&existing&&!existing.pending){return {...summary(existing),method:"stored-api",preservedRich:true};}
  const conversation=buildConversationFromSnapshot(snapshot,existing?.conversation);
  const messages=snapshot.messages.filter((m:any)=>text(m.content).trim()).map((m:any)=>({...m,id:conversation.id+":msg:"+stableHash(conversation.id+":"+m.order),conversationId:conversation.id,contentHash:stableHash(m.content),createdAt:now(),updatedAt:now(),schemaVersion:4}));
  const entry:Entry={type:"session",conversation,messages,pending};
  put(conversation.id,entry);return {...summary(entry),method};
}
function download(filename:string,content:string,mime:string){
  const blob=new Blob([content],{type:mime});
  const url=URL.createObjectURL(blob);
  const a=document.createElement("a");a.href=url;a.download=filename.replace(/[\\/\x00-\x1f]/g,"_");a.style.display="none";document.documentElement.append(a);
  try{a.click();}finally{a.remove();setTimeout(()=>URL.revokeObjectURL(url),60000);}
  return {filename:a.download,bytes:blob.size,downloadRequested:true,downloadVerified:false};
}
function exportEntry(e:Entry,raw=false){
  if(e.type==="wiki"){const rendered=exportWikiMarkdown(e.page);return raw?{...rendered,markdown:e.page.markdown}:rendered;}
  return exportSessionMarkdown(e.conversation,e.messages);
}
function rememberExport(info:any){mustStore();GM_setValue(PREFIX+"lastExport",{...info,requestedAt:now()});return info;}
function exportSaved(id:string,raw=false){
  const e=get(id);if(!e)throw Error("Saved record not found");
  const r=exportEntry(e,raw);
  return rememberExport({...download(r.filename,r.markdown,"text/markdown;charset=utf-8"),id,verification:e.type==="wiki"?e.verification:undefined});
}
function backup(){
  const rows=entries();const data={version:2,exportedAt:now(),conversations:rows.filter(e=>e.type==="session").map((e:any)=>e.conversation),messages:rows.filter(e=>e.type==="session").flatMap((e:any)=>e.messages),pages:rows.filter(e=>e.type==="wiki").map((e:any)=>e.page)};
  return {...data,webmcp:{version:1,settings:getSettings()}};
}
function importBackup(b:any,overwrite=false){
  if(!asObject(b)||!Array.isArray(b.conversations)||!Array.isArray(b.messages)||(b.pages!==undefined&&!Array.isArray(b.pages)))throw Error("Invalid Wikeep backup schema.");
  if(new TextEncoder().encode(json(b)).length>MAX_BACKUP_BYTES)throw Error("Backup exceeds 20 MiB.");
  const conversations=new Map<string,any>(),pages=new Map<string,any>(),messages=new Map<string,any[]>();
  // Validate all input before writing. Never import data from authenticated Devin.
  for(const c of b.conversations){if(!asObject(c)||!text(c.id).startsWith("deepwiki:")||!validUrl(c.sourceUrl)||c.source!=="deepwiki"||typeof c.question!=="string"||conversations.has(c.id))throw Error("Invalid or non-DeepWiki conversation");conversations.set(c.id,c);}
  for(const m of b.messages){if(!asObject(m)||!conversations.has(m.conversationId)||!text(m.id)||typeof m.content!=="string"||!Number.isInteger(m.order)||!["user","assistant","system","unknown"].includes(m.role))throw Error("Invalid message");const a=messages.get(m.conversationId)||[];a.push(m);messages.set(m.conversationId,a);}
  for(const p of b.pages||[]){if(!asObject(p)||!text(p.id).startsWith("wiki:")||p.source!=="deepwiki-wiki"||!validUrl(p.url)||typeof p.markdown!=="string"||pages.has(p.id))throw Error("Invalid or non-DeepWiki wiki page");pages.set(p.id,p);}
  let created=0,skipped=0;
  for(const [id,c] of conversations){if(get(id)&&!overwrite){skipped++;continue;}put(id,{type:"session",conversation:c,messages:(messages.get(id)||[]).sort((a,b)=>a.order-b.order),pending:false});created++;}
  for(const [id,page] of pages){if(get(id)&&!overwrite){skipped++;continue;}put(id,{type:"wiki",page});created++;}
  return {imported:created,skipped,conversationCount:conversations.size,pageCount:pages.size,messageCount:b.messages.length};
}
const props=(properties:any={},required:string[]=[])=>({type:"object",properties,required,additionalProperties:false});
const str={type:"string",minLength:1};
const bool={type:"boolean"};
const idSchema=props({id:str},["id"]);
const repoSchema=props({repository:{type:"string",description:"Optional current or explicit owner/repo on DeepWiki."}});
function targetRepo(repository?:string){if(!repository)return location.href;if(!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repository))throw Error("Use owner/repo.");return ORIGIN+"/"+repository;}
const ro={readOnlyHint:true,destructiveHint:false,idempotentHint:true,untrustedContentHint:true};
const action={readOnlyHint:false,destructiveHint:false,idempotentHint:false,untrustedContentHint:true};
type ToolSpec={name:string,description:string,inputSchema:any,annotations:any,execute:(x:any)=>any};
const specs:ToolSpec[]=[];
function tool(name:string,description:string,inputSchema:any,readOnly:boolean,execute:(x:any)=>any){specs.push({name,description,inputSchema,annotations:readOnly?ro:action,execute:async(args={})=>json(await execute(args))});}
tool("deepwiki_get_full_wiki","Read and verify all sections of the repository wiki as original Markdown in one operation. Returns full Markdown unless includeMarkdown=false.",props({repository:{type:"string"},includeMarkdown:bool}),true,async({repository,includeMarkdown=true})=>{const r=await captureFull(targetRepo(repository));return {repository:r.snapshot.owner+"/"+r.snapshot.repo,indexedCommit:r.snapshot.indexedCommit,verification:r.verification,...(includeMarkdown?{markdown:r.snapshot.markdown}:{})};});
tool("deepwiki_save_full_wiki","Save all repository wiki sections to the Violentmonkey Wikeep library in one call, preserving original Markdown.",repoSchema,false,async({repository})=>{const r=await captureFull(targetRepo(repository));const saved=upsertWiki(r.snapshot,r.verification);return {...summary(saved.entry),created:saved.created,changed:saved.changed};});
tool("deepwiki_export_markdown","Capture the full repository wiki and save a Markdown download in one call, also save to the private userscript library. No page-by-page traversal.",props({repository:{type:"string"},raw:bool,scope:{type:"string",enum:["full","page"]}}),false,async({repository,scope="full",raw=false})=>{if(scope==="page"&&repository)throw Error("For a single page open that page first.");const r=scope==="page"?{snapshot:await capturePage(),verification:undefined}:await captureFull(targetRepo(repository));const saved=upsertWiki(r.snapshot,r.verification);const e=saved.entry;const x=exportEntry(e,raw);return rememberExport({...download(x.filename,x.markdown,"text/markdown;charset=utf-8"),id:e.type==="wiki"?e.page.id:undefined,verification:r.verification,indexedCommit:r.snapshot.indexedCommit});});
tool("deepwiki_save_wiki_page","Save the current wiki section using original RSC Markdown where available.",props(),false,async()=>summary(upsertWiki(await capturePage()).entry));
tool("deepwiki_save_session","Save the current DeepWiki public search conversation and visible messages; use public API with DOM fallback.",props(),false,()=>captureSession());
tool("deepwiki_list_saved","Search saved DeepWiki wiki pages and conversations by title, repository, URL and full text. Returns metadata only.",props({query:{type:"string"},type:{type:"string",enum:["all","wiki","session"]},limit:{type:"integer",minimum:1,maximum:200}}),true,({query="",type="all",limit=50})=>{const q=query.trim().toLowerCase();const found=entries().filter(e=>(type==="all"||e.type===type)&&(!q||json(e).toLowerCase().includes(q))).map(summary).sort((a,b)=>b.updatedAt-a.updatedAt);return {total:found.length,items:found.slice(0,limit)};});
tool("deepwiki_get_saved","Read one saved wiki or conversation by ID. Include content only when requested.",props({id:str,includeContent:bool},["id"]),true,({id,includeContent=false})=>{const e=get(id);if(!e)throw Error("Saved record not found.");return includeContent?e:summary(e);});
tool("deepwiki_export_saved","Download source-specific Markdown for a saved wiki page or session.",props({id:str,raw:bool},["id"]),false,({id,raw=false})=>exportSaved(id,raw));
tool("deepwiki_refresh_saved","Refresh a saved wiki; for a session, open its source first. Rich Markdown is not overwritten by a lossy DOM fallback.",idSchema,false,async({id})=>{const e=get(id);if(!e)throw Error("Record not found");if(e.type==="session"){if(extractQueryIdFromUrl(location.href)!==e.conversation.sourceSessionId)throw Error("Open the saved session URL first: "+e.conversation.sourceUrl);return captureSession();}const r=e.page.kind==="full-wiki"?await captureFull(e.page.url):{snapshot:await capturePage(e.page.url),verification:undefined};return summary(upsertWiki(r.snapshot,r.verification).entry);});
tool("deepwiki_get_export_status","Get metadata of the last requested Markdown download. Browser completion is not inferred.",props(),true,()=>{mustStore();return GM_getValue(PREFIX+"lastExport",null);});
tool("deepwiki_export_backup","Download a Wikeep-compatible JSON backup of this userscript's DeepWiki library; optional includeData returns contents.",props({includeData:bool}),false,({includeData=false})=>{const b=backup();return {...download("wikeep-deepwiki-backup-"+new Date().toISOString().slice(0,10)+".json",json(b),"application/json;charset=utf-8"),counts:{pages:b.pages.length,conversations:b.conversations.length,messages:b.messages.length},...(includeData?{backup:b}:{})};});
tool("deepwiki_import_backup","Import an explicit Wikeep JSON backup of DeepWiki records. Defaults to skip existing IDs.",props({backup:{type:"object"},overwrite:bool},["backup"]),false,({backup:b,overwrite=false})=>importBackup(b,overwrite));
tool("deepwiki_delete_saved","Delete exactly one saved userscript-library record. Confirm the exact ID before invoking.",props({id:str,confirmId:str},["id","confirmId"]),false,({id,confirmId})=>{if(id!==confirmId)throw Error("confirmId must match id");if(!get(id))throw Error("Not found");GM_deleteValue(key(id));return {deleted:id};});
tool("deepwiki_clear_library","Clear only this userscript's saved DeepWiki records, not Wikeep extension storage. Requires explicit confirmation phrase.",props({confirmation:str},["confirmation"]),false,({confirmation})=>{if(confirmation!=="CLEAR DEEPWIKI WEBMCP LIBRARY")throw Error("Confirmation phrase does not match");mustStore();const keys=GM_listValues().filter(k=>k.startsWith(PREFIX+"entry:"));for(const k of keys)GM_deleteValue(k);return {deleted:keys.length};});
tool("deepwiki_get_settings","Read this userscript's local capture and refresh settings.",props(),true,()=>getSettings());
tool("deepwiki_update_settings","Explicitly enable or disable automatic capture of current DeepWiki sessions and refresh of saved wiki sections. Disabled initially for privacy.",props({autoCaptureEnabled:bool,autoRefreshWikiPages:bool}),false,(x)=>updateSettings(x));
tool("deepwiki_get_capture_status","Read current repository/session and whether an item is saved; reports last automatic capture result.",props(),true,()=>{const p=parseWikiUrl(location.href);const q=extractQueryIdFromUrl(location.href);const id=q?"deepwiki:"+q:p?"wiki:"+p.owner+"/"+p.repo+(p.sectionPath?"/"+p.sectionPath:""):null;const current=id?get(id):null;const full=p?get("wiki:"+p.owner+"/"+p.repo+"/__full-wiki"):null;return {url:location.href,current:current?summary(current):null,full:full?summary(full):null,settings:getSettings(),lastAuto};});
let lastAuto:any=null;let autoBusy=false;
async function automaticTick(){
  if(!storeAvailable()||autoBusy||document.visibilityState==="hidden")return;
  const settings=getSettings();const query=extractQueryIdFromUrl(location.href);const parts=parseWikiUrl(location.href);
  if(!settings.autoCaptureEnabled&&!settings.autoRefreshWikiPages)return;
  autoBusy=true;try{
    if(query&&settings.autoCaptureEnabled){const old=get("deepwiki:"+query);if(!old||old.type==="session"&&(old.pending||now()-old.conversation.updatedAt>60000))lastAuto=await captureSession();}
    else if(parts&&settings.autoRefreshWikiPages){const id="wiki:"+parts.owner+"/"+parts.repo+(parts.sectionPath?"/"+parts.sectionPath:"");const old=get(id);if(old?.type==="wiki"&&now()-old.page.lastCheckedAt>60000){lastAuto=summary(upsertWiki(await capturePage()).entry);}}
  }catch(e){lastAuto={error:String(e),at:now()};}finally{autoBusy=false;}
}
export async function registerWikeepTools(){
  if(location.origin!==ORIGIN||window.top!==window)return;
  if((window as any).__deepwikiWikeepPortVersion)return;
  let mc=(document as any).modelContext;
  for(let i=0;!mc&&i<100;i++){await sleep(100);mc=(document as any).modelContext;}
  if(!mc)throw Error("document.modelContext unavailable");
  (window as any).__deepwikiWikeepPortVersion=VERSION;
  const installed:string[]=[];
  for(const spec of specs){await mc.registerTool(spec);installed.push(spec.name);}
  document.documentElement?.setAttribute("data-deepwiki-wikeep-tools",String(installed.length));
  console.info("[DeepWiki Wikeep WebMCP]",VERSION,installed.length+" new tools");
  if(storeAvailable())setInterval(()=>{void automaticTick();},5000);
}
