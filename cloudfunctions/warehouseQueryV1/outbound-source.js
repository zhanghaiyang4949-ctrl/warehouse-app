'use strict';
const {gzipSync,gunzipSync}=require('node:zlib');
const error=(message,code='OUTBOUND_STALE',status=409)=>Object.assign(Error(message),{code,status});
const projectSnapshot=(db,existing)=>require('./outbound-core').projectSnapshot(db,existing);
function createOutboundSource(env,fetcher=fetch,{invalidate=()=>{},privateRepo=async()=>{}}={}){
 const owner=env.QUERY_GITHUB_OWNER,repo=env.QUERY_GITHUB_REPO,branch=env.QUERY_GITHUB_BRANCH||'main',backupPath=env.QUERY_GITHUB_BACKUP_PATH||'warehouse-backup.json',queryPath=env.QUERY_GITHUB_PATH||'query-secure/query-data.json';
 if(backupPath===queryPath)throw error('完整备份与查询快照路径不能相同','OUTBOUND_CONFIG',503);
 const base='https://api.github.com/repos/'+encodeURIComponent(owner)+'/'+encodeURIComponent(repo);
 async function req(path,method='GET',body,raw=false){
  const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),18000);
  try{const r=await fetcher(base+path,{method,signal:controller.signal,headers:{Authorization:'Bearer '+env.QUERY_GITHUB_TOKEN,Accept:raw?'application/vnd.github.raw+json':'application/vnd.github+json','Content-Type':'application/json','X-GitHub-Api-Version':'2022-11-28','User-Agent':'warehouse-query-service'},...(body?{body:JSON.stringify(body)}:{}),redirect:'error'});
   if(!r.ok)throw error(method==='PATCH'?'远端备份已变化，请重新预览':'完整备份读写不可用，请检查服务仓库权限',method==='PATCH'?'OUTBOUND_STALE':'OUTBOUND_SOURCE',method==='PATCH'?409:503);
   if(raw){const chunks=[];let size=0;for await(const c of r.body){size+=c.length;if(size>64*1024*1024)throw error('备份超过64MiB限制','OUTBOUND_TOO_LARGE',503);chunks.push(Buffer.from(c));}return Buffer.concat(chunks);}return await r.json();
  }finally{clearTimeout(timer);}
 }
 const decode=b=>JSON.parse((b[0]===31&&b[1]===139?gunzipSync(b,{maxOutputLength:64*1024*1024}):b).toString());
 async function warehousePreview(){
  await privateRepo();const ref=await req('/git/ref/heads/'+branch.split('/').map(encodeURIComponent).join('/')),head=ref.object.sha,commit=await req('/git/commits/'+head);
  // Read each path pinned to the same commit; directory Content API provides blob identity only.
  async function entry(path){const e=await req('/contents/'+path.split('/').map(encodeURIComponent).join('/')+'?ref='+head);if(!e.sha||e.type!=='file')throw error('备份文件不可用','OUTBOUND_SOURCE',503);return e;}
  const [backup,query]=await Promise.all([entry(backupPath),entry(queryPath)]);
  const [fullBytes,snapshotBytes]=await Promise.all([req('/git/blobs/'+backup.sha,'GET',undefined,true),req('/git/blobs/'+query.sha,'GET',undefined,true)]);
  const full=decode(fullBytes),snapshot=decode(snapshotBytes);
  const db=full.db||full;if(!Array.isArray(db.items)||![3,4].includes(snapshot.version))throw error('完整备份格式无效','OUTBOUND_SOURCE',503);
  return {db,full,snapshot,revision:{head,tree:commit.tree.sha,backupSha:backup.sha,querySha:query.sha},updatedAt:full.exportedAt||snapshot.updatedAt};
 }
 function operation(state,id){
  const receipt=(state.db.outboundOperations||[]).find(r=>r.operationId===id);if(receipt)return receipt;
  const events=(state.db.outboundEvents||[]).filter(e=>e.batchOperationId===id);if(!events.length)return null;
  const first=events[0];return {operationId:id,batchOperationId:id,at:first.at,time:first.at,operatorName:first.operatorName||'未记录',operatorId:first.operatorId,operatorType:first.operatorType,recovered:true,counts:{shipped:events.length},rows:events.map(e=>({eventId:e.id,itemId:e.itemId,express:e.snapshot?.express,status:'已出库',operatorName:e.operatorName||'未记录',outTime:e.at}))};
 }
 async function commitOutbound(state,nextDb,{operationId,receipt}){
  const latest=await warehousePreview(),found=operation(latest,operationId);if(found)return found;
  if(JSON.stringify(latest.revision)!==JSON.stringify(state.revision))throw error('库存已更新，请重新预览');
  nextDb=structuredClone(nextDb);nextDb.outboundOperations=[...(nextDb.outboundOperations||[]),receipt];
  const full=state.full.db?{...state.full,db:nextDb,count:nextDb.items.length,exportedAt:receipt.at}:nextDb;
  const snapshot=projectSnapshot(nextDb,state.snapshot);snapshot.updatedAt=receipt.at;
  const backupBytes=Buffer.from(JSON.stringify(full)),queryBytes=gzipSync(Buffer.from(JSON.stringify(snapshot)));
  async function blob(bytes){return (await req('/git/blobs','POST',{content:bytes.toString('base64'),encoding:'base64'})).sha;}
  const backupSha=await blob(backupBytes),querySha=await blob(queryBytes);
  const tree=await req('/git/trees','POST',{base_tree:state.revision.tree,tree:[{path:backupPath,mode:'100644',type:'blob',sha:backupSha},{path:queryPath,mode:'100644',type:'blob',sha:querySha}]});
  const commit=await req('/git/commits','POST',{message:'Query outbound '+operationId,tree:tree.sha,parents:[state.revision.head]});
  try{await req('/git/refs/heads/'+branch.split('/').map(encodeURIComponent).join('/'),'PATCH',{sha:commit.sha,force:false});}
  catch(e){const recovered=operation(await warehousePreview(),operationId);if(recovered){invalidate();return recovered;}throw e;}
  invalidate();return receipt;
 }
 return {warehousePreview,commitOutbound,findOperation:async id=>operation(await warehousePreview(),id)};
}
module.exports={createOutboundSource,projectSnapshot};
