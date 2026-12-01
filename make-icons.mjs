import {mkdir,readFile,writeFile} from 'node:fs/promises';

// Keep the approved artwork as an input so every build preserves the icon.
await mkdir(new URL('./icons/',import.meta.url),{recursive:true});
for(const size of [192,512]){
  const png=await readFile(new URL(`./assets/branding/snowboard-xtreme/avatar-${size}.png`,import.meta.url));
  if(png.readUInt32BE(0)!==0x89504e47||png.readUInt32BE(16)!==size||png.readUInt32BE(20)!==size){
    throw new Error(`The approved ${size}px application icon is invalid`);
  }
  await writeFile(new URL(`./icons/icon-${size}.png`,import.meta.url),png);
}
