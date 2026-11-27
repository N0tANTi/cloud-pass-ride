import './build.mjs';
import { chromium } from 'playwright-core';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { rename, rm } from 'node:fs/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import path from 'node:path';

const directory=path.join(path.dirname(fileURLToPath(import.meta.url)),'dist');
const film=path.join(directory,'ride-preview.mp4');
const partial=path.join(directory,`ride-preview.${process.pid}.mp4`);
const fps=30, durationSeconds=26;
const browser=await chromium.launch({
  ...(process.env.CHROME_PATH?{executablePath:process.env.CHROME_PATH}:{channel:'chrome'}),
  args:['--enable-gpu','--ignore-gpu-blocklist',...(process.platform==='win32'?['--use-angle=d3d11']:[])]
});
let encoder, finished;
try {
  const page=await browser.newPage({viewport:{width:1280,height:720},deviceScaleFactor:1,reducedMotion:'no-preference'});
  const errors=[];
  page.on('pageerror',err=>errors.push(err.message));
  page.on('console',msg=>{if(msg.type()==='error')errors.push(msg.text());});
  // Run the shipped page offline. Its camera, particles and weather all use this same clock.
  await page.addInitScript(()=>{
    let id=0, time;
    const queued=new Map();
    window.requestAnimationFrame=cb=>{queued.set(++id,cb);return id;};
    window.cancelAnimationFrame=n=>queued.delete(n);
    window.filmReady=()=>queued.size>0;
    window.stepFilm=()=>{
      time??=performance.now();
      for(let i=0;i<2;i++){
        time+=1000/60;
        const callbacks=[...queued.values()];queued.clear();
        for(const cb of callbacks)cb(time);
      }
    };
  });
  await page.context().setOffline(true);
  await page.goto(pathToFileURL(path.join(directory,'index.html')).href);
  await page.addStyleTag({content:'#music-controls{display:none!important}'});
  await page.waitForFunction(()=>window.filmReady(),null,{polling:30,timeout:30000});
  encoder=spawn(process.env.FFMPEG_PATH||'ffmpeg',['-hide_banner','-loglevel','error','-y',
    '-f','image2pipe','-framerate',String(fps),'-vcodec','mjpeg','-i','pipe:0','-an',
    '-c:v','libx264','-crf','17','-preset','fast','-pix_fmt','yuv420p',
    '-movflags','+faststart',partial],{stdio:['pipe','ignore','inherit']});
  finished=once(encoder,'close');finished.catch(()=>{});
  encoder.stdin.on('error',()=>{});
  await once(encoder,'spawn');
  for(let frame=0;frame<fps*durationSeconds;frame++){
    await page.evaluate(()=>window.stepFilm());
    const jpeg=await page.screenshot({type:'jpeg',quality:94});
    if(errors.length)throw new Error(errors.join('\n'));
    await new Promise((resolve,reject)=>encoder.stdin.write(jpeg,err=>err?reject(err):resolve()));
  }
  encoder.stdin.end();
  const [code]=await finished;
  if(code!==0)throw new Error('FFmpeg exited with code '+code);
  await rename(partial,film);console.log(film);
} finally {
  if(encoder && encoder.exitCode===null)encoder.kill();
  if(finished)await finished.catch(()=>{});
  await browser.close();
  await rm(partial,{force:true});
}
