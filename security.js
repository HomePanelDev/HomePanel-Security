"use strict";
const $=id=>document.getElementById(id),all=s=>[...document.querySelectorAll(s)];
const CONFIG_KEY="homepanel-cloud-project-v2",SESSION_PREFIX="hp-security-session:";
let config=null,session=null,panel=null,panels=[],view="security",signup=false,busy=false,refreshing=false,refreshPromise=null,feedbackTimer,sessionGeneration=0;
function read(key){try{return JSON.parse(localStorage.getItem(key)||"null");}catch{return null;}}
function save(key,value){try{localStorage.setItem(key,JSON.stringify(value));}catch{}}
function remove(key){try{localStorage.removeItem(key);}catch{}}
function validConfig(url,key){
  url=String(url||"").trim().replace(/\/$/,"");key=String(key||"").trim();
  if(!/^https:\/\/[a-z0-9-]+\.supabase\.co$/.test(url))throw Error("Enter the HTTPS Supabase project URL.");
  if(/^sb_publishable_[A-Za-z0-9_-]+$/.test(key)&&key.length<=300)return{url,key};
  try{const b=key.split(".");const encoded=b[1].replace(/-/g,"+").replace(/_/g,"/");const payload=JSON.parse(atob(encoded+"=".repeat((4-encoded.length%4)%4)));
    if(b.length===3&&payload.role==="anon"&&key.length<2000)return{url,key};
  }catch{}
  throw Error("Use your public publishable or legacy anon key, never a secret/service-role key.");
}
function sessionKey(){return SESSION_PREFIX+config.url;}
function feedback(message,error=false){
  $("feedback").textContent=message;$("feedback").classList.toggle("error",error);$("feedback").hidden=false;
  clearTimeout(feedbackTimer);feedbackTimer=setTimeout(()=>$("feedback").hidden=true,error?7000:3500);
}

function screen(name){
 $("auth").hidden=name==="dashboard";$("dashboard").hidden=!$("auth").hidden;
 if(name==="setup")feedback("Check cloud-config.js for your Supabase project.",true);
}
function setBusy(on){busy=on;$("auth-submit").disabled=on;renderPanel();}
function resetSearch(){clearLibrary();}
function setMode(){}
class ApiError extends Error{constructor(message,status){super(message);this.status=status;}}
async function api(path,{method="GET",body,token,representation=false}={}){
  const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),10000);
  try{
    const headers={"apikey":config.key,"Accept":"application/json","Content-Type":"application/json"};
    if(representation)headers.Prefer="return=representation";if(token)headers.Authorization="Bearer "+token;
    const r=await fetch(config.url+path,{method,headers,body:body===undefined?undefined:JSON.stringify(body),signal:controller.signal,redirect:"error",cache:"no-store"});
    const raw=await r.text();let data=null;try{data=raw?JSON.parse(raw):null;}catch{}
    if(!r.ok)throw new ApiError(data?.msg||data?.message||data?.error_description||"Cloud request failed.",r.status);
    return data;
  }catch(e){if(e instanceof ApiError)throw e;throw new Error("Cannot reach your cloud project. Check your internet connection and project URL.");}finally{clearTimeout(timer);}
}
function adopt(data){
  if(!data?.access_token||!data?.refresh_token)throw Error("No account session returned. Confirm your email and sign in.");
  session={access_token:data.access_token,refresh_token:data.refresh_token,expires:Date.now()+Math.max(1,Number(data.expires_in)||3600)*1000,email:data.user?.email||session?.email||$("email").value};
  save(sessionKey(),session);
}
function clearSession(){window.hpDual?.stop();window.directPC?.stop();stopWatch();resetSearch();sessionGeneration++;if(config)remove(sessionKey());session=null;panel=null;panels=[];screen("auth");setMode(false);}
async function refreshToken(force=false){
  if(!session)throw new ApiError("Sign in first.",401);
  if(!force&&session.expires>Date.now()+60000)return session.access_token;
  if(refreshPromise)return refreshPromise;
  const generation=sessionGeneration,starting=session.refresh_token;
  const task=async()=>{
    if(generation!==sessionGeneration||!session)throw Error("Signed out.");
    // Other open tabs may already have rotated the refresh token.
    const saved=read(sessionKey());
    if(saved?.refresh_token&&saved.refresh_token!==starting&&saved.expires>Date.now()+60000){session=saved;return session.access_token;}
    try{
      const data=await api("/auth/v1/token?grant_type=refresh_token",{method:"POST",body:{refresh_token:session.refresh_token}});
      if(generation!==sessionGeneration)throw Error("Signed out.");
      adopt(data);return session.access_token;
    }catch(e){if(e.status===400||e.status===401||e.status===403)clearSession();throw e;}
  };
  refreshPromise=(navigator.locks?navigator.locks.request("hp-refresh:"+config.url,task):task());
  try{return await refreshPromise;}finally{refreshPromise=null;}
}
async function authorized(path,opts={}){
  let token=await refreshToken();
  try{return await api(path,{...opts,token});}catch(e){
    if(e.status!==401)throw e;
    token=await refreshToken(true);return api(path,{...opts,token});
  }
}
async function configure(){
  try{
    const supplied=window.HP_CONFIG||{};
    if(supplied.url&&supplied.publishableKey)config=validConfig(supplied.url,supplied.publishableKey);
    else{const stored=read(CONFIG_KEY);if(stored)config=validConfig(stored.url,stored.key);}
  }catch(e){feedback(e.message,true);}
  if(!config){screen("setup");return;}
  session=read(sessionKey());
  if(session?.refresh_token){
    try{await refreshToken();await authorized("/auth/v1/user");signedIn();return;}catch(e){
      if(session&&!(e.status===401||e.status===403)){signedIn();feedback("Cloud connection interrupted. Retrying…",true);return;}
      clearSession();
    }
  }
  screen("auth");
}

$("auth-form").onsubmit=async e=>{
 e.preventDefault();if(busy||!config)return;
 setBusy(true);const password=$("password").value;$("password").value="";
 try{adopt(await api("/auth/v1/token?grant_type=password",{method:"POST",body:{email:$("email").value.trim(),password}}));signedIn();}
 catch(e){feedback(e.message,true);}finally{setBusy(false);}
};
function signedIn(){window.hpDual?.refresh();window.directPC?.refresh();screen("dashboard");$("account").textContent=session.email;fetchPanels();}
function renderPanel(){
 const c=state().security||{},ok=online();
 $("health").textContent=!panel?"No linked laptop":!ok?"Laptop offline":!c.cloud_allowed?"Enable cloud camera access on laptop":"Online";
 $("health").classList.toggle("on",ok&&!!c.cloud_allowed);
 $("open").disabled=busy||!ok||!c.cloud_allowed;
 $("stop").disabled=busy||!ok;
 $("watch-cameras").disabled=!watching&&(!ok||!c.cloud_allowed);
 for(const k of SOURCES)$("badge-"+k).textContent=!ok?"Offline":c[k+"_live"]?"Active on laptop":k==="pc"&&!c.pc_connected?"Not paired":"Idle";
}
$("panels").onchange=()=>{stopWatch();panel=panels.find(p=>p.id===$("panels").value);renderPanel();};
function online(){return !!panel&&Date.now()-Date.parse(panel.last_seen)<22000&&Date.now()-Date.parse(panel.last_seen)>-10000;}
function state(){return panel?.state||{};}
async function fetchPanels(){
  if(!session||refreshing||document.hidden)return;
  refreshing=true;const generation=sessionGeneration;
  try{
    const rows=await authorized("/rest/v1/hp_panels?select=id,name,state,last_seen&order=last_seen.desc");
    if(generation!==sessionGeneration)return;
    const selected=panel?.id;panels=Array.isArray(rows)?rows:[];
    panel=panels.find(p=>p.id===selected)||panels[0]||null;
    if(selected&&panel?.id!==selected){stopWatch();resetSearch();}
    $("panels").replaceChildren(...panels.map(p=>{const option=document.createElement("option");option.value=p.id;option.textContent=p.name;return option;}));
    if(panel)$("panels").value=panel.id;
    renderPanel();
  }catch(e){if(session){renderPanel();feedback("Connection: "+e.message,true);}}finally{refreshing=false;}
}
async function send(action,payload={}){

  if(busy||!session||!online())return;
  if(action==="open_security"&&!state().security?.cloud_allowed){feedback("Enable cloud camera opening on the laptop first.",true);return;}
  setBusy(true);
  try{
    const id=await authorized("/rest/v1/rpc/hp_send",{method:"POST",body:{p_panel:panel.id,p_action:action,p_payload:payload}});
    if(typeof id!=="string"||!/^[0-9a-f-]{36}$/i.test(id))throw Error("Command was not accepted.");
    feedback("Command queued. Waiting for HomePanel…");
    let answered=false;
    for(let i=0;i<7;i++){
      await new Promise(r=>setTimeout(r,1900));
      if(!session)break;
      const rows=await authorized("/rest/v1/hp_commands?select=status,result&id=eq."+encodeURIComponent(id));
      const row=rows?.[0];
      if(row?.status==="done"||row?.status==="error"){
        answered=true;feedback(row.result|| (row.status==="done"?"Delivered to HomePanel.":"Command failed."),row.status==="error");break;
      }
    }
    if(!answered&&session)feedback("Command queued; delivery not confirmed. Refresh to see the latest state.",true);
  }catch(e){feedback(e.message,true);}finally{setBusy(false);fetchPanels();}
}
all("[data-action]").forEach(b=>b.addEventListener("click",()=>{if(b.dataset.action==="stop_security")stopWatch();send(b.dataset.action);}));

$("sign-out").addEventListener("click",async()=>{
  const token=session?.access_token;clearSession();try{if(token)await api("/auth/v1/logout?scope=local",{method:"POST",body:{},token});}catch{}feedback("Signed out.");
});
window.addEventListener("storage",e=>{if(config&&e.key===sessionKey()){const current=read(sessionKey());if(current?.refresh_token&&current.email===session?.email)session=current;else if(session)clearSession();}});
document.addEventListener("visibilitychange",()=>{if(!document.hidden)fetchPanels();});
setInterval(()=>{if(session&&!document.hidden){renderPanel();fetchPanels();}},5000);
const SOURCES=["laptop","pc"];
const STUN={urls:"stun:stun.l.google.com:19302"};
const peers=new Map();
let watching=false,watchEpoch=0,talkSource=null,talkTrack=null,talkEpoch=0;
function control(type,source){return document.querySelector('[data-'+type+'="'+source+'"]');}
function rpc(name,body){return authorized("/rest/v1/rpc/"+name,{method:"POST",body});}
function validPeer(p){return watching&&peers.get(p.source)===p&&p.epoch===watchEpoch&&session&&panel?.id===p.panel;}
function uuid(){return crypto.randomUUID();}
function cameraMessage(source,msg){$("empty-"+source).textContent=msg;}
function sendTalk(p,on){if(p?.channel?.readyState==="open")try{p.channel.send(on?"talk-on":"talk-off");}catch{}}
function updateCamera(p){
 const source=p.source,v=$("feed-"+source),live=validPeer(p)&&p.pc.connectionState==="connected"&&p.status.live&&p.video;
 v.hidden=!live;$("empty-"+source).hidden=!!live;
 if(!live)cameraMessage(source,p.message||"Waiting for camera — open Security on the laptop.");
 control("enlarge",source).disabled=!live;
 control("mute",source).disabled=!live||!p.status.mic||talkSource===source;
 control("talk",source).disabled=!live||!p.status.speaker||p.channel?.readyState!=="open";
 control("mute",source).textContent=v.muted?"Unmute":"Mute";
 control("mute",source).setAttribute("aria-pressed",String(!v.muted));
 control("talk",source).textContent=talkSource===source?"Stop talking":"Talk";
 control("talk",source).setAttribute("aria-pressed",String(talkSource===source));
 $("sound-"+source).textContent=!live?"Audio off":talkSource===source?"Talking through "+(source==="pc"?"Main PC":"Laptop")+" speakers":!p.status.mic?"Microphone unavailable or not allowed":v.muted?"Audio muted":"Listening";
}
function stopTalk(){
 talkEpoch++;
 const source=talkSource;talkSource=null;
 if(source){const p=peers.get(source);sendTalk(p,false);if(p)p.sender.replaceTrack(null).catch(()=>{});}
 if(talkTrack){talkTrack.stop();talkTrack=null;}
 if(source&&peers.has(source))updateCamera(peers.get(source));
}
function blankCamera(source,msg="Not connected"){
 const v=$("feed-"+source);v.pause();v.srcObject=null;v.hidden=true;v.muted=true;
 $("empty-"+source).hidden=false;cameraMessage(source,msg);$("sound-"+source).textContent="Audio off";
 for(const k of ["mute","talk","enlarge"]){control(k,source).disabled=true;control(k,source).setAttribute("aria-pressed","false");}
 control("mute",source).textContent="Unmute";control("talk",source).textContent="Talk";
}
function closePeer(p,notify=true){
 if($("source").value===p.source)clearLibrary();
 if(talkSource===p.source)stopTalk();
 if(peers.get(p.source)===p)peers.delete(p.source);
 clearTimeout(p.retry);try{p.channel.close();p.pc.close();}catch{}
 blankCamera(p.source,p.message||"Not connected");
 if($("camera-dialog").open&&$("large-camera").srcObject===p.stream)$("camera-dialog").close();
 if(notify&&p.offered&&session)rpc("hp_rtc_close",{p_panel:p.panel,p_source:p.source,p_session:p.sid}).catch(()=>{});
}
function stopWatch(){
 clearLibrary();watching=false;watchEpoch++;stopTalk();
 for(const p of [...peers.values()])closePeer(p);
 for(const source of SOURCES)blankCamera(source);
 $("watch-cameras").textContent="Watch live cameras";$("relay-status").textContent="Remote viewing is off.";
 if($("camera-dialog").open)$("camera-dialog").close();
}
function gather(pc){
 if(pc.iceGatheringState==="complete")return Promise.resolve();
 return new Promise(resolve=>{
  let timer;const done=()=>{clearTimeout(timer);pc.removeEventListener("icegatheringstatechange",change);resolve();};
  const change=()=>{if(pc.iceGatheringState==="complete")done();};
  pc.addEventListener("icegatheringstatechange",change);timer=setTimeout(done,8000);change();
 });
}
async function connectCamera(source,epoch,retries=0){
 if(!watching||epoch!==watchEpoch||!session||!panel)return;
 const pc=new RTCPeerConnection({iceServers:[STUN]});
 const p={source,epoch,panel:panel.id,sid:uuid(),pc,stream:new MediaStream(),status:{live:false,mic:false,speaker:false},message:"Connecting…",offered:false,answer:false,started:Date.now(),lastPoll:Date.now(),retries};
 peers.set(source,p);blankCamera(source,p.message);
 pc.addTransceiver("video",{direction:"recvonly"});
 p.sender=pc.addTransceiver("audio",{direction:"sendrecv"}).sender;
 attachLibrary(p);
 p.channel=pc.createDataChannel("homepanel-control");
 p.channel.onmessage=e=>{
  if(!validPeer(p))return;
  try{const m=JSON.parse(e.data);p.status={live:m.live===true,mic:m.mic===true,speaker:m.speaker===true};if(!p.status.live&&talkSource===source)stopTalk();updateCamera(p);}catch{}
 };
 p.channel.onclose=()=>{if(validPeer(p)){p.status={live:false,mic:false,speaker:false};if(talkSource===source)stopTalk();updateCamera(p);}};
 pc.ontrack=e=>{
  if(!validPeer(p)){e.track.stop();return;}
  p.stream.addTrack(e.track);if(e.track.kind==="video")p.video=true;
  const v=$("feed-"+source);v.srcObject=p.stream;v.play().catch(()=>{});updateCamera(p);
 };
 pc.onconnectionstatechange=()=>{
  if(!validPeer(p))return;
  if(pc.connectionState==="failed"||pc.connectionState==="closed"){retryPeer(p,"Direct connection failed. Trying again…");}
  else if(pc.connectionState==="disconnected"){
   p.status.live=false;if(talkSource===source)stopTalk();updateCamera(p);
   clearTimeout(p.retry);p.retry=setTimeout(()=>{if(validPeer(p)&&pc.connectionState!=="connected")retryPeer(p,"Connection interrupted.");},5000);
  }else if(pc.connectionState==="connected"){clearTimeout(p.retry);p.message="Waiting for live camera.";updateCamera(p);}
 };
 try{
  await pc.setLocalDescription(await pc.createOffer());await gather(pc);if(!validPeer(p))return;
  const ok=await rpc("hp_rtc_offer",{p_panel:p.panel,p_source:source,p_session:p.sid,p_offer:pc.localDescription.sdp});
  p.offered=ok===true;
  if(!validPeer(p)){if(p.offered&&session)rpc("hp_rtc_close",{p_panel:p.panel,p_source:source,p_session:p.sid}).catch(()=>{});return;}
  if(!p.offered)throw Error("Camera offer was not accepted.");
  p.started=Date.now();p.lastPoll=Date.now();
 }catch(e){if(validPeer(p)){p.message=e.message;closePeer(p);cameraMessage(source,p.message);}}
}
function retryPeer(p,msg){
 if(!validPeer(p))return;
 p.message=msg;const {source,epoch,retries}=p;closePeer(p);
 if(retries<2&&watching&&epoch===watchEpoch)setTimeout(()=>{if(watching&&epoch===watchEpoch&&!peers.has(source))connectCamera(source,epoch,retries+1).catch(e=>cameraMessage(source,e.message));},1500);
 else cameraMessage(source,"Direct connection failed. Try home Wi-Fi or Tailscale; stop and watch again.");
}
async function pollPeer(p){
 if(!validPeer(p)||!p.offered||p.polling||Date.now()-(p.lastAttempt||0)<2200)return;
 p.lastAttempt=Date.now();p.polling=true;
 try{
  const row=await rpc("hp_rtc_poll",{p_panel:p.panel,p_source:p.source,p_session:p.sid});
  if(!validPeer(p))return;
  if(!row){p.message="Viewing session expired or replaced. Stop and watch again.";closePeer(p);return;}
  p.lastPoll=Date.now();
  if(row.error){p.message=row.error;closePeer(p);return;}
  if(row.answer&&!p.answer){await p.pc.setRemoteDescription({type:"answer",sdp:row.answer});p.answer=true;}
 }catch(e){if(validPeer(p)){p.message=e.message;if(Date.now()-p.lastPoll>8500){closePeer(p);}}}
 finally{p.polling=false;}
}
$("watch-cameras").addEventListener("click",()=>{
 if(watching){stopWatch();return;}
 if(!session||!online()||!state().security?.cloud_allowed){feedback("Enable cloud camera access on the laptop first.",true);return;}
 if(!window.RTCPeerConnection||!window.isSecureContext){feedback("Open your HTTPS HomePanel website in a modern browser.",true);return;}
 watching=true;const epoch=++watchEpoch;$("watch-cameras").textContent="Stop watching";$("relay-status").textContent="Connecting private WebRTC streams…";
 for(const source of SOURCES)connectCamera(source,epoch).catch(e=>cameraMessage(source,e.message));
});
all("[data-mute]").forEach(b=>b.addEventListener("click",async()=>{
 const source=b.dataset.mute,p=peers.get(source);if(!p||!validPeer(p)||!p.status.mic)return;
 const v=$("feed-"+source);v.muted=!v.muted;
 try{await v.play();}catch{v.muted=true;feedback("Browser blocked audio playback. Tap Unmute again.",true);}
 updateCamera(p);
}));
all("[data-talk]").forEach(b=>b.addEventListener("click",async()=>{
 const source=b.dataset.talk,p=peers.get(source);
 if(talkSource===source){stopTalk();return;}
 if(!p||!validPeer(p)||!p.status.speaker||p.channel.readyState!=="open")return;
 stopTalk();const epoch=++talkEpoch;
 try{
  const stream=await navigator.mediaDevices.getUserMedia({audio:{echoCancellation:true,noiseSuppression:true,autoGainControl:true},video:false});
  const track=stream.getAudioTracks()[0];
  if(epoch!==talkEpoch||!validPeer(p)||!p.status.speaker){stream.getTracks().forEach(t=>t.stop());return;}
  talkTrack=track;talkSource=source;
  // Mute this camera while talking to minimize feedback; the other camera is independent.
  $("feed-"+source).muted=true;
  await p.sender.replaceTrack(track);
  if(epoch!==talkEpoch||!validPeer(p)){track.stop();if(p.sender.track===track)await p.sender.replaceTrack(null);return;}
  sendTalk(p,true);track.onended=()=>{if(talkTrack===track)stopTalk();};updateCamera(p);
 }catch(e){if(epoch===talkEpoch){stopTalk();feedback("Phone microphone unavailable or permission denied.",true);}}
}));
all("[data-enlarge]").forEach(b=>b.addEventListener("click",()=>{
 const p=peers.get(b.dataset.enlarge);if(!p||!validPeer(p)||!p.status.live)return;
 const v=$("large-camera");v.srcObject=p.stream;v.muted=true;$("camera-dialog").showModal();v.play().catch(()=>{});
}));
$("close-camera-dialog").addEventListener("click",()=>$("camera-dialog").close());
$("camera-dialog").addEventListener("close",()=>{$("large-camera").srcObject=null;});
document.addEventListener("visibilitychange",()=>{if(document.hidden)stopWatch();});
window.addEventListener("pagehide",stopWatch);
setInterval(()=>{
 if(!watching)return;
 if(!session||document.hidden||view!=="security"||!online()||!state().security?.cloud_allowed||[...peers.values()].some(p=>p.panel!==panel.id)){stopWatch();return;}
 for(const p of [...peers.values()]){
  if(p.offered&&Date.now()-p.lastPoll>10000){p.message="Cloud connection lost. Stop and watch again.";closePeer(p);continue;}
  if(p.offered&&p.pc.connectionState!=="connected"&&Date.now()-p.started>25000){retryPeer(p,"Connection timed out.");continue;}
  if(talkSource===p.source)sendTalk(p,true);
  pollPeer(p);updateCamera(p);
 }
 $("relay-status").textContent=[...peers.values()].some(p=>p.status.live)?"Live · encrypted direct connection":peers.size?"Connecting or waiting for cameras…":"No streams connected. Stop and watch again.";
},1000);
let clipURL=null,request=null;
function info(s){$("info").textContent=s;}
function clearLibrary(){
 request=null;$("clips").replaceChildren();$("preview").hidden=true;
 $("playback").pause();$("playback").removeAttribute("src");$("playback").load();
 $("download").removeAttribute("href");if(clipURL)URL.revokeObjectURL(clipURL);clipURL=null;
 info("Connect to live view and refresh to load recordings.");
}
function archive(op,id,offset=0){
 const source=$("source").value,p=peers.get(source);
 if(!p||!validPeer(p)||p.library?.readyState!=="open")return info("Connect live view and enable archive access on the updated laptop.");
 if(request)return info("Wait for the current transfer or change the camera to cancel.");
 if(op==="delete"&&!confirm("Delete this clip from the laptop? This cannot be undone."))return;
 const q={op,id,offset,kind:$("kind").value,token:uuid()};
 request={...q,p,parts:[],bytes:0};p.library.send(JSON.stringify(q));info("Working…");
 setTimeout(()=>{if(request?.token===q.token){request=null;info("Transfer timed out. Refresh to retry.");}},120000);
}
function attachLibrary(p){
 const ch=p.library=p.pc.createDataChannel("hp-history");ch.binaryType="arraybuffer";
 ch.onopen=()=>{if(validPeer(p)&&$("source").value===p.source)archive("list");};
 ch.onmessage=e=>{
  const r=request;if(!r||r.p!==p||!validPeer(p))return;
  if(typeof e.data!=="string"){
   if(r.size&&r.bytes+e.data.byteLength<=r.size){r.parts.push(e.data);r.bytes+=e.data.byteLength;info("Receiving clip · "+Math.floor(100*r.bytes/r.size)+"%");}return;
  }
  const m=JSON.parse(e.data);if(m.token!==r.token)return;
  if(m.size&&m.size<=100000000){r.size=m.size;return;}
  request=null;
  if(m.error)return info(m.error);
  if(m.done){
   if(!r.size||r.size!==r.bytes)return info("Incomplete clip. Try again.");
   if(clipURL)URL.revokeObjectURL(clipURL);
   clipURL=URL.createObjectURL(new Blob(r.parts,{type:"video/mp4"}));
   $("preview").hidden=false;$("playback").src=$("download").href=clipURL;
   $("download").download=p.source+"-"+r.id;$("preview").scrollIntoView({block:"nearest"});info("Clip ready.");return;
  }
  clearLibrary();info((m.rows.length||"No")+" completed clips · "+(m.recording?"Recording":"Recording off")+" · "+(m.free||0)+" GB free");
  if(r.offset||m.more){
   for(const [name,n] of [["Newer",r.offset-150],["Older",r.offset+150]]){
    if(n<0||n>r.offset&&!m.more)continue;
    const b=document.createElement("button");b.textContent=name;b.onclick=()=>archive("list",null,n);$("clips").append(b);
   }
  }
  for(const id of m.rows){
   const row=document.createElement("div");row.className="clip";
   const label=document.createElement("span");label.textContent=new Date(Number(id.split("-")[1])).toLocaleString();row.append(label);
   for(const [op,name] of [["get","View / download"],["save","Save"],["delete","Delete"]]){
    if(op==="save"&&r.kind==="saved")continue;
    const b=document.createElement("button");b.textContent=name;if(op==="delete")b.className="danger";b.onclick=()=>archive(op,id);row.append(b);
   }
   $("clips").append(row);
  }
 };
}
for(const id of ["source","kind"])$(id).onchange=()=>{clearLibrary();archive("list");};
$("reload").onclick=()=>archive("list");$("dismiss").onclick=()=>{clearLibrary();archive("list");};
configure();
