import test from 'node:test';
import assert from 'node:assert/strict';
import {inflateRawSync} from 'node:zlib';
import {createZip,zipCrc32} from '../scripts/zip.mjs';

test('ZIP CRC agrees with the standard known vector',()=>{
  assert.equal(zipCrc32(Buffer.from('123456789')),0xcbf43926);assert.equal(zipCrc32(Buffer.alloc(0)),0);
});
test('archive headers, offsets and contents can be decoded independently',()=>{
  const entries=[{name:'index.html',data:'<html>Тихий склон</html>'},{name:'assets/empty.txt',data:''}],zip=createZip(entries);
  const end=zip.length-22;assert.equal(zip.readUInt32LE(end),0x06054b50);assert.equal(zip.readUInt16LE(end+10),2);
  let directory=zip.readUInt32LE(end+16);
  for(const entry of entries){
    assert.equal(zip.readUInt32LE(directory),0x02014b50);const local=zip.readUInt32LE(directory+42),nameLength=zip.readUInt16LE(directory+28);
    assert.equal(zip.subarray(directory+46,directory+46+nameLength).toString(),entry.name);
    assert.equal(zip.readUInt32LE(local),0x04034b50);assert.equal(zip.readUInt16LE(local+8),8);
    const size=zip.readUInt32LE(local+18),start=local+30+zip.readUInt16LE(local+26),data=inflateRawSync(zip.subarray(start,start+size));
    assert.equal(data.toString(),entry.data);assert.equal(zip.readUInt32LE(local+14),zipCrc32(data));directory+=46+nameLength;
  }
  assert.equal(directory,end);assert.deepEqual(createZip(entries),zip);
});
test('unsafe and duplicate paths cannot enter a store archive',()=>{
  for(const name of ['../key.jks','/absolute','assets/../../key','C:/key','снег.png','folder/file name'])assert.throws(()=>createZip([{name,data:''}]),/Unsafe/);
  assert.throws(()=>createZip([{name:'index.html',data:'a'},{name:'index.html',data:'b'}]),/duplicate/);
});
