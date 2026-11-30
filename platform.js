// Distribution services stay outside the physics and renderer. The ordinary
// web build never initializes an advertising or portal SDK.
export class GamePlatform {
  constructor({env=globalThis,mode,now=()=>Date.now(),setTimer=(callback,ms)=>globalThis.setTimeout(callback,ms),clearTimer=id=>globalThis.clearTimeout(id)}={}) {
    this.env=env;this.events=env.window||env;this.document=env.document;
    this.mode=mode||this.document?.querySelector('meta[name="quiet-slope-platform"]')?.getAttribute('content')||'web';
    this.embedded=this.mode!=='web';this.now=now;this.setTimer=setTimer;this.clearTimer=clearTimer;
    this.sdk=null;this.safeStorage=null;this.language='ru';this.detectedLanguage='ru';
    this.initialized=this.mode!=='yandex';this.blocks=new Set();this.listeners=new Set();
    this.requestedGameplay=false;this.running=false;this.readySent=false;
    this.playSeconds=0;this.completedRides=0;this.lastAdSeconds=0;this.lastAdRide=0;this.ad=null;this.adSequence=0;
    this.storage={
      getItem:key=>(this.safeStorage||this.env.localStorage).getItem(key),
      setItem:(key,value)=>(this.safeStorage||this.env.localStorage).setItem(key,value),
      removeItem:key=>(this.safeStorage||this.env.localStorage).removeItem(key),
    };
    if(this.mode==='android'){
      this.events.addEventListener('quiet-slope-host',event=>{
        if(['pause','resume'].includes(event.detail?.state))this.setSuspended('native',event.detail.state==='pause');
        if(event.detail?.state==='resume'&&!this.document?.hidden)this.setSuspended('focus',false);
      });
      this.events.addEventListener('quiet-slope-ad',event=>this.nativeAdEvent(event.detail));
    }
  }

  async initialize() {
    if(this.initialized)return this;
    const YaGames=this.env.YaGames||this.events.YaGames;
    if(!YaGames?.init)throw new Error('Yandex Games SDK is unavailable');
    this.sdk=await YaGames.init();
    this.sdk.on?.('game_api_pause',()=>this.setSuspended('sdk',true));
    this.sdk.on?.('game_api_resume',()=>this.setSuspended('sdk',false));
    this.detectedLanguage=this.sdk.environment?.i18n?.lang||'ru';
    // Only Russian is declared in the portal listing. Unsupported languages
    // use that supported translation, after reading the SDK language at boot.
    this.language='ru';
    if(this.document?.documentElement){
      this.document.documentElement.lang=this.language;
      this.document.documentElement.dataset.portalLanguage=this.detectedLanguage;
    }
    if(this.sdk.getStorage){try{this.safeStorage=await this.sdk.getStorage();}catch{ /* Archive SDK also wraps localStorage. */ }}
    this.initialized=true;return this;
  }

  get blocked(){return this.blocks.size>0;}
  onSuspension(callback){this.listeners.add(callback);callback(this.blocked);return()=>this.listeners.delete(callback);}
  setSuspended(reason,value){
    const before=this.blocked;
    if(value)this.blocks.add(reason);else this.blocks.delete(reason);
    this.syncGameplay();
    if(before!==this.blocked)for(const listener of this.listeners)listener(this.blocked);
  }
  setGameplay(playing){this.requestedGameplay=Boolean(playing);this.syncGameplay();}
  syncGameplay(){
    const active=this.requestedGameplay&&!this.blocked;
    if(active===this.running)return;
    this.running=active;
    const api=this.sdk?.features?.GameplayAPI;
    try{if(active)api?.start();else api?.stop();}catch{ /* Metrics must never interrupt a ride. */ }
  }
  ready(){
    if(this.readySent)return;this.readySent=true;
    try{this.sdk?.features?.LoadingAPI?.ready();}catch{ /* The game is already usable. */ }
  }
  tick(dt){if(this.running&&Number.isFinite(dt)&&dt>0)this.playSeconds+=Math.min(dt,.125);}
  completeRide(){this.completedRides++;}

  nativeBridge(){return this.env.QuietSlopeAndroid||this.events.QuietSlopeAndroid;}
  canShowInterstitial(){
    if(this.mode==='yandex')return typeof this.sdk?.adv?.showFullscreenAdv==='function';
    if(this.mode==='android'){
      try{return Boolean(this.nativeBridge()?.isInterstitialReady());}catch{return false;}
    }
    return false;
  }
  shouldShowInterstitial(){
    return !this.blocked&&!this.ad&&this.completedRides-this.lastAdRide>=3
      &&this.playSeconds-this.lastAdSeconds>=90&&this.canShowInterstitial();
  }

  showInterstitial(){
    if(!this.shouldShowInterstitial())return Promise.resolve({shown:false,reason:'not-due'});
    this.lastAdSeconds=this.playSeconds;this.lastAdRide=this.completedRides;
    return new Promise(resolve=>{
      const id=`qs-${++this.adSequence}`;
      const finish=(shown,reason)=>{
        if(this.ad?.id!==id)return;
        this.clearTimer(this.ad.timer);this.ad=null;this.setSuspended('ad',false);resolve({shown,reason});
      };
      const open=()=>{
        if(this.ad?.id!==id)return;
        this.ad.opened=true;this.clearTimer(this.ad.timer);this.setSuspended('ad',true);
      };
      this.ad={id,opened:false,finish,open,timer:null};
      // A request that never opens must not strand the result screen. Once
      // opened, the SDK owns its duration and must deliver the close callback.
      this.ad.timer=this.setTimer(()=>finish(false,'timeout'),12000);
      try{
        if(this.mode==='yandex')this.sdk.adv.showFullscreenAdv({callbacks:{
          onOpen:open,onClose:shown=>finish(Boolean(shown),'closed'),onError:()=>finish(false,'error'),
        }});
        else this.nativeBridge().showInterstitial(id);
      }catch{finish(false,'error');}
    });
  }
  nativeAdEvent(detail){
    const ad=this.ad;if(!ad||detail?.id!==ad.id)return;
    if(detail.state==='opened')ad.open();
    else if(['closed','error','unavailable'].includes(detail.state))ad.finish(ad.opened&&detail.state==='closed',detail.state);
  }
  async requestFullscreen(){
    if(this.mode==='android')return true;
    if(this.mode!=='yandex')return false;
    try{const api=this.sdk?.screen?.fullscreen;if(api?.status!=='on')await api?.request();return Boolean(api);}catch{return false;}
  }
}
