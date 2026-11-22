/* Loaded ONLY by python -m scripts.preview_qa --fake-camera (temporary DB).
 * Never included by the production template. No physical camera is accessed.
 */
"use strict";
(function () {
  let active = 0, denyNext = false;
  function update() {
    const output = document.getElementById('qa-camera-status');
    if (output) output.textContent = `카메라 스트림: ${active} · 다음 요청: ${denyNext ? '거부' : '합성 영상'}`;
  }
  document.addEventListener('DOMContentLoaded', () => {
    const banner = document.createElement('aside');
    banner.style.cssText = 'background:#fff4ce;padding:10px 20px;font:12px system-ui;color:#183e2b;line-height:1.8';
    banner.innerHTML = '<strong>카메라 검증 · 합성 영상만 사용 (실제 카메라·마이크 사용 안 함)</strong> <output id="qa-camera-status"></output> <button type="button" id="qa-camera-deny">다음 카메라 요청 거부</button>';
    document.body.prepend(banner);
    document.getElementById('qa-camera-deny').onclick = () => {denyNext = true; update();};
    update();
  });
  Object.defineProperty(navigator, 'mediaDevices', {configurable:true, value:{
    async getUserMedia(constraints) {
      if (constraints.audio !== false) throw new Error('QA requires audio:false');
      if (denyNext) {
        denyNext = false; update();
        const error = new Error('Synthetic permission denial'); error.name = 'NotAllowedError'; throw error;
      }
      const canvas = document.createElement('canvas');
      canvas.width = 960; canvas.height = 720;
      const context = canvas.getContext('2d');
      const stream = canvas.captureStream(5);
      function draw() {
        context.fillStyle = '#edf1e6'; context.fillRect(0, 0, 960, 720);
        context.fillStyle = '#215d4b'; context.fillRect(245, 230, 470, 280);
        context.strokeStyle = '#c8cda7'; context.lineWidth = 5; context.strokeRect(265, 250, 430, 240);
        context.fillStyle = '#e9d49c'; context.fillRect(640, 330, 110, 80);
        context.fillStyle = '#163c30'; context.font = 'bold 30px sans-serif'; context.fillText('CAMPUS TEST PHOTO', 290, 130);
        context.font = '22px sans-serif'; context.fillText('SYNTHETIC VIDEO - NO REAL CAMERA', 230, 620);
      }
      const timer = setInterval(draw, 120); draw();
      active += 1; update();
      for (const track of stream.getTracks()) {
        const originalStop = track.stop.bind(track);
        let stopped = false;
        track.stop = () => {
          if (!stopped) {stopped = true; active -= 1; clearInterval(timer); update();}
          originalStop();
        };
      }
      return stream;
    },
  }});
})();
