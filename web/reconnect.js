// Retry read-only state refreshes. Mutations are always initiated by a person.
export function poller({poll,allowed,hidden,clock=globalThis}) {
  let failures=0,timer,active=false,stopped=false;
  function schedule(ms){
    clock.clearTimeout(timer);
    if(!stopped&&allowed())timer=clock.setTimeout(check,ms);
  }
  async function check(){
    if(active||stopped||!allowed())return;
    active=true;
    let ok;
    try{ok=await poll()}catch{ok=false}
    finally{active=false}
    if(ok===null)return schedule(1200);
    failures=ok?0:failures+1;
    schedule(failures?Math.min(30000,1500*2**Math.min(failures-1,5)):hidden()?25000:5000);
  }
  return {start:()=>schedule(5000),wake:()=>schedule(20),stop:()=>{stopped=true;clock.clearTimeout(timer)}};
}
