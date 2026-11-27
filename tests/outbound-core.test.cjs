const {test}=require('node:test');
const assert=require('node:assert/strict');
const core=require('../cloudfunctions/warehouseQueryV1/outbound-core.js');
const now='2026-11-28T16:01:00.000Z',actor={id:'staff-1',name:'小李',type:'query'};
const stock=(id,express,extra={})=>({id,express,status:'在库',...extra});
const preview=(db,input,note='备注')=>core.preview(db,input,note,{nowIso:now,timezone:'Asia/Seoul'});
const apply=(db,p)=>core.apply(db,p,actor,{operationId:'batch-1',at:now,timezone:'Asia/Seoul'});
test('full numbers normalize separators/case without collapsing alphanumeric identity',()=>{
 assert.equal(core.normalize(' ab-１２ 34 '),'AB1234');
 assert.deepEqual(core.parseLines('ab-123\nAB123\ncd123').lines,['AB123','CD123']);
 assert.equal(core.parseLines('ab-123\nAB123\ncd123').removed,1);
 assert.throws(()=>core.parseLines(Array(101).fill('A').join('\n')));
 assert.throws(()=>core.parseLines('A'.repeat(121)));
});
test('stock beats old history and full-number reentry ships its current id',()=>{
 const db={items:[stock(1,'AB123',{status:'已出库'}),stock(2,'ab-123'),stock(3,'CD123')],outboundEvents:[{id:'old',itemId:1,at:'old',snapshot:{express:'AB123'}}]};
 const p=preview(db,'AB123\nCD123');assert.deepEqual(p.entries.map(e=>e.kind),['stock','stock']);assert.equal(p.entries[0].itemId,2);
 const result=apply(db,p);assert.equal(result.db.items[1].status,'已出库');assert.equal(result.db.outboundEvents.length,3);assert.equal(db.items[1].status,'在库');
 assert.equal(result.db.outboundEvents[1].operatorName,'小李');assert.equal(result.db.outboundEvents[1].batchOperationId,'batch-1');
 assert.throws(()=>apply(result.db,p),{code:'OUTBOUND_STALE'});
});
test('never seen gets dated inbound/outbound, preserving unknown data and photos',()=>{
 const db={items:[],custom:{x:1},photoAttachments:[{id:'photo'}]};const p=preview(db,'NEW123');const r=apply(db,p);
 const x=r.db.items[0];assert.equal(x.date,'2026-11-29');assert.equal(x.inboundSource,'出库补录');assert.equal(x.customer,'');assert.equal(x.pallet,'');assert.equal(x.inboundNote,'备注');assert.equal(typeof x.id,'number');
 assert.equal(x.inTimeIso,now);assert.deepEqual(r.db.custom,db.custom);assert.deepEqual(r.db.photoAttachments,db.photoAttachments);assert.equal(db.items.length,0);
 assert.equal(r.receipt.counts.shipped,1);assert.equal(r.receipt.operatorName,'小李');
});
test('history, deleted, ambiguous and old packing lines never synthesize stock',()=>{
 const db={items:[stock(1,'DEL',{deleted:true}),stock(2,'DUP'),stock(3,'dup'),stock(4,'TAKEN',{deleted:true,deleteReason:'找货后已取走'})],packingHistory:[{orders:['PACK','UNPICK'],lineStates:[{packed:true},{packed:false}]}]};
 const p=preview(db,'DEL\nDUP\nTAKEN\nPACK\nUNPICK');assert.deepEqual(p.entries.map(e=>e.kind),['deleted','ambiguous','already_outbound','already_outbound','review']);assert.equal(p.canCommit,false);assert.throws(()=>apply(db,p));
 assert.equal(core.historyRows(db).find(x=>x.express==='PACK').operatorName,'未记录');
});
test('stale affected metadata rejected, unrelated changes allowed, preview is pure',()=>{
 const db={items:[stock(1,'A',{customer:'旧'})]};const before=JSON.stringify(db),p=preview(db,'A');assert.equal(JSON.stringify(db),before);
 assert.throws(()=>apply({items:[stock(1,'A',{customer:'新'})]},p),{code:'OUTBOUND_STALE'});
 assert.equal(apply({...db,unrelated:1},p).db.unrelated,1);assert.throws(()=>preview(db,'A','n'.repeat(501)));
});
test('duplicate guard permits legacy duplicates and reductions but rejects increases and newly empty stock',()=>{
 const before={items:[stock(1,'A'),stock(2,'a'),stock(3,'')]};assert.doesNotThrow(()=>core.assertNoNewDuplicateStock(before,before));
 assert.doesNotThrow(()=>core.assertNoNewDuplicateStock(before,{items:[stock(1,'A')]}));
 assert.throws(()=>core.assertNoNewDuplicateStock(before,{items:[...before.items,stock(4,'A')]}));
 assert.throws(()=>core.assertNoNewDuplicateStock(before,{items:[...before.items,stock(4,'')]}));
});
test('shared snapshot v4 retains historical photo identity and excludes credentials and deleted attachments',()=>{
 const db={items:[stock(1,'A',{status:'已出库',outboundEventId:'e'}),stock(2,'B',{deleted:true})],outboundEvents:[{id:'e',itemId:1,at:now,snapshot:{express:'A',pallet:'P',secret:'no'}}],photoAttachments:[{id:'p',targetType:'item',targetId:1,note:'pic',storage:{provider:'r2',bucket:'b',full:'full',thumbnail:'thumb',token:'secret'},signedUrl:'no'},{id:'d',targetType:'item',targetId:2,github:{full:'bad'}}]};
 const snapshot=core.projectSnapshot(db,{passwordHash:'hash',updatedAt:now,features:{batchQuery:true,token:'no'},token:'no'});
 assert.equal(snapshot.version,4);assert.equal(snapshot.updatedAt,now);assert.equal(snapshot.history[0].itemId,'1');assert.equal(snapshot.history[0].id,'out_e');assert.equal(snapshot.history[0].operatorName,'未记录');assert.equal(snapshot.photoAttachments.length,1);
 assert.equal(JSON.stringify(snapshot).includes('secret'),false);assert.equal(snapshot.token,undefined);assert.deepEqual(snapshot.features,{batchQuery:true});
});
test('history-only skips without overwriting actor or synthesizing and operation IDs reject duplicate submission',()=>{
 const old={id:'old',itemId:1,at:'2020-01-01',snapshot:{express:'OLD'},operatorName:'老王'};
 const db={items:[],outboundEvents:[old]};const p=preview(db,'OLD\nNEW\nnew');const r=apply(db,p);
 assert.equal(p.removed,1);assert.equal(r.db.items.length,1);assert.equal(r.receipt.counts.skipped,1);assert.equal(r.receipt.counts.shipped,1);assert.deepEqual(r.db.outboundEvents[0],old);
 const fresh=preview(r.db,'ANOTHER');assert.throws(()=>apply(r.db,fresh),{code:'OUTBOUND_STALE'});
});
test('browser and server copies are byte-identical and UMD exports work',()=>{
 const fs=require('node:fs'),vm=require('node:vm'),canonical=fs.readFileSync(require.resolve('../cloudfunctions/warehouseQueryV1/outbound-core.js'));
 assert.deepEqual(fs.readFileSync(require.resolve('../assets/outbound-core.js')),canonical);
 const sandbox={};vm.runInNewContext(canonical.toString(),sandbox);assert.equal(sandbox.WarehouseOutboundCore.normalize('ab-123'),'AB123');
});

test('legacy taken records remain historical while actual deleted inventory stays hidden',()=>{const core=require('../assets/outbound-core.js');const p=core.projectSnapshot({items:[{id:1,express:'TAKEN',deleted:true,deleteReason:'找货后标记已取走',deletedAt:'2026-11-10'},{id:2,express:'DELETED',deleted:true,deleteReason:'人工删除'}]},{});assert.equal(p.items.length,0);assert.equal(p.history.length,1);assert.equal(p.history[0].express,'TAKEN');assert.equal(p.history[0].operatorName,'未记录');});
