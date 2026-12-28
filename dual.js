// Shared by the authenticated HomePanel and Security dashboards.
;(() => {
  const root = document.getElementById('dual')
  const get = id => root.querySelector('#dual-'+id)
  const slots = ['laptop','pc']
  const calls = new Map()
  const ice = {iceServers:[{urls:'stun:stun.l.google.com:19302'}]}
  let publisher, epoch=0, timer, refreshing=false, watching=false
  const pause = ms => new Promise(resolve=>setTimeout(resolve,ms))
  const api2 = (path,method='GET',body) => authorized('/rest/v1/hp2_'+path,
    {method,body,representation:method==='POST'||method==='PATCH'})
  const label = (slot,text) => get(slot+'-state').textContent=text
  async function local(peer,description,alive) {
    await peer.setLocalDescription(description)
    const deadline=Date.now()+15000
    while(peer.iceGatheringState!=='complete'){
      if(!alive()||Date.now()>deadline) throw Error()
      await pause(100)
    }
    if(!alive()) throw Error()
    return peer.localDescription.sdp
  }
  function drop(slot,text='Off'){
    const c=calls.get(slot)
    calls.delete(slot)
    if(c){
      clearInterval(c.timer)
      clearTimeout(c.timeout)
      c.peer.close()
      if(c.path&&session) api2(c.path,'DELETE').catch(()=>{})
    }
    get(slot).srcObject=null
    label(slot,text)
  }
  async function connect(slot,id,audio=false){
    if(!id){label(slot,'Offline');return}
    if(publisher?.id===id){
      get(slot).srcObject=publisher.stream
      label(slot,'Live · local preview')
      return
    }
    const peer=new RTCPeerConnection(ice)
    const c={peer,id}
    calls.set(slot,c)
    const alive=()=>calls.get(slot)===c
    const fail=()=>{if(alive())drop(slot,'Unavailable · retrying')}
    label(slot,'Connecting…')
    try{
      peer.addTransceiver('video',{direction:'recvonly'})
      if(audio)peer.addTransceiver('audio',{direction:'recvonly'})
      const video=get(slot)
      const media=new MediaStream()
      video.muted=!audio
      video.srcObject=media
      peer.ontrack=e=>{
        if(!alive()||!(e.track.kind==='video'||(audio&&e.track.kind==='audio')))return
        media.addTrack(e.track)
        video.play().catch(()=>{
          if(!alive()||video.muted)return
          video.muted=true
          video.play().catch(()=>{})
          label(slot,'Live · unmute for sound')
        })
      }
      peer.onconnectionstatechange=()=>{
        if(!alive())return
        if(peer.connectionState==='connected'){
          clearTimeout(c.timeout)
          label(slot,audio?(media.getAudioTracks().length?(video.muted?'Live · unmute for sound':'Live · audio'):'Live · audio unavailable'):'Live')
        }
        if(peer.connectionState==='failed')fail()
      }
      c.timeout=setTimeout(fail,50000)
      const offer=await local(peer,await peer.createOffer(),alive)
      const [row]=await api2('calls?select=id','POST',{device:id,offer})
      c.path='calls?id=eq.'+row.id
      if(!alive()){if(session)await api2(c.path,'DELETE');return}
      while(alive()){
        const [record]=await api2(c.path+'&select=answer')
        if(!alive())return
        if(!record)throw Error()
        if(record.answer){
          await peer.setRemoteDescription({type:'answer',sdp:record.answer})
          if(!alive())return
          c.timer=setInterval(async()=>{
            try{
              if(!alive())return
              const rows=await api2(c.path+'&select=id','PATCH',{expires_at:new Date(Date.now()+45000).toISOString()})
              if(!rows.length)fail()
            }catch{fail()}
          },12000)
          return
        }
        await pause(1000)
      }
    }catch{fail()}
  }
  async function refresh(){
    if(!session||refreshing)return
    const rev=epoch
    refreshing=true
    try{
      const rows=await api2('devices?video=eq.true&select=id,source_kind,seen_at,mic&order=seen_at.desc')
      if(rev!==epoch)return
      for(const slot of slots){
        const select=get(slot+'-id'), old=select.value
        const sources=rows.filter(d=>d.source_kind===slot&&Date.now()-Date.parse(d.seen_at)<60000)
        select.replaceChildren(...sources.map(d=>new Option((slot==='pc'?'PC ':'Laptop ')+d.id.slice(0,8),d.id)))
        if(sources.some(d=>d.id===old))select.value=old
        if(watching&&!calls.has(slot))connect(slot,select.value,slot==='pc'&&sources.some(d=>d.id===select.value&&d.mic))
        else if(!watching&&!calls.has(slot))label(slot,sources.length?'Available':'Offline')
      }
      get('message').textContent=watching?'Watching available cameras · use the PC player for sound':'Choose cameras and select Watch both'
    }catch{if(rev===epoch)get('message').textContent='Check account access and dual camera SQL setup'}
    finally{refreshing=false}
  }
  function stopView(){
    watching=false
    clearInterval(timer)
    for(const slot of slots)drop(slot)
    get('message').textContent='Viewing stopped'
  }
  function endShare(){
    const p=publisher
    publisher=null
    if(p){
      clearTimeout(p.timer)
      p.stream?.getTracks().forEach(t=>t.stop())
      for(const peer of p.peers.values())peer.close()
      if(p.id&&session)api2('devices?id=eq.'+p.id,'DELETE').catch(()=>{})
      if(get('laptop').srcObject===p.stream)drop('laptop')
    }
    get('share').textContent='Share laptop camera'
    get('sharing').textContent='Sharing off'
  }
  async function poll(p){
    if(p!==publisher)return
    try{
      if(Date.now()>p.next){
        const updated=await api2('devices?id=eq.'+p.id+'&select=id','PATCH',{video:true})
        if(!updated.length)throw Error()
        p.next=Date.now()+18000
      }
      const rows=await api2('calls?device=eq.'+p.id+'&expires_at=gt.now()&order=created_at.desc&limit=8')
      if(p!==publisher)return
      for(const [id,peer] of p.peers){
        if(!rows.some(r=>r.id===id)||peer.connectionState==='failed'){
          peer.close()
          p.peers.delete(id)
        }
      }
      const r=rows.find(row=>!row.answer&&!p.peers.has(row.id))
      if(p.peers.size<2&&r){
        const peer=new RTCPeerConnection(ice)
        p.peers.set(r.id,peer)
        await peer.setRemoteDescription({type:'offer',sdp:r.offer})
        if(p!==publisher)return
        peer.addTrack(p.stream.getVideoTracks()[0],p.stream)
        for(const t of peer.getTransceivers())t.direction=t.sender.track?'sendonly':'inactive'
        const answer=await local(peer,await peer.createAnswer(),()=>p===publisher)
        await api2('calls?id=eq.'+r.id+'&answer=is.null','PATCH',{answer})
      }
      if(p===publisher){
        const count=[...p.peers.values()].filter(peer=>peer.connectionState==='connected').length
        get('sharing').textContent=count?'Camera on · viewers '+count:'Camera on · waiting for viewer'
        p.timer=setTimeout(()=>poll(p),2000)
      }
    }catch{if(p===publisher){endShare();get('sharing').textContent='Sharing stopped · check connection'}}
  }
  get('share').onclick=async()=>{
    if(publisher){endShare();return}
    if(!session||!confirm('Share this laptop camera with viewers signed into this account? Video only.'))return
    const p=publisher={next:0,peers:new Map()}
    get('share').textContent='Stop sharing'
    get('sharing').textContent='Requesting camera permission…'
    try{
      p.stream=await navigator.mediaDevices.getUserMedia({video:{width:{ideal:1920},height:{ideal:1080},frameRate:{ideal:30}},audio:false})
      if(p!==publisher){p.stream.getTracks().forEach(t=>t.stop());return}
      p.stream.getVideoTracks()[0].onended=()=>{if(p===publisher)endShare()}
      const user=await authorized('/auth/v1/user')
      if(p!==publisher)return
      p.id=crypto.randomUUID()
      await api2('devices','POST',{id:p.id,owner:user.id,source_kind:'laptop',video:true,mic:false,talk:false})
      if(p!==publisher){if(session)await api2('devices?id=eq.'+p.id,'DELETE');return}
      drop('laptop')
      get('laptop').srcObject=p.stream
      label('laptop','Live · local preview')
      poll(p)
      refresh()
    }catch{if(p===publisher){endShare();get('sharing').textContent='Sharing unavailable · check camera permission and database'}}
  }
  for(const slot of slots)get(slot+'-id').onchange=()=>{drop(slot);if(watching)refresh()}
  get('watch').onclick=()=>{stopView();watching=true;refresh();timer=setInterval(refresh,9000)}
  get('stop').onclick=stopView
  get('refresh').onclick=refresh
  function stop(){epoch++;stopView();endShare();for(const slot of slots)get(slot+'-id').replaceChildren()}
  window.hpDual={stop,refresh}
  window.addEventListener('pagehide',stop)
  if(session)refresh()
})()
