const test=require('node:test'),assert=require('node:assert/strict');
const {createGuard,newRevision}=require('../assets/local-consistency.js');
const quota=()=>Object.assign(Error('The quota has been exceeded.'),{name:'QuotaExceededError'});
test('缓存额度耗尽不改变已提交版本，不误判自己的保存为其他标签页',async()=>{
 let state={savedAt:'old',revisionId:'a'},writes=0;
 const g=createGuard({readState:async()=>state,storage:{setItem(){writes++;throw quota()}},revisionKey:'rev'});g.adopt(state);await g.assertFresh();state={savedAt:'new',revisionId:'b'};g.adopt(state);assert.equal(g.mark(),false);await g.assertFresh();assert.equal(writes,1);
});
test('其他标签页实际提交主库后必须阻止旧页写入，即使缓存标记不可写',async()=>{
 let state={savedAt:'same-ms',revisionId:'a'};const g=createGuard({readState:async()=>state,storage:{setItem(){throw quota()}},revisionKey:'rev'});g.adopt(state);state={savedAt:'same-ms',revisionId:'b'};await assert.rejects(g.assertFresh(),/其他标签页/);
});
test('旧版本无revisionId仍按主库版本保护；读取失败不可绕过',async()=>{
 let state={savedAt:'old'},fail=false;const g=createGuard({readState:async()=>{if(fail)throw quota();return state},storage:{setItem(){}},revisionKey:'rev'});g.adopt(state);await g.assertFresh();state={savedAt:'new'};await assert.rejects(g.assertFresh(),/其他标签页/);g.adopt(state);fail=true;await assert.rejects(g.assertFresh(),/核对本机/);
});
test('未载入和主库被移除都不能当作最新；空库初始化后可保存',async()=>{
 let state=null;const g=createGuard({readState:async()=>state,storage:{setItem(){}},revisionKey:'rev'});await assert.rejects(g.assertFresh(),/尚未/);g.adopt(null);await g.assertFresh();state={savedAt:'x',revisionId:'a'};g.adopt(state);state=null;await assert.rejects(g.assertFresh(),/其他标签页/);assert.notEqual(newRevision(),newRevision());
});


test('primary transaction validates complete-number uniqueness before any put and preserves legacy duplicates',async()=>{
 const core=require('../assets/outbound-core');let state={revisionId:'a',data:{items:[{id:1,express:'A'}]}};
 const database={transaction(){let aborted=false,next;const tx={objectStore:()=>({get(){const req={};queueMicrotask(()=>{req.result=state;req.onsuccess();if(aborted)tx.onabort();else{state=next;tx.oncomplete();}});return req;},put(value){next=value;}}),abort(){aborted=true;}};return tx;}};
 const g=createGuard({readState:async()=>state,storage:{setItem(){}},revisionKey:'r',validate:core.assertNoNewDuplicateStock});g.adopt(state);
 await assert.rejects(g.commitMain(database,{revisionId:'b',data:{items:[{id:1,express:'A'},{id:2,express:'a'}]}}),/重复/);assert.equal(state.revisionId,'a');await g.assertFresh();
 state={revisionId:'legacy',data:{items:[{id:1,express:'A'},{id:2,express:'a'}]}};g.adopt(state);await g.commitMain(database,{revisionId:'repaired',data:{items:[{id:1,express:'A'}]}});assert.equal(state.data.items.length,1);
});
