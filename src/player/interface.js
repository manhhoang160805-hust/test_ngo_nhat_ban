// Keep the controls in the DOM so camera captures contain only the image.
export function createInterface(canvas, audio) {
  const find = id => document.getElementById(id);
  const audioBtn = find('hud-audio'), tourBtn = find('tour'), fullBtn = find('full-btn');
  const diagnostic = find('diagnostics'), notice = find('notice');
  const showHUD = visible => find('hud-overlay').classList.toggle('hud-hidden', !visible);
  let timer, photoRequested = false, controller, wasEngaged = false;
  function notify(message) {
    clearTimeout(timer);
    notice.textContent = message;
    notice.classList.add('show');
    timer = setTimeout(() => notice.classList.remove('show'), 1750);
  }
  function buttonState(button, symbol, label, key) {
    button.querySelector('use').setAttribute('href', '#'+symbol);
    button.setAttribute('aria-label', label);
    button.title = label + ' ('+key+')';
  }
  function audioSwitch() {
    const enabled = audio.toggleMute();
    audioBtn.setAttribute('aria-pressed', enabled);
    buttonState(audioBtn, enabled?'sound':'mute', enabled?'Tắt âm thanh':'Bật âm thanh', 'M');
  }
  function onTour(active) {
    tourBtn.setAttribute('aria-pressed', active);
    buttonState(tourBtn, active?'pause':'play', active?'Tạm dừng':'Đi bộ tự động', 'Space');
    tourBtn.querySelector('span').textContent = active?'Dừng':'Tự đi';
  }
  async function fullscreen() {
    if (!document.fullscreenEnabled) return;
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else await document.documentElement.requestFullscreen();
    } catch { notify('Trình duyệt chưa cho phép toàn màn hình'); }
  }
  fullBtn.hidden = !document.fullscreenEnabled;
  document.addEventListener('fullscreenchange', () => {
    const full = !!document.fullscreenElement;
    buttonState(fullBtn, full?'small':'full', full?'Thoát toàn màn hình':'Toàn màn hình', 'F');
  });
  function onPhoto() { photoRequested = true; }
  function saveImage(blob) {
    if (!blob) { notify('Chưa chụp được ảnh'); return; }
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'Roji-' + new Date().toISOString().replace(/[:.]/g,'-') + '.png';
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 15000);
    notify('Đã chụp ảnh');
  }
  function button(id, action) {
    find(id).addEventListener('click', e => {
      if (e.detail > 0) e.currentTarget.blur();
      action();
    });
  }
  button('hud-audio',audioSwitch);
  button('full-btn',fullscreen);
  button('photo-btn',onPhoto);
  button('tour',()=>controller.toggleTour());
  for (const [key, offset] of [['prev',-1], ['next',1]]) {
    button(key,()=>controller.gotoPreset((controller.getState().presetIndex+offset+5)%5,true));
  }
  return {
    hooks:{
      onPresetChange(i) { find('view-number').textContent = String(i+1).padStart(2,'0'); },
      onToggleAudio:audioSwitch, onToggleHud:showHUD, onTour, onPhoto, onFullscreen:fullscreen,
      onDiagnostics() { diagnostic.hidden = !diagnostic.hidden; }
    },
    bind(instance) { controller = instance; },
    frame() {
      if (photoRequested) {
        photoRequested = false;
        canvas.toBlob(saveImage, 'image/png');
      }
    },
    sync() {
      const state = controller.getState();
      const engaged = state.pointerLocked || state.isWalking || state.tour;
      if (engaged !== wasEngaged) {
        document.body.classList.toggle('engaged',engaged);
        wasEngaged = engaged;
      }
      if (!diagnostic.hidden) find('hud-size').textContent = canvas.width+' × '+canvas.height;
    }
  };
}
