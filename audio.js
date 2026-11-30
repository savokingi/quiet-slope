export class SnowAudio {
  constructor(){this.ctx=null;this.enabled=false;this.blocked=false;this.voices=new Set();}
  init(){
    if(this.blocked)return;
    if(this.ctx){this.ctx.resume().catch(()=>{});return;}
    try{
      this.ctx=new(window.AudioContext||window.webkitAudioContext)();const ac=this.ctx;
      const buffer=ac.createBuffer(1,ac.sampleRate*3,ac.sampleRate),data=buffer.getChannelData(0);let last=0;
      for(let i=0;i<data.length;i++){last=(last+(Math.random()*2-1)*.03)/1.03;data[i]=last*4;}
      const noise=ac.createBufferSource();noise.buffer=buffer;noise.loop=true;
      this.filter=ac.createBiquadFilter();this.filter.type='lowpass';this.filter.frequency.value=450;
      this.gain=ac.createGain();this.gain.gain.value=0;this.master=ac.createGain();this.master.gain.value=1;
      noise.connect(this.filter);this.filter.connect(this.gain);this.gain.connect(this.master);this.master.connect(ac.destination);noise.start();this.active(this.enabled);
    }catch{this.ctx=null;}
  }
  active(value){this.enabled=value;if(this.ctx){this.gain.gain.setTargetAtTime(value&&!this.blocked?.12:0,this.ctx.currentTime,.2);if(value&&!this.blocked)this.ctx.resume().catch(()=>{});}}
  setBlocked(value){
    this.blocked=Boolean(value);if(!this.ctx)return;
    this.master.gain.setValueAtTime(value?0:1,this.ctx.currentTime);
    if(value){for(const voice of this.voices){try{voice.stop();}catch{}}this.voices.clear();this.ctx.suspend().catch(()=>{});}
    else if(this.enabled)this.ctx.resume().catch(()=>{});
  }
  update(speed,grounded,brake,grinding=false){if(!this.ctx||!this.enabled||this.blocked)return;const t=this.ctx.currentTime;this.filter.frequency.setTargetAtTime(grinding?1100+speed*80:170+speed*45+(brake?500:0),t,.12);this.gain.gain.setTargetAtTime(grinding?.16:grounded?(brake?.23:.13):.035,t,.08);}
  land(){
    if(!this.ctx||!this.enabled||this.blocked)return;const ac=this.ctx,osc=ac.createOscillator(),gain=ac.createGain();
    osc.frequency.setValueAtTime(90,ac.currentTime);osc.frequency.exponentialRampToValueAtTime(32,ac.currentTime+.16);
    gain.gain.setValueAtTime(.06,ac.currentTime);gain.gain.exponentialRampToValueAtTime(.001,ac.currentTime+.2);osc.connect(gain);gain.connect(this.master);this.voices.add(osc);osc.onended=()=>this.voices.delete(osc);osc.start();osc.stop(ac.currentTime+.22);
  }
  crash(impact=5){
    if(!this.ctx||this.blocked)return;
    const ac=this.ctx,osc=ac.createOscillator(),gain=ac.createGain();
    const power=Math.min(.14,.045+Math.abs(impact)*.008);
    osc.type='triangle';osc.frequency.setValueAtTime(85,ac.currentTime);osc.frequency.exponentialRampToValueAtTime(24,ac.currentTime+.22);
    gain.gain.setValueAtTime(power,ac.currentTime);gain.gain.exponentialRampToValueAtTime(.001,ac.currentTime+.28);
    osc.connect(gain);gain.connect(this.master);this.voices.add(osc);osc.onended=()=>this.voices.delete(osc);osc.start();osc.stop(ac.currentTime+.30);
  }
}
