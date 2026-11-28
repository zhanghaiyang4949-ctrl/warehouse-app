(function(root){
'use strict';
const marker='warehouseBlankView20261029',isBlank=()=>!!root.history.state?.[marker];let count=0,enteredHere=false,returning=false;
const original=root.openWarehouseBlankView;
root.openWarehouseBlankView=function(...args){if(!isBlank())enteredHere=true;count=0;returning=false;return original.apply(this,args);};
root.addEventListener('popstate',()=>{count=0;returning=false;if(!isBlank())enteredHere=false;});
root.document.addEventListener('keydown',event=>{
 if(!isBlank()){count=0;return;}
 event.stopImmediatePropagation();if(event.key==='Enter')event.preventDefault();
 if(returning||event.repeat||event.isComposing||event.keyCode===229)return;
 if(event.key!=='Enter'||event.ctrlKey||event.metaKey||event.altKey||event.shiftKey){count=0;return;}
 if(++count<2)return;count=0;returning=true;
 if(enteredHere&&root.history.length>1){root.history.back();return;}
 const state={...root.history.state};delete state[marker];root.history.replaceState(state,'',root.location.pathname+root.location.search+(root.location.hash==='#blank'?'':root.location.hash));root.dispatchEvent(new root.PopStateEvent('popstate',{state}));
},true);
})(window);
