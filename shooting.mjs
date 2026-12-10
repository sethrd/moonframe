import { MINUTE, dayPlan, skyAt, localParts, stepDate } from './planner.mjs';
const clamp = x => Math.max(0, Math.min(1, x));
// A transparent heuristic, not a probability of success. Sample 15-minute slots.
export function astronomyScore(sky, shot, clearance) {
  const { altitude: a, sunAltitude: s, fraction: f, elongation: e } = sky;
  if (![a,s,f,e,clearance].every(Number.isFinite) || a < Math.max(clearance, 2) || e < 11) return null;
  const near = (x,target,span) => clamp(1-Math.abs(x-target)/span);
  let light, height, phase;
  switch (shot) {
    case 'detail':
      light=clamp((8-s)/26); height=clamp(a/55);
      phase=.55+.45*Math.sin(Math.PI*clamp(f*.85+.075)); break;
    case 'skyline':
      light=near(s,-4,14); height=near(a,10,35); phase=clamp(.35+.65*f); break;
    case 'wide':
      light=near(s,-4,14); height=near(a,18,35); phase=clamp(.35+.65*f); break;
    case 'earthshine':
      if (f < .025 || f > .28 || s > 0 || a > 45) return null;
      light=near(s,-10,18); height=near(a,20,25); phase=near(f,.10,.18); break;
    case 'silhouette':
      if (f < .65 || a > 25 || s > 8) return null;
      light=near(s,-4,18); height=near(a,6,20); phase=clamp((f-.5)/.5); break;
    case 'daytime':
      if (s < 2 || e < 35 || f < .20) return null;
      light=clamp(s/20); height=clamp(a/45); phase=clamp(f/.65); break;
    default: return null;
  }
  const weights = shot==='earthshine' ? [.30,.35,.35] : [.48,.37,.15];
  return 100*(weights[0]*height+weights[1]*light+weights[2]*phase);
}
export function scoreSlot(sky, shot, clearance, weather) {
  const astro = astronomyScore(sky,shot,clearance);
  if (astro === null || weather?.tone === 'hazard') return null;
  const hasWeather = Number.isFinite(weather?.clouds) && Number.isFinite(weather?.chance);
  const quality = hasWeather ? clamp(1-.8*weather.clouds/100-.5*weather.chance/100-(weather.short==='Fog'?.4:0)-(weather.short==='Wet weather'?.2:0)) : null;
  return { score: hasWeather ? astro*(.35+.65*quality) : astro, hasWeather, clouds: hasWeather ? weather.clouds : null };
}
export function findWindows({startDate, days=7, now, shot, clearance, weatherAt, getDay=dayPlan}) {
  const windows = [];
  for(let d=0;d<days;d++) {
    const date=stepDate(startDate,d), plan=getDay(date);
    if(!plan)continue;
    const slots=[];
    for(let start=plan.start;start+15*MINUTE<=plan.end;start+=15*MINUTE){
      if(start<+now)continue;
      const end=start+15*MINUTE, mid=new Date(start+7.5*MINUTE), sky=skyAt(mid);
      // Check the ends too so a window never straddles a clearance or storm boundary.
      const a=skyAt(new Date(start)), b=skyAt(new Date(end-1));
      if(astronomyScore(a,shot,clearance)===null || astronomyScore(b,shot,clearance)===null)continue;
      const w=weatherAt(mid), w2=weatherAt(new Date(end-1));
      if(w2?.tone==='hazard')continue;
      const info=scoreSlot(sky,shot,clearance,w);
      if(info && info.score>=48)slots.push({start,end,mid:+mid,altitude:sky.altitude,sun:sky.sunAltitude,...info});
    }
    // Contiguous qualifying slots; keep the best 60–120 minutes of each run.
    let run=[];
    function finish(){
      if(run.length>=2){
        const count=Math.min(run.length,8);let best=null;
        for(let i=0;i+count<=run.length;i++){
          const part=run.slice(i,i+count), mean=part.reduce((s,x)=>s+x.score,0)/count;
          if(!best||mean>best.score){const peak=part.reduce((a,b)=>a.score>=b.score?a:b);
            best={date,start:part[0].start,end:part.at(-1).end,instant:Math.floor(peak.mid/MINUTE)*MINUTE,score:mean,altitude:peak.altitude,sun:peak.sun,hasWeather:peak.hasWeather,clouds:peak.hasWeather?Math.round(part.reduce((s,x)=>s+x.clouds,0)/count):null};}
        }
        if(best)windows.push(best);
      }
      run=[];
    }
    for(const slot of slots){if(run.length && (run.at(-1).end!==slot.start||run.at(-1).hasWeather!==slot.hasWeather))finish();run.push(slot);}finish();
  }
  return windows.sort((a,b)=>b.score-a.score||a.start-b.start);
}
