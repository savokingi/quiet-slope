// Profiles an explicitly debuggable test APK, never enables debugging in release.
import {execFileSync} from 'node:child_process';
import {mkdirSync,writeFileSync} from 'node:fs';
const adbPath=process.env.ANDROID_ADB||'C:/Users/sevas/AppData/Local/Temp/snowboard-emulator-sdk/platform-tools/adb.exe';
const serial=process.env.ANDROID_SERIAL||'emulator-5556';
const pkg='com.savokingi.quietslope.debug',tag=process.argv[2]||'current';
const out=new URL(`../.deploy/android-perf-${tag}/`,import.meta.url);mkdirSync(out,{recursive:true});
const adb=(...args)=>execFileSync(adbPath,['-s',serial,...args],{encoding:'utf8'}).trim();
if(adb('shell','getprop','ro.kernel.qemu')!=='1')throw Error('Use an Android test emulator');
const pid=adb('shell','pidof',pkg);if(!/^\d+$/.test(pid))throw Error('Launch the debug APK first');
adb('forward','tcp:9222',`localabstract:webview_devtools_remote_${pid}`);
const targets=await(await fetch('http://127.0.0.1:9222/json/list')).json();
const target=targets.find(t=>t.url==='https://appassets.androidplatform.net/assets/index.html');
if(!target)throw Error('No bundled game debug target');
const socket=new WebSocket(target.webSocketDebuggerUrl);
await new Promise((ok,fail)=>{socket.onopen=ok;socket.onerror=fail;});
let id=0;const pending=new Map();
socket.onmessage=({data})=>{const message=JSON.parse(data),entry=pending.get(message.id);if(!entry)return;pending.delete(message.id);clearTimeout(entry.timer);message.error?entry.fail(Error(message.error.message)):entry.ok(message.result);};
const call=(method,params={})=>new Promise((ok,fail)=>{const key=++id,timer=setTimeout(()=>{pending.delete(key);fail(Error(`${method} timed out`));},120000);pending.set(key,{ok,fail,timer});socket.send(JSON.stringify({id:key,method,params}));});
const evaluate=async expression=>{const value=await call('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true});if(value.exceptionDetails)throw Error(value.exceptionDetails.text);return value.result.value;};
const percentile=(v,p)=>[...v].sort((a,b)=>a-b)[Math.min(v.length-1,Math.floor(v.length*p))];
const results={backend:'Android WebView debug APK; emulator software GPU; not a physical phone FPS claim',cases:[]};
try{
  await call('Performance.enable');
  await evaluate("(()=>{const s=document.getElementById('game').dataset.state;if(s==='playing')document.getElementById('pause').click();if(s==='crashed')document.getElementById('menu-crash').click();else if(s==='paused'||s==='playing')document.getElementById('menu-pause').click();return true;})()");
  for(const name of ['menu','playing','paused']){
    if(name==='playing')await evaluate("document.getElementById('start').click();true");
    if(name==='paused')await evaluate("if(document.getElementById('game').dataset.state==='playing')document.getElementById('pause').click();true");
    adb('shell','dumpsys','gfxinfo',pkg,'reset');
    const before=await call('Performance.getMetrics');
    const sample=await evaluate(`new Promise(resolve=>{
      const gaps=[],counts=[],node=document.getElementById('game');let last,warm=5;
      const started=performance.now();
      function step(now){if(warm>0){warm--;last=now;}else{gaps.push(now-last);last=now;counts.push(Number(node.dataset.fps)||0);}
        if(gaps.length<35)requestAnimationFrame(step);else{const sample={gaps,counts,elapsed:performance.now()-started,state:node.dataset.state,distance:node.dataset.distance,canvas:[document.getElementById('landscape').width,document.getElementById('landscape').height]};if('${name}'==='playing')document.getElementById('pause').click();resolve(sample);}}
      requestAnimationFrame(step);
    })`);
    const after=await call('Performance.getMetrics');
    const metric=(set,key)=>set.metrics.find(m=>m.name===key)?.value||0;
    const result={name,state:sample.state,canvas:sample.canvas,distance:sample.distance,rafMedianMs:percentile(sample.gaps,.5),rafP95Ms:percentile(sample.gaps,.95),rafHz:1000/(sample.gaps.reduce((a,b)=>a+b)/sample.gaps.length),reportedSceneFps:percentile(sample.counts,.5),mainTaskSeconds:metric(after,'TaskDuration')-metric(before,'TaskDuration'),elapsedSeconds:sample.elapsed/1000};
    if(sample.state!==name)throw Error(`Expected ${name}, got ${sample.state}`);
    results.cases.push(result);
    writeFileSync(new URL(`${name}-gfxinfo.txt`,out),adb('shell','dumpsys','gfxinfo',pkg,'framestats'));
    writeFileSync(new URL(`${name}.png`,out),execFileSync(adbPath,['-s',serial,'exec-out','screencap','-p']));
    console.log(JSON.stringify(result));
  }
  await evaluate("document.getElementById('menu-pause').click();true");
  writeFileSync(new URL('results.json',out),JSON.stringify(results,null,2));
}finally{socket.close();adb('forward','--remove','tcp:9222');}
