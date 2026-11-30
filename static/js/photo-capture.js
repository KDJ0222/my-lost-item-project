"use strict";
(function () {
  const {createElement:h, useState, useRef, useEffect} = React;
  const MAX_BYTES = 5 * 1024 * 1024;

  function stopStream(stream) {
    for (const track of stream?.getTracks() || []) track.stop();
  }

  function createSession(mediaDevices) {
    let generation = 0, stream = null;
    return {
      async open() {
        const id = ++generation;
        stopStream(stream); stream = null;
        const next = await mediaDevices.getUserMedia({audio:false, video:{
          facingMode:{ideal:'environment'}, width:{ideal:1920}, height:{ideal:1080},
        }});
        if (id !== generation) {stopStream(next); return null;}
        stream = next;
        return stream;
      },
      close() {generation += 1; stopStream(stream); stream = null;},
    };
  }

  function frameSize(width, height) {
    if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0)
      throw new Error('카메라 영상이 아직 준비되지 않았습니다. 잠시 후 다시 촬영해 주세요.');
    const scale = Math.min(1, 1920 / Math.max(width, height));
    return {width:Math.max(1, Math.round(width * scale)), height:Math.max(1, Math.round(height * scale))};
  }

  async function captureFile(video) {
    const size = frameSize(video.videoWidth, video.videoHeight);
    const canvas = document.createElement('canvas');
    canvas.width = size.width; canvas.height = size.height;
    const context = canvas.getContext('2d');
    if (!context || typeof canvas.toBlob !== 'function') throw new Error('이 브라우저에서 사진을 만들 수 없습니다. 사진 업로드를 이용해 주세요.');
    context.drawImage(video, 0, 0, size.width, size.height);
    for (const quality of [0.9, 0.75, 0.6]) {
      const blob = await new Promise((resolve, reject) => {
        canvas.toBlob(result => result ? resolve(result) : reject(new Error('사진을 저장하지 못했습니다. 다시 촬영해 주세요.')), 'image/jpeg', quality);
      });
      if (blob.size > 0 && blob.size <= MAX_BYTES && blob.type === 'image/jpeg')
        return new File([blob], 'campus-photo-' + Date.now() + '.jpg', {type:'image/jpeg'});
    }
    throw new Error('사진 용량이 너무 큽니다. 다시 촬영하거나 5MB 이하 사진을 업로드해 주세요.');
  }

  function cameraError(error) {
    const messages = {
      NotAllowedError:'카메라 사용이 허용되지 않았습니다. 브라우저의 카메라 권한을 확인하거나 사진 업로드를 이용해 주세요.',
      SecurityError:'카메라를 사용할 수 없는 접속 환경입니다. HTTPS 또는 localhost에서 열거나 사진 업로드를 이용해 주세요.',
      NotFoundError:'사용할 수 있는 카메라가 없습니다. 사진 업로드를 이용해 주세요.',
      NotReadableError:'카메라를 켤 수 없습니다. 다른 앱이 사용 중인지 확인한 뒤 다시 시도해 주세요.',
      OverconstrainedError:'이 카메라에서 촬영을 시작할 수 없습니다. 휴대폰 카메라 또는 사진 업로드를 이용해 주세요.',
      AbortError:'카메라 연결이 중단됐습니다. 다시 켜거나 사진 업로드를 이용해 주세요.',
    };
    return messages[error?.name] || error?.message || '카메라를 켜지 못했습니다. 사진 업로드를 이용해 주세요.';
  }

  function CameraCapture({onClose, onCaptured, onNativeCapture}) {
    const [phase, setPhase] = useState('requesting'), [error, setError] = useState('');
    const [photo, setPhoto] = useState(null);
    const video = useRef(null), dialog = useRef(null), alive = useRef(true), attempt = useRef(0);
    const phaseRef = useRef(phase), previewUrl = useRef(null), endedCleanup = useRef(null);
    phaseRef.current = phase;
    const session = useRef(null);
    if (!session.current) session.current = createSession(navigator.mediaDevices);

    function stop() {
      attempt.current += 1;
      endedCleanup.current?.(); endedCleanup.current = null;
      session.current.close();
      if (video.current) video.current.srcObject = null;
    }

    function discardPreview() {
      if (previewUrl.current) {URL.revokeObjectURL(previewUrl.current); previewUrl.current = null;}
      setPhoto(null);
    }

    async function start() {
      stop(); discardPreview(); setError(''); setPhase('requesting');
      const id = attempt.current;
      if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia) {
        setError(!window.isSecureContext ? '카메라 촬영은 HTTPS 또는 localhost에서 사용할 수 있습니다. 사진 업로드를 이용해 주세요.' :
          '이 브라우저는 실시간 카메라 촬영을 지원하지 않습니다. 휴대폰 카메라 또는 사진 업로드를 이용해 주세요.');
        setPhase('error'); return;
      }
      try {
        const stream = await session.current.open();
        if (!stream || !alive.current || id !== attempt.current) return;
        const tracks = stream.getVideoTracks();
        const interrupted = () => {
          if (!alive.current || id !== attempt.current) return;
          stop(); setPhase('error'); setError('카메라 연결이 종료됐습니다. 카메라를 다시 켜 주세요.');
        };
        for (const track of tracks) track.addEventListener('ended', interrupted);
        endedCleanup.current = () => {for (const track of tracks) track.removeEventListener('ended', interrupted);};
        video.current.srcObject = stream;
        await video.current.play();
        if (alive.current && id === attempt.current) setPhase('live');
      } catch (failure) {
        if (!alive.current || id !== attempt.current) return;
        stop(); setError(cameraError(failure)); setPhase('error');
      }
    }

    async function shoot() {
      if (phase !== 'live') return;
      setPhase('capturing'); setError('');
      const id = attempt.current;
      try {
        // Drawing happens synchronously before JPEG encoding yields. Release the
        // camera immediately after drawing, without stopping the encoding task.
        const pendingPhoto = captureFile(video.current);
        endedCleanup.current?.(); endedCleanup.current = null;
        session.current.close();
        if (video.current) video.current.srcObject = null;
        const file = await pendingPhoto;
        if (!alive.current || id !== attempt.current) return;
        previewUrl.current = URL.createObjectURL(file);
        setPhoto({file, url:previewUrl.current}); setPhase('review');
      } catch (failure) {
        if (!alive.current || id !== attempt.current) return;
        stop(); setError(cameraError(failure)); setPhase('error');
      }
    }

    function close() {stop(); onClose();}

    useEffect(() => {
      const previous = document.activeElement;
      const overflow = document.body.style.overflow;
      document.body.style.overflow = 'hidden';
      dialog.current.querySelector('button')?.focus();
      function keydown(event) {
        if (event.key === 'Escape') {event.preventDefault(); event.stopPropagation(); close(); return;}
        if (event.key !== 'Tab') return;
        const buttons = [...dialog.current.querySelectorAll('button:not(:disabled)')].filter(node => node.getClientRects().length);
        const first = buttons[0], last = buttons[buttons.length - 1];
        if (!dialog.current.contains(document.activeElement)) {event.preventDefault(); (event.shiftKey ? last : first)?.focus();}
        else if (event.shiftKey && document.activeElement === first) {event.preventDefault(); last?.focus();}
        else if (!event.shiftKey && document.activeElement === last) {event.preventDefault(); first?.focus();}
      }
      function hidden() {
        if (!document.hidden || phaseRef.current === 'review') return;
        stop(); setPhase('paused'); setError('화면을 벗어나 카메라를 껐습니다. 촬영하려면 다시 켜 주세요.');
      }
      function pagehide() {stop();}
      document.addEventListener('keydown', keydown);
      document.addEventListener('visibilitychange', hidden);
      window.addEventListener('pagehide', pagehide);
      start();
      return () => {
        alive.current = false; stop();
        if (previewUrl.current) URL.revokeObjectURL(previewUrl.current);
        document.removeEventListener('keydown', keydown);
        document.removeEventListener('visibilitychange', hidden);
        window.removeEventListener('pagehide', pagehide);
        document.body.style.overflow = overflow;
        previous?.focus();
      };
    }, []);

    useEffect(() => {
      if (phase === 'review') dialog.current?.querySelector('[data-camera-confirm]')?.focus();
      else if (phase === 'error' || phase === 'paused') dialog.current?.querySelector('[data-camera-retry]')?.focus();
    }, [phase]);

    return h('div', {className:'modal-backdrop camera-backdrop', onClick:event => {if (event.target === event.currentTarget) close();}},
      h('section', {ref:dialog, className:'camera-dialog', role:'dialog', 'aria-modal':true, 'aria-labelledby':'camera-title'},
        h('div', {className:'camera-heading'}, h('div', null, h('span', {className:'eyebrow'}, 'CAPTURE THE FIND'),
          h('h2', {id:'camera-title'}, phase === 'review' ? '사진을 확인해 주세요' : '발견한 물품을 촬영해 주세요')),
          h('button', {type:'button', className:'text-button', onClick:close, 'aria-label':'카메라 닫기'}, '✕ 닫기')),
        h('div', {className:'camera-stage'},
          h('video', {ref:video, autoPlay:true, muted:true, playsInline:true, 'aria-label':'카메라 미리보기', hidden:phase === 'review'}),
          photo && h('img', {src:photo.url, alt:'방금 촬영한 물품 사진'}),
          !['live','review'].includes(phase) && h('div', {className:'camera-stage-message', role:'status'},
            phase === 'requesting' ? '카메라 연결 중… 권한 요청이 뜨면 허용해 주세요.' : phase === 'capturing' ? '촬영한 사진을 준비하고 있어요…' : '카메라가 꺼져 있습니다.')),
        error && h('p', {className:'camera-error', role:'alert'}, error),
        h('p', {className:'camera-note'}, phase === 'review' ? '촬영이 끝나 카메라를 껐어요. 이 사진 사용을 누르면 신고 화면에 추가됩니다.' :
          '물품이 화면에 잘 보이도록 맞춰 주세요. 마이크는 사용하지 않습니다.'),
        h('div', {className:'camera-controls'},
          phase === 'review' ? h(React.Fragment, null,
            h('button', {type:'button', className:'button secondary', onClick:start}, '다시 찍기'),
            h('button', {type:'button', className:'button', 'data-camera-confirm':true, onClick:() => onCaptured(photo.file)}, '이 사진 사용')) :
          ['error','paused'].includes(phase) ? h('button', {type:'button', className:'button', 'data-camera-retry':true, onClick:start}, '카메라 다시 켜기') :
          h('button', {type:'button', className:'camera-shutter', disabled:phase !== 'live', onClick:shoot, 'aria-label':'사진 찍기'}, h('span', null)),
          h('button', {type:'button', className:'text-button', onClick:close}, '취소')),
        h('div', {className:'camera-footer'}, h('span', null, '사진은 AI 분석 또는 신고 저장을 누를 때 서버로 전송됩니다.'),
          onNativeCapture && h('button', {type:'button', className:'text-button', onClick:() => {stop(); onNativeCapture();}}, '휴대폰 카메라 앱으로 열기'))));
  }

  window.CameraTools = {createSession, frameSize, captureFile, cameraError, stopStream};
  window.CameraCapture = CameraCapture;
})();
