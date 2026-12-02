(function(root,factory){if(typeof module==='object'&&module.exports)module.exports=factory();else root.WarehouseQueryAdminStorage=factory();})(typeof globalThis==='undefined'?this:globalThis,function(){
'use strict';
function create(options){
 const memory=new Map();let connection;
 function web(name){try{return options[name]}catch{return null}}
 function database(){if(connection)return connection;connection=new Promise(resolve=>{const idb=web('indexedDB');if(!idb){resolve(null);return;}let done=false,request;const finish=db=>{if(done){db?.close();return;}done=true;clearTimeout(timer);resolve(db);};const timer=setTimeout(()=>finish(null),3000);try{request=idb.open('warehouse-query-admin-settings-v1',1);request.onupgradeneeded=()=>{if(!request.result.objectStoreNames.contains('credentials'))request.result.createObjectStore('credentials',{keyPath:'key'});};request.onsuccess=()=>finish(request.result);request.onerror=()=>finish(null);request.onblocked=()=>finish(null);}catch{finish(null);}});return connection;}
 async function idbRead(key){const db=await database();if(!db)return undefined;return new Promise(resolve=>{try{const tx=db.transaction('credentials','readonly'),req=tx.objectStore('credentials').get(key);req.onsuccess=()=>resolve(req.result);req.onerror=()=>resolve(undefined);tx.onabort=()=>resolve(undefined);}catch{resolve(undefined);}});}
 async function idbWrite(key,value){const db=await database();if(!db)return false;return new Promise(resolve=>{try{const tx=db.transaction('credentials','readwrite');tx.objectStore('credentials').put({key,value});tx.oncomplete=()=>resolve(true);tx.onerror=()=>resolve(false);tx.onabort=()=>resolve(false);}catch{resolve(false);}});}
 let writes=Promise.resolve();
 return {
  async get(key){if(memory.has(key))return memory.get(key);await writes;const row=await idbRead(key);if(memory.has(key))return memory.get(key);if(row){memory.set(key,row.value);return row.value;}for(const name of ['localStorage','sessionStorage'])try{const text=web(name)?.getItem(key);if(text!==null&&text!==undefined){const value=JSON.parse(text);memory.set(key,value);return value;}}catch{}return null;},
  set(key,value){memory.set(key,value);const task=writes.then(async()=>{let durable=await idbWrite(key,value);for(const name of ['localStorage','sessionStorage'])try{web(name)?.setItem(key,JSON.stringify(value));if(name==='localStorage'&&web(name))durable=true;}catch{}return durable;});writes=task.catch(()=>false);return task;},
  remove(key){memory.set(key,null);const task=writes.then(async()=>{await idbWrite(key,null);for(const name of ['localStorage','sessionStorage'])try{web(name)?.removeItem(key);}catch{}});writes=task.catch(()=>{});return task;}
 };
}
return {create};
});
