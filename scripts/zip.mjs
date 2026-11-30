import {deflateRawSync} from 'node:zlib';

const zipCrcTable=Array.from({length:256},(_,index)=>{
  let value=index;for(let bit=0;bit<8;bit++)value=(value&1)?0xedb88320^(value>>>1):value>>>1;
  return value>>>0;
});
export function zipCrc32(data){let crc=0xffffffff;for(const byte of data)crc=zipCrcTable[(crc^byte)&255]^(crc>>>8);return (crc^0xffffffff)>>>0;}

// Small, deterministic ZIP archives using the standard deflate format. All
// release entries are explicit: caches, source videos and signing keys cannot
// accidentally enter the archive through a recursive directory walk.
export function createZip(entries){
  if(entries.length>65535)throw new Error('ZIP entry limit exceeded');
  const locals=[],central=[],names=new Set();let offset=0;
  for(const entry of entries){
    if(!/^[a-zA-Z0-9_./-]+$/.test(entry.name)||entry.name.startsWith('/')||entry.name.split('/').includes('..')||names.has(entry.name))throw new Error('Unsafe or duplicate ZIP path');
    names.add(entry.name);
    const name=Buffer.from(entry.name,'utf8'),data=Buffer.from(entry.data),compressed=deflateRawSync(data,{level:9}),crc=zipCrc32(data);
    if(data.length>0xffffffff||compressed.length>0xffffffff||offset>0xffffffff)throw new Error('ZIP64 is not supported');
    const local=Buffer.alloc(30);local.writeUInt32LE(0x04034b50,0);local.writeUInt16LE(20,4);local.writeUInt16LE(0x800,6);local.writeUInt16LE(8,8);
    local.writeUInt16LE(0x2821,12);local.writeUInt32LE(crc,14);local.writeUInt32LE(compressed.length,18);local.writeUInt32LE(data.length,22);local.writeUInt16LE(name.length,26);
    locals.push(local,name,compressed);
    const item=Buffer.alloc(46);item.writeUInt32LE(0x02014b50,0);item.writeUInt16LE(20,4);item.writeUInt16LE(20,6);item.writeUInt16LE(0x800,8);item.writeUInt16LE(8,10);
    item.writeUInt16LE(0x2821,14);item.writeUInt32LE(crc,16);item.writeUInt32LE(compressed.length,20);item.writeUInt32LE(data.length,24);item.writeUInt16LE(name.length,28);item.writeUInt32LE(offset,42);
    central.push(item,name);offset+=local.length+name.length+compressed.length;
  }
  const directory=Buffer.concat(central),end=Buffer.alloc(22);end.writeUInt32LE(0x06054b50,0);end.writeUInt16LE(entries.length,8);end.writeUInt16LE(entries.length,10);end.writeUInt32LE(directory.length,12);end.writeUInt32LE(offset,16);
  return Buffer.concat([...locals,directory,end]);
}
