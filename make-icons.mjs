import {mkdir,writeFile} from 'node:fs/promises';
import {deflateSync} from 'node:zlib';
const table=Array.from({length:256},(_,n)=>{let c=n;for(let i=0;i<8;i++)c=c&1?0xedb88320^(c>>>1):c>>>1;return c>>>0;});
function crc(buffer){let c=0xffffffff;for(const v of buffer)c=table[(c^v)&255]^(c>>>8);return(c^0xffffffff)>>>0;}
function chunk(type,data){const name=Buffer.from(type),length=Buffer.alloc(4),checksum=Buffer.alloc(4);length.writeUInt32BE(data.length);checksum.writeUInt32BE(crc(Buffer.concat([name,data])));return Buffer.concat([length,name,data,checksum]);}
function pointSegment(x,y,a,b){const dx=b[0]-a[0],dy=b[1]-a[1],t=Math.max(0,Math.min(1,((x-a[0])*dx+(y-a[1])*dy)/(dx*dx+dy*dy)));return Math.hypot(x-a[0]-t*dx,y-a[1]-t*dy);}
await mkdir(new URL('./icons/',import.meta.url),{recursive:true});
for(const size of [192,512]){
  const stride=size*4+1,raw=Buffer.alloc(stride*size),line=[[92,332],[219,163],[298,275],[347,213],[424,332]];
  for(let y=0;y<size;y++)for(let x=0;x<size;x++){
    const px=(x+.5)*512/size,py=(y+.5)*512/size;
    let lit=line.slice(1).some((p,i)=>pointSegment(px,py,line[i],p)<8);
    if(px>133&&px<379){const board=371+16*Math.sin((px-133)/246*Math.PI);lit ||= Math.abs(py-board)<6.5;}
    const at=y*stride+1+x*4,color=lit?[188,238,242]:[6,53,75];raw[at]=color[0];raw[at+1]=color[1];raw[at+2]=color[2];raw[at+3]=255;
  }
  const header=Buffer.alloc(13);header.writeUInt32BE(size);header.writeUInt32BE(size,4);header[8]=8;header[9]=6;
  await writeFile(new URL(`./icons/icon-${size}.png`,import.meta.url),Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),chunk('IHDR',header),chunk('IDAT',deflateSync(raw)),chunk('IEND',Buffer.alloc(0))]));
}
