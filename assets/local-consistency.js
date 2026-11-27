(function(root){
 'use strict';
 function newRevision(){return typeof crypto!=='undefined'&&crypto.randomUUID?crypto.randomUUID():Date.now()+':'+Math.random();}
 function stamp(state){return !state?null:state.revisionId?'revision:'+state.revisionId:'legacy:'+(state.savedAt||'');}
 function createGuard({readState,storage,revisionKey,validate}){
  let ready=false,observed;
  function assertRecord(latest){
   if(!ready)throw Object.assign(Error('本机主数据库尚未载入，请等待载入完成'),{code:'LOCAL_STORAGE_NOT_READY'});
   if(stamp(latest)!==observed)throw Object.assign(Error('其他标签页已修改本机数据，请刷新当前页面后再操作；当前查询仍可使用'),{code:'LOCAL_REVISION_CONFLICT'});
  }
  const api={
   adopt(state){observed=stamp(state);ready=true;},
   async assertFresh(){
    if(!ready)throw Object.assign(Error('本机主数据库尚未载入，请等待载入完成'),{code:'LOCAL_STORAGE_NOT_READY'});
    let latest;try{latest=await readState();}catch(cause){throw Object.assign(Error('无法核对本机主数据库，请保留数据后重新检测'),{code:'LOCAL_STORAGE_UNAVAILABLE',cause});}
    assertRecord(latest);
   },
   mark(){try{storage.setItem(revisionKey,newRevision());return true;}catch(error){return false;}},
   commitMain(database,main,extra=[]){
    return new Promise((resolve,reject)=>{
     let failed;const tx=database.transaction('state','readwrite'),store=tx.objectStore('state'),request=store.get('main');
     request.onsuccess=()=>{try{assertRecord(request.result||null);if(validate)validate(request.result?.data||{items:[]},main.data);store.put(main);for(const row of extra)store.put(row);}catch(error){failed=error;tx.abort();}};
     tx.oncomplete=()=>{api.adopt(main);resolve();};
     tx.onerror=()=>reject(failed||tx.error||Error('本机主数据库写入失败'));
     tx.onabort=()=>reject(failed||tx.error||Error('本机主数据库写入已中止'));
    });
   }
  };
  return api;
 }
 const api={createGuard,newRevision};if(typeof module!=='undefined'&&module.exports)module.exports=api;else root.WarehouseLocalConsistency=api;
})(typeof window!=='undefined'?window:globalThis);
