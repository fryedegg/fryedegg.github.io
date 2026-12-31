/* Shared campaign state. Passwords and write permissions are checked by the service. */
(() => {
  'use strict';
  const PROD='https://shattering-campaign-service.marcjulianogmail-com.chatgpt.site';
  const local=['localhost','127.0.0.1'].includes(location.hostname);
  const API=local?'http://127.0.0.1:5173':PROD;
  const SESSION='shattering-access-v1',listeners=new Set(),pending=new Map();
  let documents={},role='public',name='Visitor',online=false,loading=false,session=null,refreshing=null,generation=0,recapTicket=null;
  try {session=JSON.parse(sessionStorage.getItem(SESSION)||'null');if(session?.expires<Date.now())session=null;}catch{}
  const copy=v=>v===undefined?undefined:structuredClone(v);
  const emit=detail=>{for(const fn of [...listeners]){try{fn(detail);}catch(error){console.error('Campaign listener',error);}}updateAccess();};
  function persist(){try{if(session)sessionStorage.setItem(SESSION,JSON.stringify(session));else sessionStorage.removeItem(SESSION);}catch{}}
  function clearAuth(){generation++;recapTicket=null;session=null;role='public';name='Visitor';for(const key of Object.keys(documents))if(key.startsWith('dm:')||key==='intake'||key==='canon')delete documents[key];persist();emit({type:'auth',role});}
  async function request(path,options={}){
    const requestGeneration=generation;
    const headers={'Content-Type':'application/json',...(session?.token?{Authorization:'Bearer '+session.token}:{}),...options.headers};
    let response;
    try{response=await fetch(API+path,{...options,headers,cache:'no-store',credentials:'omit',signal:options.signal||AbortSignal.timeout(20000)});}catch{online=false;updateAccess();throw new Error('Shared archive is unreachable. Your changes have not been saved. Try again when the connection returns.');}
    let data;try{data=await response.json();}catch{throw new Error('The shared archive returned an unreadable response.');}
    if(!response.ok){if(response.status===401&&path!=='/api/auth/login'&&requestGeneration===generation)clearAuth();const error=new Error(data.error||'This request could not be completed.');error.status=response.status;error.document=data.document;throw error;}
    online=true;return data;
  }
  async function refresh(){
    if(refreshing)return refreshing;
    const started=generation;
    refreshing=(async()=>{loading=true;updateAccess();try{
      const result=await request('/api/state');if(started!==generation)return;
      const changed=Object.keys({...documents,...result.documents}).filter(k=>documents[k]?.version!==result.documents[k]?.version);
      for(const key of Object.keys(documents))if(!result.documents[key]&&!pending.has(key))delete documents[key];
      for(const [key,doc]of Object.entries(result.documents))if(!pending.has(key))documents[key]=doc;
      const authChanged=role!==result.role;role=result.role;name=result.name;
      if(changed.length||authChanged)emit({type:authChanged?'auth':'refresh',keys:changed,role});
    }catch(error){if(error.status===401){refreshing=null;return refresh();}emit({type:'connection',error:error.message});}
    finally{loading=false;refreshing=null;updateAccess();}})();return refreshing;
  }
  async function save(key,value){
    if(role==='public'){signIn();throw new Error('Sign in to save shared changes.');}
    if(pending.has(key))throw new Error('A save is already in progress. Please wait for it to finish.');
    const version=documents[key]?.version||0,data=copy(value),started=generation;
    pending.set(key,true);updateAccess();
    try{
      const result=await request('/api/docs/'+encodeURIComponent(key),{method:'PUT',body:JSON.stringify({version,data})});
      if(started!==generation)throw new Error('Your access changed during this save. Refresh to check the saved record.');
      documents[key]=result.document;emit({type:'save',keys:[key]});return copy(result.document.data);
    }catch(error){if(started===generation&&error.status===409&&error.document){documents[key]=error.document;emit({type:'conflict',keys:[key],error:error.message});}throw error;}
    finally{pending.delete(key);updateAccess();}
  }
  /* The shared party password is not case-sensitive for players: "yarrow", "Yarrow" and "YARROW" all work.
     The service compares exact text, so try the capitalized form first, then exactly what was typed.
     At most two attempts per sign-in keeps players clear of the service's login rate limit. */
  function partyPasswords(typed){
    const trimmed=String(typed||'').trim(),lower=trimmed.toLowerCase();
    return [...new Set([lower.charAt(0).toUpperCase()+lower.slice(1),trimmed])].filter(Boolean);
  }
  async function login(password,requestedRole,displayName){
    const candidates=requestedRole==='dm'?[password]:partyPasswords(password);
    let result,failure;
    for(const candidate of candidates){
      try{result=await request('/api/auth/login',{method:'POST',body:JSON.stringify({password:candidate,role:requestedRole,name:displayName})});break;}
      catch(error){failure=error;if(error.status!==401)throw error;}
    }
    if(!result)throw failure||new Error('That password did not match.');
    generation++;recapTicket=null;session=result;persist();role=result.role;name=result.name;documents={};
    if(refreshing)await refreshing;await refresh();emit({type:'auth',role});return result;
  }
  async function logout(){try{await request('/api/auth/logout',{method:'POST',body:'{}'});}finally{clearAuth();if(refreshing)await refreshing;await refresh();}}
  async function upload(file){if(role==='public')throw new Error('Sign in before uploading a recording.');if(file.size>50*1024*1024)throw new Error('Recordings must be 50 MiB or smaller.');return request('/api/files',{method:'POST',headers:{'Content-Type':file.type||'application/octet-stream','X-File-Name':encodeURIComponent(file.name)},body:file,signal:AbortSignal.timeout(300000)});}
  async function unlockRecaps(password){const started=generation;if(role!=='dm')throw new Error('Sign in as Dungeon Master first.');const result=await request('/api/recaps/unlock',{method:'POST',body:JSON.stringify({password})});if(started!==generation||role!=='dm')throw new Error('Your access changed. Sign in again.');recapTicket=result.ticket;return request('/api/recaps',{headers:{'X-Recap-Unlock':recapTicket}});}
  // The protected archive has a second unlock and its own file store. Never use /api/files or shared docs.
  async function importPrivateRecap(entry,audio,link) {
    const started=generation,ticket=recapTicket;
    function check(){
      if(!ticket||generation!==started||ticket!==recapTicket||role!=='dm')throw Error('Unlock the DM archive again.');
    }
    const call=async(path,opts={})=>{
      check();
      const result=await request('/api/recaps'+path,{...opts,headers:{...opts.headers,'X-Recap-Unlock':ticket}});
      check();return result;
    };
    const {document:doc}=await call('');
    if(!Number.isInteger(doc?.version)||!Array.isArray(doc?.data?.entries))throw Error('Unable to read the current archive. Nothing was added.');
    if(doc.data.entries.some(item=>item.id===entry.id||item.session===entry.session))throw Error('This session is already in the archive. No changes made.');
    const hash=async blob=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',await blob.arrayBuffer())),byte=>byte.toString(16).padStart(2,'0')).join('');
    const expected=link ? link.sha256 : await hash(audio);
    const file=link || await call('/files',{method:'POST',body:audio,headers:{'Content-Type':'audio/mpeg','X-File-Name':encodeURIComponent(entry.fileName)},signal:AbortSignal.timeout(300000)});
    const fileId=file?.id || file?.file?.id;
    if(!fileId)throw Error('The protected upload returned no recording reference.');
    check();
    const archived=await recapAudio(fileId);
    if(await hash(archived)!==expected)throw Error('The protected recording does not match the original. The archive list was not changed.');
    check();
    const data={...doc.data,entries:[{...entry,fileId},...doc.data.entries]};
    // Use the versioned document writer without putting this response in the normal state cache.
    await request('/api/docs/'+encodeURIComponent('dm:recaps'),{
      method:'PUT',headers:{'X-Recap-Unlock':ticket},body:JSON.stringify({version:doc.version,data})
    });
    check();
    const {document:saved}=await call('');
    const found=saved?.data?.entries?.find(item=>item.id===entry.id&&item.fileId===fileId);
    if(!found||found.text!==entry.text||found.sourceTranscript!==entry.sourceTranscript||found.title!==entry.title)throw Error('Save could not be verified. Lock and reopen the archive before trying again.');
    return saved.data.entries;
  }

  async function recapAudio(id){
    if(role!=='dm'||!recapTicket)throw new Error('Unlock the private recap first.');const started=generation,ticket=recapTicket;
    const response=await fetch(API+'/api/recaps/files/'+encodeURIComponent(id),{headers:{Authorization:'Bearer '+session.token,'X-Recap-Unlock':ticket},cache:'no-store',credentials:'omit',signal:AbortSignal.timeout(90000)});
    if(!response.ok){if(response.status===401&&started===generation)clearAuth();throw new Error('Private playback is locked or unavailable. Unlock the recording again.');}
    const blob=await response.blob();if(started!==generation||role!=='dm'||ticket!==recapTicket)throw new Error('Private playback was locked.');return blob;
  }
  function updateAccess(){const button=document.getElementById('accessButton');if(button){button.textContent=role==='dm'?'DM access':role==='party'?'Party access':'Party sign-in';button.dataset.role=role;}const status=document.getElementById('sharedStatus');if(status){status.textContent=pending.size?'Saving…':loading&&!online?'Connecting…':online?'Shared archive online':'Shared archive unavailable';status.dataset.online=String(online);}}
  function passwordField(id,autocomplete='current-password'){
    if(!/^[A-Za-z][A-Za-z0-9_-]*$/.test(id))throw new Error('Invalid password field.');
    return `<div class="password-field"><input id="${id}" type="password" required maxlength="256" autocomplete="${autocomplete==='off'?'off':'current-password'}" autocapitalize="none" autocorrect="off" spellcheck="false"><button class="password-toggle" type="button" data-password-toggle="${id}" aria-controls="${id}" aria-label="Show password" aria-pressed="false"><svg class="password-eye" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true"><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12Z"/><circle cx="12" cy="12" r="3"/><path class="password-eye-slash" d="M3 3 21 21"/></svg></button></div>`;
  }
  function hidePassword(id,clear=false){const input=document.getElementById(id),button=document.querySelector('[data-password-toggle="'+id+'"]');if(input){input.type='password';if(clear)input.value='';}if(button){button.setAttribute('aria-pressed','false');button.setAttribute('aria-label','Show password');}}
  function signIn(requestedRole='party'){
    const dialog=document.getElementById('accessDialog');if(!dialog)return;
    const form=document.getElementById('accessForm'),signed=document.getElementById('accessSigned');
    form.hidden=role!=='public'&&requestedRole!=='dm';signed.hidden=!form.hidden;
    document.getElementById('accessRole').value=requestedRole==='dm'?'dm':'party';hidePassword('accessPassword',true);
    document.getElementById('accessError').textContent='';document.getElementById('accessIdentity').textContent=name+' · '+(role==='dm'?'Dungeon Master':'Party editing');
    if(!dialog.open)dialog.showModal();(form.hidden?document.getElementById('accessSignout'):document.getElementById('accessPassword')).focus();
  }
  function install(){
    document.body.insertAdjacentHTML('beforeend',`<dialog id="accessDialog" class="access-dialog"><button class="access-close icon-button" aria-label="Close sign-in">×</button><p class="eyebrow">H.O.C.2.A / CREW ACCESS</p><h2>Welcome aboard.</h2><form id="accessForm"><p>Anyone can explore. Sign in to contribute to the shared campaign.</p><label for="accessRole">Access</label><select id="accessRole"><option value="party">Party member</option><option value="dm">Dungeon Master</option></select><label for="accessName">Your display name <span class="muted">(optional)</span></label><input id="accessName" maxlength="60" autocomplete="nickname" placeholder="How should we credit your updates?"><label for="accessPassword">Password</label>${passwordField('accessPassword')}<p id="accessError" role="alert"></p><button class="button" type="submit">Sign in</button><p class="source-note">Party members share editing access. Display names are labels, not private accounts. Sign-in lasts in this browser tab until you close it or sign out.</p></form><div id="accessSigned" hidden><p id="accessIdentity"></p><div class="button-row"><button class="button secondary" id="accessSignout">Sign out</button><button class="button secondary" id="accessUpgrade">DM sign-in</button></div></div></dialog>`);
    const dialog=document.getElementById('accessDialog');dialog.querySelector('.access-close').onclick=()=>dialog.close();dialog.addEventListener('click',e=>{if(e.target===dialog){const r=dialog.getBoundingClientRect();if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)dialog.close();}});
    document.addEventListener('click',event=>{const button=event.target.closest('[data-password-toggle]');if(!button)return;const input=document.getElementById(button.dataset.passwordToggle);if(!input)return;const reveal=input.type==='password';input.type=reveal?'text':'password';button.setAttribute('aria-pressed',String(reveal));button.setAttribute('aria-label',reveal?'Hide password':'Show password');});
    dialog.addEventListener('close',()=>hidePassword('accessPassword',true));
    document.getElementById('accessRole').addEventListener('change',()=>hidePassword('accessPassword',true));
    document.getElementById('accessButton').onclick=()=>signIn();
    document.getElementById('accessForm').onsubmit=async e=>{e.preventDefault();const submit=e.target.querySelector('[type=submit]');submit.disabled=true;document.getElementById('accessError').textContent='Signing in…';try{await login(document.getElementById('accessPassword').value,document.getElementById('accessRole').value,document.getElementById('accessName').value);document.getElementById('accessPassword').value='';dialog.close();}catch(error){document.getElementById('accessError').textContent=error.message;}finally{submit.disabled=false;}};
    document.getElementById('accessSignout').onclick=async()=>{await logout();dialog.close();};
    document.getElementById('accessUpgrade').onclick=()=>signIn('dm');updateAccess();
  }
  window.CampaignSync={get role(){return role;},get online(){return online;},get name(){return name;},canEdit:()=>role!=='public',canDM:()=>role==='dm',get:(key,fallback)=>copy(documents[key]?.data??fallback),version:key=>documents[key]?.version||0,save,refresh,signIn,logout,passwordField,upload,unlockRecaps,importPrivateRecap,recapAudio,lockRecaps:()=>{recapTicket=null;},fileURL:async id=>(await request('/api/files/'+encodeURIComponent(id)+'/url')).url,subscribe:fn=>{listeners.add(fn);return()=>listeners.delete(fn);},history:key=>request('/api/history?key='+encodeURIComponent(key)),revokeParty:()=>request('/api/auth/revoke',{method:'POST',body:'{}'})};
  install();window.CampaignSync.ready=refresh();
  setInterval(()=>{if(!document.hidden&&!pending.size)refresh();},15000);
  document.addEventListener('visibilitychange',()=>{if(!document.hidden)refresh();});
})();
