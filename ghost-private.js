/* Recap audio and transcripts come from the password-checked service, never static files. */
window.createPrivateGhost=function(ctx){
 'use strict';
 const {esc,pageHead,toast}=ctx,S=window.CampaignSync;
 let controller=null,unsubscribe=null,root=null,entries=[],unlocked=false,urls=new Map(),epoch=0;
 const clear=()=>{epoch++;for(const url of urls.values())URL.revokeObjectURL(url);urls.clear();entries=[];unlocked=false;S.lockRecaps();};
 const duration=s=>Math.floor(s/60)+':'+String(Math.floor(s%60)).padStart(2,'0');
 function body(){
  if(!S.canDM())return `<section class="panel ghost-vault-lock"><p class="eyebrow">DM ACCESS</p><h2>A closed frequency.</h2><p>Sign in as Dungeon Master to access the private recording archive.</p><button class="button" data-gv-signin>DM sign-in</button></section>`;
  if(!unlocked)return `<section class="panel ghost-vault-lock"><span class="ghost-lock-symbol" aria-hidden="true">⌁</span><p class="eyebrow">PRIVATE TRANSMISSION</p><h2>For the Dungeon Master.</h2><p>This recording has its own password. Your normal DM access stays separate.</p><form id="ghostRecapUnlock"><label for="ghostRecapPassword">Recording password</label>${S.passwordField('ghostRecapPassword','off')}<button class="button" type="submit">Unlock recording ↗</button><p class="source-note" id="ghostRecapFeedback" role="status"></p></form></section>`;
  return `<div class="ghost-private-toolbar"><p class="eyebrow">DM ONLY / UNLOCKED</p><button class="button secondary small" data-gv-lock>Lock recordings</button></div><details class="panel disclosure" style="margin-bottom:1.25rem"><summary>Add a private recording</summary><form id="recapImport"><p>Choose a Ghost recap package from your computer. Only the unlocked DM archive receives the recording and transcript.</p><label>Recap package <input style="display:block;max-width:100%;margin:1rem 0" required type="file" accept=".json,application/json"></label><button type="submit" class="button secondary">Save to DM archive</button><p class="source-note" role="status"></p></form></details>${entries.map(e=>`<article class="panel ghost-private-recording" data-gv-entry="${esc(e.id)}"><p class="eyebrow">${esc(e.session||'PRIVATE RECAP')} · ${duration(Number(e.duration)||0)}</p><h2>${esc(e.title)}</h2><p class="prose">${esc(e.description||'Ghost’s account, with firsthand events distinguished from reconstruction.')}</p><audio controls preload="none" aria-label="${esc(e.title)}" hidden></audio><div class="button-row"><button class="button" data-gv-play>▶ Load & play recap</button><button class="button secondary" data-gv-download>Download MP3</button></div><p class="source-note" data-gv-feedback role="status"></p>${Array.isArray(e.chapters)?`<div class="ghost-private-chapters">${e.chapters.map(c=>`<button class="button secondary small" data-gv-seek="${Number(c.start)||0}">${esc(c.title)} · ${duration(Number(c.start)||0)}</button>`).join('')}</div>`:''}<details class="disclosure"><summary>Read the spoken transcript</summary><div class="prose ghost-private-transcript">${esc(e.text||'')}</div></details>${e.sourceTranscript?`<details class="disclosure"><summary>Original written recap and production notes</summary><p class="source-note">${esc(e.productionNotes||'')}</p><div class="prose ghost-private-transcript">${esc(e.sourceTranscript)}</div></details>`:''}</article>`).join('')||'<p class="empty">No private recordings have been added yet.</p>'}`;
 }
 function render(){return `<div class="page reveal">${pageHead('GHOST-17X / PRIVATE ARCHIVE','A voice behind the screen.','Protected recordings for the Dungeon Master.')}<div id="ghostPrivateRoot">${body()}</div></div>`;}
 async function load(entry){if(urls.has(entry.id))return urls.get(entry.id);const version=epoch,blob=await S.recapAudio(entry.fileId);if(version!==epoch||!unlocked||!S.canDM())throw Error('The private archive was locked.');if(urls.has(entry.id))return urls.get(entry.id);const url=URL.createObjectURL(blob);urls.set(entry.id,url);return url;}
 function mount(route){
  if(route!=='ghost-dm')return;root=document.getElementById('ghostPrivateRoot');controller=new AbortController();const options={signal:controller.signal};
  document.addEventListener('play',event=>{if(event.target.tagName!=='AUDIO')return;root?.querySelectorAll('audio').forEach(a=>{if(a!==event.target)a.pause();});if(root?.contains(event.target))document.getElementById('ghostAudio')?.pause();},{capture:true,signal:controller.signal});
  root.addEventListener('submit',async event=>{
    if(event.target.id!=='recapImport')return;
    event.preventDefault();
    const form=event.target,button=form.querySelector('button'),status=form.querySelector('[role=status]'),file=form.querySelector('input').files[0],version=epoch;
    if(!unlocked||!S.canDM()||button.disabled||!file)return;
    button.disabled=true;
    try{
      status.textContent='Checking recording…';
      if(file.size>70*1024*1024)throw Error('Recap package exceeds the size limit.');
      const info=JSON.parse((await file.text()).replace(/^\uFEFF/,''));
      const {sessionNumber:n,title,text,sourceTranscript,description,duration,mp3}=info;
      if(!Number.isSafeInteger(n)||n<1||!Number.isFinite(duration)||duration<=0||![title,text,sourceTranscript,description].every(t=>typeof t==='string'&&t.trim().length))throw Error('Choose a complete Ghost recap package.');
      let audio=null,link=null;
      if(info.format==='ghost-recap-link-v1'&&/^[\w-]{1,128}$/.test(info.fileId||'')&&/^[0-9a-f]{64}$/.test(info.sha256||'')){
        link={id:info.fileId,sha256:info.sha256};
      }else if(info.format==='ghost-recap-v1'&&typeof mp3==='string'){
        const bytes=Uint8Array.from(atob(mp3),ch=>ch.charCodeAt(0));
        if(bytes.length<1000||bytes.length>50*1024*1024||!(bytes[0]===255&&(bytes[1]&224)===224||bytes[0]===73&&bytes[1]===68&&bytes[2]===51))throw Error('A valid MP3 is required.');
        audio=new Blob([bytes],{type:'audio/mpeg'});
      }else throw Error('Choose a Ghost recap package or a verified private recording reference.');
      const entry={id:'s'+n,session:'S'+n,title,text,sourceTranscript,description,duration,fileName:'ghost-s'+n+'.mp3'};
      if(typeof info.date==='string')entry.date=info.date;
      if(Array.isArray(info.chapters))entry.chapters=info.chapters.filter(c=>Number.isFinite(c?.start)&&c.start>=0&&c.start<duration&&typeof c.title==='string').map(c=>({title:c.title,start:c.start}));
      if(version!==epoch||!unlocked||!S.canDM())return;
      status.textContent='Saving to the private archive and verifying playback…';
      const verified=await S.importPrivateRecap(entry,audio,link);
      if(version!==epoch||!unlocked||!S.canDM())return;
      entries=verified;root.innerHTML=body();
      root.querySelector('[data-gv-feedback]').textContent='Private recording saved. Audio and transcript verified.';
    }catch(err){status.textContent=err instanceof SyntaxError?'Invalid recap package.':err.message;}
    finally{button.disabled=false;}
  },options);

  root.addEventListener('submit',async event=>{if(event.target.id!=='ghostRecapUnlock')return;event.preventDefault();const password=document.getElementById('ghostRecapPassword'),feedback=document.getElementById('ghostRecapFeedback'),button=event.target.querySelector('[type=submit]'),version=epoch;button.disabled=true;feedback.textContent='Opening the private frequency…';try{const result=await S.unlockRecaps(password.value);password.value='';if(version!==epoch||!S.canDM())return;entries=Array.isArray(result.document?.data?.entries)?result.document.data.entries:[];unlocked=true;root.innerHTML=body();}catch(error){feedback.textContent=error.message;}finally{button.disabled=false;}},options);
  root.addEventListener('click',async event=>{const b=event.target.closest('button');if(!b)return;if(b.hasAttribute('data-gv-signin')){S.signIn('dm');return;}if(b.hasAttribute('data-gv-lock')){root.querySelectorAll('audio').forEach(a=>{a.pause();a.removeAttribute('src');a.load();});clear();root.innerHTML=body();return;}const card=b.closest('[data-gv-entry]'),entry=entries.find(x=>x.id===card?.dataset.gvEntry);if(!entry)return;const feedback=card.querySelector('[data-gv-feedback]'),version=epoch;b.disabled=true;try{feedback.textContent='Loading the protected recording…';const url=await load(entry);if(version!==epoch||!root||!S.canDM())return;const audio=card.querySelector('audio');if(b.hasAttribute('data-gv-download')){const a=document.createElement('a');a.href=url;a.download=entry.fileName||'ghost-private-recap.mp3';a.click();}else{audio.hidden=false;if(audio.src!==url){audio.src=url;audio.load();}if(b.hasAttribute('data-gv-seek')){const seek=Number(b.dataset.gvSeek)||0;if(audio.readyState<1)await new Promise((resolve,reject)=>{audio.addEventListener('loadedmetadata',resolve,{once:true});audio.addEventListener('error',reject,{once:true});});audio.currentTime=seek;}if(version!==epoch||!S.canDM())return;await audio.play();}feedback.textContent='Private recording ready.';}catch(error){feedback.textContent=error.message||'Playback could not begin. Try unlocking again.';}finally{b.disabled=false;}},options);
  unsubscribe=S.subscribe(event=>{if(event.type==='auth'){clear();if(root)root.innerHTML=body();}});
 }
 function destroy(){root?.querySelectorAll('audio').forEach(a=>{a.pause();a.removeAttribute('src');a.load();});controller?.abort();unsubscribe?.();controller=null;unsubscribe=null;root=null;clear();}
 return{handles:r=>r==='ghost-dm',render,mount,destroy};
};
