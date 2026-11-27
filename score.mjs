import { execFileSync, spawnSync } from 'node:child_process';
import { rename, rm } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const [track, startArg='0']=process.argv.slice(2), start=Number(startArg);
if(!track||!Number.isFinite(start)||start<0)throw Error('Usage: npm run score -- <local audio file> [start in seconds]');
const directory=path.join(path.dirname(fileURLToPath(import.meta.url)),'dist');
const video=path.join(directory,'ride-preview.mp4');
const ffmpeg=process.env.FFMPEG_PATH||'ffmpeg';
const ffprobe=process.env.FFPROBE_PATH||path.join(path.dirname(ffmpeg),process.platform==='win32'?'ffprobe.exe':'ffprobe');
function duration(file, stream) {
  const result=JSON.parse(execFileSync(ffprobe,['-v','error','-select_streams',stream,'-show_entries','stream=duration:format=duration','-of','json',file]));
  if(!result.streams?.length)throw Error('Missing '+stream+' stream in '+file);
  const seconds=Number(result.streams[0].duration||result.format.duration);
  if(!Number.isFinite(seconds)||seconds<=0)throw Error('Could not measure duration of '+file);
  return seconds;
}
const length=duration(video,'v:0');
if(duration(track,'a:0')-start<length-.03)throw Error('The selected music passage is shorter than the ride.');
const segment=['-ss',String(start),'-t',String(length),'-i',track];
// Measure the selected passage once, then apply one fixed gain to preserve transients.
const levels=spawnSync(ffmpeg,['-hide_banner','-nostats',...segment,'-vn','-af','loudnorm=print_format=json','-f','null','-'],{encoding:'utf8'});
if(levels.status!==0)throw Error(levels.stderr||String(levels.error));
const stats=JSON.parse(levels.stderr.match(/\{[^{}]*"input_i"[^{}]*\}/)?.[0]||'null');
if(!stats||!Number.isFinite(Number(stats.input_i)))throw Error('The selected music passage is silent.');
const gain=Math.min(-15-Number(stats.input_i),-1.5-Number(stats.input_tp));
const fade=Math.min(1.35,length/4);
const mix=`[1:a:0]asetpts=PTS-STARTPTS,volume=${gain.toFixed(2)}dB,aresample=48000,afade=t=in:d=0.16,afade=t=out:st=${length-fade}:d=${fade},asplit=2[movie][preview]`;
const tempVideo=path.join(directory,`ride-scored.${process.pid}.mp4`);
const tempMusic=path.join(directory,`ride-bgm.${process.pid}.mp3`);
try {
  execFileSync(ffmpeg,['-v','error','-y','-i',video,...segment,'-filter_complex',mix,
    '-map','0:v:0','-map','[movie]','-map_metadata','-1','-c:v','copy','-c:a','aac','-b:a','224k','-movflags','+faststart',tempVideo,
    '-map','[preview]','-map_metadata','-1','-c:a','libmp3lame','-q:a','1',tempMusic],{stdio:'inherit'});
  await rename(tempMusic,path.join(directory,'ride-bgm.mp3'));
  await rename(tempVideo,path.join(directory,'ride-scored.mp4'));
  console.log(`Scored ${length}s from ${start}s at ${gain.toFixed(2)} dB gain.`);
} finally {
  await Promise.all([tempVideo,tempMusic].map(file=>rm(file,{force:true})));
}
