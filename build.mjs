import { build } from 'esbuild';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { packModels } from './pack_models.mjs';

const source = path.dirname(fileURLToPath(import.meta.url));
const output = path.join(source, 'dist');
execFileSync(process.env.PYTHON || 'python', [path.join(source, 'prepare_materials.py')], {stdio:'inherit'});
const records = JSON.parse(await readFile(path.join(source,'materials.json'),'utf8'));
const models = await packModels(source, path.join(source,'.cache/materials'));
const entries = await Promise.all(Object.keys(records).map(async key => {
  const jpg = await readFile(path.join(source,'.cache/materials/packed',key+'.jpg'));
  return [key,'data:image/jpeg;base64,'+jpg.toString('base64')];
}));
const [bundle, page, license] = await Promise.all([
  build({
    entryPoints: [path.join(source, 'ride.js')],
    bundle: true, minify: true, format: 'iife', target: 'es2020', write: false,
    define:{__PASS_PHOTOS__:JSON.stringify(Object.fromEntries(entries)),__RIDE_MODELS__:JSON.stringify(models)}
  }),
  readFile(path.join(source, 'viewer.html'), 'utf8'),
  readFile(path.join(source, 'node_modules/three/LICENSE'), 'utf8')
]);
const code = bundle.outputFiles[0].text.replace(/<\/script/gi, '<\\/script');
await mkdir(output, { recursive: true });
await writeFile(path.join(output, 'index.html'), page.replace('/*__RIDE__*/', () => '/*\n' + license + '\n*/\n' + code));
console.log(path.join(output, 'index.html'));
