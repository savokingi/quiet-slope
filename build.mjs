import { readFile, mkdir, writeFile, cp } from 'node:fs/promises';
import { createHash } from 'node:crypto';
const read = (path) => readFile(new URL(path, import.meta.url), 'utf8');
const target=process.argv.find(arg=>arg.startsWith('--target='))?.slice(9)||'web';
if(!['web','yandex','android'].includes(target))throw new Error('Unknown distribution target: '+target);
const [html, css, terrain, snow, riderPose, airMotion, tricks, collision, crashMotion, obstacles, physics, viewport, input, audio, rider, snowRenderer, scene, progression, ghost, platform, game] = await Promise.all(['index.html', 'styles.css', 'terrain.js', 'snow.js', 'rider-pose.js', 'air-motion.js', 'tricks.js', 'collision.js', 'crash-motion.js', 'obstacles.js', 'physics.js', 'viewport.js', 'input.js', 'audio.js', 'rider.js', 'snow-renderer.js', 'scene.js', 'progression.js', 'ghost.js', 'platform.js', 'game.js'].map(read));
const definitions = [terrain,snow,riderPose,airMotion,tricks,collision,crashMotion,obstacles,physics,viewport,input,audio,rider,snowRenderer,scene,progression,ghost,platform].map(code=>code.replace(/^import[^\n]+\r?\n/gm,'').replace(/^export /gm,'')).join('\n;\n');
const script = definitions + '\n;{\n' + game.replace(/^import[^\n]+\r?\n/gm, '') + '\n}';
let template=html.replace('name="quiet-slope-platform" content="web"',`name="quiet-slope-platform" content="${target}"`);
if(target!=='web')template=template.replace(/<link rel="(?:manifest|icon|apple-touch-icon)"[^>]*>/g,'');
if(target==='yandex')template=template.replace('</head>','<script src="/sdk.js"></script>\n</head>');
if (target === 'android') {
  template = template.replace(/(name="viewport" content="[^"]+)"/, '$1,maximum-scale=1,minimum-scale=1,user-scalable=no"');
  template = template.replace('</head>', `<style>
html, body { touch-action: pan-x pan-y; }
.control-caption kbd { display: none; }
</style>\n</head>`);
}
const output = template.replace('<link rel="stylesheet" href="styles.css">', `<style>${css}</style>`).replace('<script type="module" src="game.js"></script>', `<script type="module">${script.replaceAll('</script', '<\\/script')}</script>`);
if(target!=='web'){
  const directory=target==='yandex'?'yandex-games':'android';
  await mkdir(new URL(`./dist/${directory}/`,import.meta.url),{recursive:true});
  await writeFile(new URL(`./dist/${directory}/index.html`,import.meta.url),output);
  console.log(`Built ${target} distribution in dist/${directory}/.`);
  process.exit(0);
}
await mkdir(new URL('./dist/', import.meta.url), { recursive: true });
await writeFile(new URL('./dist/index.html', import.meta.url), output);
await writeFile(new URL('./dist/.nojekyll', import.meta.url), '');
for(const file of ['manifest.webmanifest','icons','game.js','input.js','audio.js','rider.js','rider-pose.js','air-motion.js','tricks.js','collision.js','crash-motion.js','obstacles.js','scene.js','snow.js','snow-renderer.js','physics.js','viewport.js','terrain.js','progression.js','ghost.js','platform.js','styles.css'])await cp(new URL(file,import.meta.url),new URL('./dist/'+file,import.meta.url),{recursive:true});
const version=createHash('sha256').update(output).digest('hex').slice(0,12);
await writeFile(new URL('./dist/sw.js',import.meta.url),(await read('sw.js')).replace(/PREFIX \+ 'v\d+'/,`PREFIX + '${version}'`));
const standalone = output.replace(/<link rel="(?:manifest|icon|apple-touch-icon)"[^>]*>/g,'');
await writeFile(new URL('./Snowboard Xtreme.html', import.meta.url), standalone);
console.log('Built installable PWA in dist/ and standalone Snowboard Xtreme.html.');
