(function(root,factory){if(typeof module==='object'&&module.exports)module.exports=factory();else root.WarehouseOutboundCore=factory();})(typeof globalThis!=='undefined'?globalThis:this,function(){
 'use strict';
 const clone=x=>JSON.parse(JSON.stringify(x));
 const stable=x=>Array.isArray(x)?x.map(stable):x&&typeof x==='object'?Object.fromEntries(Object.keys(x).sort().map(k=>[k,stable(x[k])])):x;
 const stringify=x=>JSON.stringify(stable(x));
 function fail(message,code){const e=new Error(message);e.code=code||'OUTBOUND_INVALID';throw e;}
 function normalize(value){return String(value==null?'':value).normalize('NFKC').replace(/[\s\-‐-―−﹘﹣－]/g,'').toUpperCase();}
 function parseLines(input){
  const raw=(Array.isArray(input)?input:String(input==null?'':input).split(/\r?\n/)).map(x=>String(x).trim()).filter(Boolean);
  if(raw.length>100)fail('每批最多 100 条非空单号');
  const seen=new Set(),lines=[];let removed=0;
  for(const row of raw){if(row.length>120)fail('单号最多 120 字符');const key=normalize(row);if(!key)fail('单号不能为空');if(seen.has(key)){removed++;continue;}seen.add(key);lines.push(key);}
  return {lines,removed};
 }
 function isStock(x){return !!x&&!x.deleted&&!x._historyW107&&(!x.status||x.status==='在库');}
 function operator(x){return String(x&&x.operatorName||'未记录');}
 function historyRows(db){
  const rows=[],items=db.items||[];
  for(const e of db.outboundEvents||[])rows.push({...e.snapshot,outboundNote:e.outboundNote||e.snapshot&&e.snapshot.outboundNote||'',id:'out_'+e.id,status:e.cancelledAt?'已撤销出库':'已出库',outTime:e.at||'',operatorName:operator(e),operatorId:e.operatorId||'',operatorType:e.operatorType||'',_historyW107:true,_eventIdW107:e.id,_sourceW107:e.source||'',_taskW107:e.taskMark||'',_correctionW107:e.correctionReason||'',_cancelledAtW107:e.cancelledAt||''});
  for(const x of items){const taken=x.deleted&&/^找货后.*已取走/.test(String(x.deleteReason||''));if((taken||(!x.deleted&&x.status==='已出库'))&&!x.outboundEventId)rows.push({...x,id:'legacy_item_'+x.id,deleted:false,status:'已出库',outTime:x.outTime||x.deletedAt||'',operatorName:operator(x),_historyW107:true,_sourceW107:x.outboundSource||(taken?'找货取走（旧记录）':'出库历史（旧记录）')});}
  (db.packingHistory||[]).forEach((h,hi)=>(h.orders||[]).forEach((order,i)=>{const state=Array.isArray(h.lineStates)?h.lineStates[i]||{}:{packed:true};if(state.outboundEventId)return;const x=items.find(x=>normalize(x.express)===normalize(order))||{};rows.push({...x,id:'pack_'+hi+'_'+i,express:order,status:state.packed?'已出库':state.undoneAt?'已撤销出库':'未配',outTime:state.packed?(state.outTime||h.finishedAt||''):'',inboundNote:String(state.note||''),operatorName:operator(state),_historyW107:true,_sourceW107:'配单',_taskW107:h.finalMark||h.mark||'',_taskTimeW107:h.finishedAt||h.createdAt||'',_cancelledAtW107:state.undoneAt||''});}));
  return rows;
 }
 function affected(db,lines){const keys=new Set(lines);return stringify({items:(db.items||[]).filter(x=>keys.has(normalize(x.express))),history:historyRows(db).filter(x=>keys.has(normalize(x.express)))});}
 function preview(db,input,note,options){
  const parsed=parseLines(input),remark=String(note==null?'':note).trim();if(remark.length>500)fail('备注最多 500 字符');
  const history=historyRows(db),entries=parsed.lines.map(key=>{
   const all=(db.items||[]).filter(x=>normalize(x.express)===key),active=all.filter(isStock),past=history.filter(x=>normalize(x.express)===key),shipped=past.filter(x=>x.status==='已出库');
   let kind,item=active[0]||all[0]||{};
   if(active.length>1)kind='ambiguous';else if(active.length===1)kind='stock';else if(shipped.length)kind='already_outbound';else if(all.some(x=>x.deleted))kind='deleted';else if(all.length||past.length)kind='review';else kind='missing';
   return {kind,express:key,key,itemId:item.id==null?null:item.id,customer:String(item.customer||''),date:String(item.date||''),pallet:String(item.pallet||''),inboundNote:String(item.inboundNote||''),historyCount:shipped.length};
  });
  return {...parsed,note:remark,entries,canCommit:entries.some(e=>e.kind==='stock'||e.kind==='missing')&&!entries.some(e=>['ambiguous','review','deleted'].includes(e.kind)),affectedState:affected(db,parsed.lines)};
 }
 function businessDate(at,timezone){const parts=new Intl.DateTimeFormat('en-CA',{timeZone:timezone||'Asia/Seoul',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(new Date(at));return ['year','month','day'].map(k=>parts.find(p=>p.type===k).value).join('-');}
 function assertNoNewDuplicateStock(before,after){
  function counts(db){const m=new Map();for(const x of db.items||[])if(isStock(x)){const key=normalize(x.express);m.set(key,(m.get(key)||0)+1);}return m;}
  const old=counts(before),next=counts(after);
  for(const [key,n]of next)if((!key&&n>(old.get(key)||0))||(key&&n>1&&n>(old.get(key)||0)))fail('不能新增重复或空白在库单号','OUTBOUND_DUPLICATE');
  const oldEmpty=new Set((before.items||[]).filter(x=>isStock(x)&&!normalize(x.express)).map(x=>String(x.id)));
  if((after.items||[]).some(x=>isStock(x)&&!normalize(x.express)&&!oldEmpty.has(String(x.id))))fail('新在库单号不能为空','OUTBOUND_DUPLICATE');return true;
 }
 function apply(db,plan,actor,options){
  options=options||{};if(!plan||!Array.isArray(plan.lines))fail('缺少预览');
  const fresh=preview(db,plan.lines,plan.note,options);
  if(fresh.affectedState!==plan.affectedState||stringify(fresh.entries)!==stringify(plan.entries))fail('库存已变化，请重新预览','OUTBOUND_STALE');
  if(!fresh.canCommit)fail('请核对出库预览');
  const operationId=String(options.operationId||'');if(!operationId||operationId.length>200)fail('缺少有效操作编号');
  if((db.outboundEvents||[]).some(e=>e.batchOperationId===operationId))fail('操作已经提交','OUTBOUND_STALE');
  const at=options.at||new Date().toISOString();if(!Number.isFinite(Date.parse(at)))fail('出库时间无效');
  if(!actor||!String(actor.name||'').trim()||!String(actor.id||'').trim()||!String(actor.type||'').trim())fail('缺少操作人员');
  const next=clone(db);if(!Array.isArray(next.items))next.items=[];if(!Array.isArray(next.outboundEvents))next.outboundEvents=[];
  const usedIds=new Set(next.items.map(x=>String(x.id)));let numericId=Date.parse(at);const rows=[],counts={stock:0,missing:0,already_outbound:0,deleted:0,ambiguous:0,review:0,shipped:0,skipped:0};
  for(let i=0;i<fresh.entries.length;i++){
   const entry=fresh.entries[i];counts[entry.kind]++;
   if(!['stock','missing'].includes(entry.kind)){counts.skipped++;rows.push({...entry,operatorName:actor.name,outTime:at});continue;}
   let item;
   if(entry.kind==='missing'){while(usedIds.has(String(numericId)))numericId++;if(!Number.isSafeInteger(numericId))fail('无法生成安全货物编号');item={id:numericId++,express:entry.express,customer:'',pallet:'',date:businessDate(at,options.timezone),inTime:at,inTimeIso:at,inboundSource:'出库补录',inboundNote:fresh.note,status:'在库',deleted:false};usedIds.add(String(item.id));next.items.push(item);}else item=next.items.find(x=>x.id===entry.itemId&&isStock(x));
   const eventId=operationId+':'+i;if(next.outboundEvents.some(e=>e.id===eventId))fail('出库事件编号冲突','OUTBOUND_STALE');
   const snapshot={express:item.express,customer:item.customer||'',date:item.date||'',pallet:item.pallet||'',inboundNote:item.inboundNote||'',outboundNote:fresh.note,operatorName:actor.name,operatorId:actor.id,operatorType:actor.type};
   const event={id:eventId,itemId:item.id,at,source:actor.type==='manager'?'管理员批量出库':'查询端批量出库',outboundNote:fresh.note,batchOperationId:operationId,operatorName:actor.name,operatorId:actor.id,operatorType:actor.type,snapshot};
   next.outboundEvents.push(event);Object.assign(item,{status:'已出库',outTime:at,outboundEventId:eventId,outboundNote:fresh.note});counts.shipped++;rows.push({...entry,itemId:item.id,status:'已出库',operatorName:actor.name,outTime:at,eventId});
  }
  assertNoNewDuplicateStock(db,next);
  return {db:next,receipt:{operationId,batchOperationId:operationId,at,time:at,operatorName:actor.name,name:actor.name,operatorId:actor.id,operatorType:actor.type,counts,rows}};
 }
 function projectSnapshot(db,existing){
  existing=existing||{};
  const scalar=(x,fields)=>{const out={};for(const k of fields)if(['string','number','boolean'].includes(typeof x[k]))out[k]=x[k];return out;};
  const fields=['express','last4','customer','date','pallet','status','inboundNote','outboundNote','operatorName','operatorId','operatorType','outTime','inTime','inTimeIso','_sourceW107','_taskW107','_taskTimeW107','_cancelledAtW107'];
  const row=x=>({...scalar(x,fields),id:String(x.id==null?'':x.id),last4:String(x.last4||String(x.express||'').slice(-4))});
  const items=(db.items||[]).filter(isStock).map(row),deletedIds=new Set((db.items||[]).filter(x=>x.deleted&&!/^找货后.*已取走/.test(String(x.deleteReason||''))).map(x=>String(x.id)));
  const events=new Map((db.outboundEvents||[]).map(e=>[String(e.id),e]));
  const history=historyRows(db).map(x=>{
   let itemId=x.itemId;
   if(x._eventIdW107!=null)itemId=(events.get(String(x._eventIdW107))||{}).itemId;
   else if(String(x.id).startsWith('legacy_item_'))itemId=String(x.id).slice(12);
   else if(String(x.id).startsWith('pack_')){const parts=String(x.id).split('_'),h=(db.packingHistory||[])[Number(parts[1])],state=h&&Array.isArray(h.lineStates)&&h.lineStates[Number(parts[2])];itemId=state&&state.itemId!=null?state.itemId:(db.items||[]).find(item=>normalize(item.express)===normalize(x.express))?.id;}
   return {...x,itemId:itemId==null?'':String(itemId)};
  }).filter(x=>!x.deleted&&!deletedIds.has(x.itemId)).map(x=>({...row(x),itemId:x.itemId,_historyW107:true,source:String(x._sourceW107||'')}));
  const visible=items.concat(history),ids=new Set(items.map(x=>x.id).concat(history.map(x=>x.itemId)).filter(Boolean)),pallets=new Set(visible.map(x=>String(x.pallet||'')).filter(Boolean));
  const safeRef=(x,fields)=>{const ref=scalar(x||{},fields);for(const key of ['full','thumbnail'])if(typeof ref[key]==='string'&&(/^(?:https?:|data:|blob:)/i.test(ref[key])||/[?]/.test(ref[key])))delete ref[key];return ref;};
  const photoAttachments=(db.photoAttachments||[]).filter(p=>!p.deleted&&((p.targetType==='item'&&ids.has(String(p.targetId)))||(p.targetType==='pallet'&&pallets.has(String(p.targetId))))).map(p=>{
   const out={...scalar(p,['note','hash','thumbHash','bytes','thumbBytes']),id:String(p.id),targetType:p.targetType,targetId:String(p.targetId)};
   if(p.storage&&p.storage.provider==='r2')out.storage=safeRef(p.storage,['provider','bucket','full','thumbnail']);else out.github=safeRef(p.github,['owner','repo','branch','full','thumbnail']);return out;
  });
  return {version:4,...scalar(existing,['passwordHash','updatedAt']),features:scalar(existing.features||{},['batchQuery']),items,history,photoAttachments};
 }
 return {normalize,parseLines,isStock,historyRows,preview,apply,assertNoNewDuplicateStock,projectSnapshot};
});
