(()=>{
const el=id=>document.getElementById('direct-'+id)
const status=s=>el('status').textContent=s
let devices=[], pc, callId, microphone, heartbeat, revision=0
function release(){
  if(microphone) microphone.enabled=false
  el('talk').textContent='Hold to talk'
}
function stop(){
  revision++
  clearInterval(heartbeat)
  release()
  microphone?.stop()
  microphone=null
  pc?.close()
  pc=null
  el('video').srcObject=null
  el('talk').disabled=el('stop').disabled=true
  el('start').disabled=!devices.length
  el('opt').checked=false
  status('Disconnected · microphone off')
  if(callId && session) authorized('/rest/v1/hp2_calls?id=eq.'+callId,{method:'DELETE'}).catch(()=>{})
  callId=null
}
async function refresh(){
  const generation=sessionGeneration
  try{
    const rows=await authorized('/rest/v1/hp2_devices?source_kind=eq.pc&select=id,video,mic,talk,seen_at&order=seen_at.desc')
    if(generation!==sessionGeneration)return
    devices=rows.filter(d=>Date.now()-Date.parse(d.seen_at)<60000)
    el('devices').replaceChildren(...devices.map(d=>new Option('PC '+d.id.slice(0,8)+' · '+[d.video&&'Video',d.mic&&'Audio',d.talk&&'Talk'].filter(Boolean).join(' / '),d.id)))
    el('start').disabled=!!pc||!devices.length
    if(!pc)status(devices.length?'Select a PC and connect':'No PC online · enable remote access on the PC')
  }catch{if(!pc)status('Device list unavailable · check sign-in and database setup')}
}
const sleep=ms=>new Promise(r=>setTimeout(r,ms))
async function start(){
  const d=devices.find(row=>row.id===el('devices').value)
  if(!d||pc)return
  const rev=++revision
  const active=()=>revision===rev
  try{
    el('start').disabled=true
    el('stop').disabled=false
    status('Connecting…')
    const peer=pc=new RTCPeerConnection({iceServers:[{urls:'stun:stun.l.google.com:19302'}]})
    const stream=new MediaStream()
    el('video').srcObject=stream
    peer.ontrack=e=>stream.addTrack(e.track)
    peer.onconnectionstatechange=()=>{
      if(!active())return
      if(peer.connectionState==='failed'){stop();status('Connection failed · check network');return}
      if(peer.connectionState==='connected'){
        el('talk').disabled=!microphone
        status(microphone?'Live · viewer microphone open, muted until held':'Live · viewer microphone off')
      }
    }
    if(d.video)peer.addTransceiver('video',{direction:'recvonly'})
    if(d.talk&&el('opt').checked){
      const input=await navigator.mediaDevices.getUserMedia({audio:true})
      if(!active()){input.getTracks().forEach(t=>t.stop());return}
      microphone=input.getAudioTracks()[0]
      microphone.enabled=false
      peer.addTransceiver(microphone,{direction:d.mic?'sendrecv':'sendonly'})
    }else if(d.mic)peer.addTransceiver('audio',{direction:'recvonly'})
    if(!peer.getTransceivers().length)throw Error()
    await peer.setLocalDescription(await peer.createOffer())
    const end=Date.now()+15000
    while(peer.iceGatheringState!=='complete'){
      if(!active())return
      if(Date.now()>end)throw Error()
      await sleep(100)
    }
    if(!active())return
    const [created]=await authorized('/rest/v1/hp2_calls?select=id',{method:'POST',representation:true,body:{device:d.id,offer:peer.localDescription.sdp}})
    if(!active())return
    const id=callId=created.id
    const path='/rest/v1/hp2_calls?id=eq.'+id
    const deadline=Date.now()+35000
    while(active()){
      const rows=await authorized(path+'&select=answer')
      if(!active())return
      if(!rows.length||Date.now()>deadline)throw Error()
      if(rows[0].answer){
        await peer.setRemoteDescription({type:'answer',sdp:rows[0].answer})
        break
      }
      await sleep(1000)
    }
    if(!active())return
    heartbeat=setInterval(async()=>{
      if(!active())return
      try{
        await authorized(path,{method:'PATCH',body:{expires_at:new Date(Date.now()+45000).toISOString()}})
        if(active()&&!(await authorized(path+'&select=id')).length)throw Error()
      }catch{if(active())stop()}
    },12000)
  }catch{if(active()){stop();status('Could not connect · check permissions, PC availability and network')}}
}
el('talk').onpointerdown=e=>{
  if(!microphone||e.button!==0)return
  e.currentTarget.setPointerCapture(e.pointerId)
  microphone.enabled=true
  el('talk').textContent='Talking · release to mute'
}
for(const event of ['pointerup','pointercancel','lostpointercapture'])el('talk').addEventListener(event,release)
window.addEventListener('blur',release)
document.addEventListener('visibilitychange',release)
window.addEventListener('pagehide',stop)
el('refresh').onclick=refresh
el('start').onclick=start
el('stop').onclick=stop
window.directPC={stop,refresh}
if(session&&!$('dashboard').hidden)refresh()
})()
