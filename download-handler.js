
(()=>{
 let installPrompt=null;
 window.addEventListener('beforeinstallprompt',e=>{e.preventDefault();installPrompt=e;});
 const root=document.querySelector('.bimbo-exact-interface');
 const modal=document.getElementById('bimboInstallHelp');
 const close=()=>{if(modal)modal.hidden=true;};
 const show=()=>{if(!modal)return;modal.hidden=false;document.getElementById('bimboInstallClose')?.focus();};
 const attemptInstall=async()=>{
  if(installPrompt){
   const promptEvent=installPrompt;installPrompt=null;
   try{await promptEvent.prompt();const result=await promptEvent.userChoice;if(result?.outcome==='accepted')close();else show();}
   catch(err){show();}
   return;
  }
  if(window.matchMedia?.('(display-mode: standalone)').matches){
   const msg=document.getElementById('bimboInstallMessage');if(msg)msg.textContent='A BIMBO TV já está instalada neste aparelho.';
   show();return;
  }
  show();
 };
 if(root)root.addEventListener('click',e=>{
  const b=e.target.closest('[data-action="download"]');if(!b)return;
  e.preventDefault();e.stopPropagation();attemptInstall();
 });
 document.getElementById('bimboInstallTry')?.addEventListener('click',attemptInstall);
 document.getElementById('bimboInstallClose')?.addEventListener('click',close);
 modal?.addEventListener('click',e=>{if(e.target===modal)close();});
 document.addEventListener('keydown',e=>{if(e.key==='Escape'&&modal&&!modal.hidden)close();});
})();
