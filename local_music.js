export function enableLocalMusic() {
  const input=document.getElementById('track'), sound=document.getElementById('sound');
  const replace=document.getElementById('replace-track');
  const audio=new Audio();
  audio.loop=true;
  let url='', enabled=false, riding=true;
  function label(message) {sound.title=message; sound.setAttribute('aria-label',message);}
  function refresh() {
    label(!url?'选择本机音乐':enabled?'静音':'播放本机音乐');
    sound.toggleAttribute('data-empty',!url);
    if(url)sound.setAttribute('aria-pressed',String(enabled));else sound.removeAttribute('aria-pressed');
    replace.hidden=!url;
  }
  function sync() {
    if(!url||!enabled||!riding||document.hidden){audio.pause();return;}
    const requested=url;
    audio.play().catch(error=>{
      if(url!==requested||error.name==='AbortError')return;
      enabled=false;refresh();
    });
  }
  function release() {
    audio.pause();audio.removeAttribute('src');audio.load();
    if(url)URL.revokeObjectURL(url);
    url='';enabled=false;
  }
  input.addEventListener('change',()=>{
    const file=input.files[0];if(!file)return;
    release();url=URL.createObjectURL(file);audio.src=url;enabled=true;
    input.value='';refresh();sync();
  });
  sound.addEventListener('click',()=>{
    if(!url){input.click();return;}
    enabled=!enabled;refresh();sync();
  });
  replace.addEventListener('click',()=>input.click());
  audio.addEventListener('error',()=>{
    if(!url||!audio.error)return;
    release();refresh();label('无法播放该文件，重新选择音乐');
  });
  document.addEventListener('visibilitychange',sync);
  window.addEventListener('pagehide',event=>{if(!event.persisted)release();});
  document.getElementById('music-controls').hidden=false;
  return playing=>{riding=playing;sync();};
}
