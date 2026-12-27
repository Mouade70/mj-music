import {writeFileSync} from 'fs'
const AUD='https://discoveryprovider.audius.co/v1'
const j=await (await fetch(`${AUD}/tracks/trending?limit=30`)).json()
const tracks=(j.data||[]).map(t=>({id:'au:'+t.id,title:t.title,artist:t.user?.name||'Unknown',artistId:'au:'+(t.user?.id||''),album:t.genre,duration:t.duration||0,artwork:t.artwork?.['480x480']||'',source:'audius',streamUrl:`${AUD}/tracks/${t.id}/stream`,preview:false,genre:t.genre,plays:t.play_count}))
writeFileSync('public/data/trending.json',JSON.stringify({generatedAt:new Date().toISOString(),tracks},null,1))
console.log('snapshot',tracks.length)
