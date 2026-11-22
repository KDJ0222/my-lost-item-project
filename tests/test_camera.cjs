const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const {join} = require('node:path');
const {test} = require('node:test');
const vm = require('node:vm');
const source = readFileSync(join(__dirname, '../static/js/photo-capture.js'), 'utf8');

function track() {
  return {stops:0, listeners:{}, stop(){this.stops += 1;},
    addEventListener(name, callback){this.listeners[name] = callback;}, removeEventListener(name){delete this.listeners[name];}};
}
function stream() {const video = track(); return {video, getTracks:() => [video], getVideoTracks:() => [video]};}
function tools() {
  const window = {};
  vm.runInNewContext(source, {window, React:{}, Number, Math});
  return window.CameraTools;
}
const camera = tools();

test('camera requests video without audio, prefers the rear camera and releases its tracks', async () => {
  const video = stream(); let constraints;
  const session = camera.createSession({getUserMedia:async request => {constraints = request; return video;}});
  assert.equal(await session.open(),video);
  assert.equal(constraints.audio,false);
  assert.equal(constraints.video.facingMode.ideal,'environment');
  session.close(); session.close();
  assert.equal(video.video.stops,1);
});

test('closing during a permission request stops a stream that arrives later', async () => {
  let resolve;
  const incoming = stream();
  const session = camera.createSession({getUserMedia:() => new Promise(done => {resolve = done;})});
  const pending = session.open(); session.close(); resolve(incoming);
  assert.equal(await pending,null);
  assert.equal(incoming.video.stops,1);
});

test('a stale camera request cannot replace the newest stream', async () => {
  const pending = [];
  const session = camera.createSession({getUserMedia:() => new Promise(resolve => pending.push(resolve))});
  const first = session.open(), second = session.open(), old = stream(), latest = stream();
  pending[1](latest); assert.equal(await second,latest);
  pending[0](old); assert.equal(await first,null);
  assert.equal(old.video.stops,1); assert.equal(latest.video.stops,0);
  session.close(); assert.equal(latest.video.stops,1);
});

test('photo dimensions preserve aspect ratio without enlarging or exceeding 1920px', () => {
  assert.equal(camera.frameSize(4032,3024).width,1920);
  assert.equal(camera.frameSize(4032,3024).height,1440);
  assert.equal(camera.frameSize(3024,4032).height,1920);
  assert.equal(camera.frameSize(640,480).width,640);
  for (const width of [0,-1,NaN,Infinity]) assert.throws(() => camera.frameSize(width,720));
});

function mountCamera(options = {}) {
  const slots = [], effects = [], streams = [], captured = [], createdUrls = [], revoked = [], requested = [];
  let index = 0, dirty = false, tree, closed = 0;
  const events = {};
  const video = {videoWidth:960, videoHeight:720, srcObject:null, play:async () => {}};
  const dialog = {querySelector:() => ({focus(){}}), querySelectorAll:() => []};
  class PhotoFile {constructor(parts,name,settings){this.name = name; this.type = settings.type; this.size = parts[0].size;}}
  const document = {hidden:false, body:{style:{overflow:''}}, activeElement:{focus(){}},
    addEventListener(name,callback){events[name] = callback;}, removeEventListener(name){delete events[name];},
    createElement() {return {getContext:() => ({drawImage(){}}), toBlob(callback,type){callback({size:5000,type});}};}};
  const React = {Fragment:'fragment',
    createElement(type,attributes,...children) {
      if (attributes?.ref) attributes.ref.current = type === 'video' ? video : dialog;
      return {type, props:attributes || {}, children};
    },
    useRef(value){const position = index++; return slots[position] ||= {current:value};},
    useState(value) {
      const position = index++;
      if (!(position in slots)) slots[position] = typeof value === 'function' ? value() : value;
      return [slots[position], next => {
        const result = typeof next === 'function' ? next(slots[position]) : next;
        if (!Object.is(result,slots[position])) {slots[position] = result; dirty = true;}
      }];
    },
    useEffect(callback,dependencies) {
      const position = index++, previous = slots[position];
      if (!previous || dependencies.some((value,i) => !Object.is(value,previous.dependencies[i])))
        effects.push(() => {previous?.cleanup?.(); slots[position] = {dependencies,cleanup:callback()};});
    },
  };
  const window = {isSecureContext:options.secure !== false, addEventListener(){}, removeEventListener(){}};
  const navigator = {mediaDevices:{getUserMedia:async constraints => {
    requested.push(constraints);
    if (options.failure) throw options.failure;
    const value = stream(); streams.push(value); return value;
  }}};
  const context = vm.createContext({window,navigator,document,React,File:PhotoFile,URL:{
    createObjectURL(file){const value = 'blob:photo-' + createdUrls.length; createdUrls.push(value); return value;},
    revokeObjectURL(value){revoked.push(value);},
  }});
  vm.runInContext(source,context);
  function render() {
    let count = 0;
    do {
      dirty = false; index = 0;
      tree = window.CameraCapture({onClose:() => {closed += 1;}, onCaptured:file => captured.push(file), onNativeCapture(){}});
      while (effects.length) effects.shift()();
      if (++count > 20) throw new Error('Repeated renders');
    } while (dirty);
  }
  async function flush() {for (let i = 0; i < 8; i++) {await Promise.resolve(); if (dirty) render();}}
  function nodes(node = tree) {return !node || typeof node !== 'object' ? [] : [node,...node.children.flatMap(child => nodes(child))];}
  const text = node => typeof node === 'string' ? node : node?.children?.map(text).join('') || '';
  render();
  return {streams,captured,requested,createdUrls,revoked,document,events,video,flush,
    get closed(){return closed;},
    text:() => text(tree),
    async click(label) {
      const node = nodes().find(node => node.type === 'button' && (node.props['aria-label'] || text(node)) === label);
      assert.ok(node,label); assert.ok(!node.props.disabled,label);
      await node.props.onClick(); await flush();
    },
    unmount(){for (const slot of slots) slot?.cleanup?.();},
    tools:window.CameraTools, context,
  };
}

test('capture stops the live camera, offers review, retakes and returns a JPEG only on acceptance', async () => {
  const ui = mountCamera(); await ui.flush();
  assert.equal(ui.streams.length,1);
  assert.equal(ui.captured.length,0);
  await ui.click('사진 찍기');
  assert.equal(ui.streams[0].video.stops,1);
  assert.match(ui.text(),/사진을 확인/);
  assert.equal(ui.captured.length,0);
  await ui.click('다시 찍기');
  assert.equal(ui.revoked.length,1);
  assert.equal(ui.streams.length,2);
  await ui.click('사진 찍기'); await ui.click('이 사진 사용');
  assert.equal(ui.captured.length,1);
  assert.equal(ui.captured[0].type,'image/jpeg');
  assert.match(ui.captured[0].name,/\.jpg$/);
  assert.equal(ui.streams[1].video.stops,1);
  ui.unmount(); assert.equal(ui.revoked.length,2);
});

test('cancelling and leaving the page stop the camera without accepting a photo', async () => {
  const ui = mountCamera(); await ui.flush();
  ui.document.hidden = true; ui.events.visibilitychange(); await ui.flush();
  assert.equal(ui.streams[0].video.stops,1);
  assert.match(ui.text(),/화면을 벗어나/);
  ui.document.hidden = false;
  await ui.click('카메라 다시 켜기');
  assert.equal(ui.streams.length,2);
  await ui.click('카메라 닫기');
  assert.equal(ui.streams[1].video.stops,1);
  assert.equal(ui.captured.length,0); assert.equal(ui.closed,1);
  ui.unmount();
});

test('denied permission and insecure origins have a recoverable error without an active camera', async () => {
  const denied = mountCamera({failure:{name:'NotAllowedError'}}); await denied.flush();
  assert.match(denied.text(),/카메라 사용이 허용되지/);
  assert.equal(denied.streams.length,0);
  await denied.click('카메라 닫기'); denied.unmount();
  const insecure = mountCamera({secure:false}); await insecure.flush();
  assert.equal(insecure.requested.length,0);
  assert.match(insecure.text(),/HTTPS 또는 localhost/);
  insecure.unmount();
});

test('camera disconnection stops the stream and permits retry', async () => {
  const ui = mountCamera(); await ui.flush();
  ui.streams[0].video.listeners.ended(); await ui.flush();
  assert.match(ui.text(),/카메라 연결이 종료/);
  assert.equal(ui.streams[0].video.stops,1);
  await ui.click('카메라 다시 켜기');
  assert.equal(ui.streams.length,2);
  ui.unmount(); assert.equal(ui.streams[1].video.stops,1);
});

test('empty and oversized encodings are rejected before a file can reach upload', async () => {
  const ui = mountCamera(); await ui.flush();
  ui.document.createElement = () => ({getContext:() => ({drawImage(){}}),toBlob:callback => callback(null)});
  await assert.rejects(ui.tools.captureFile(ui.video),/사진을 저장하지/);
  let attempts = 0;
  ui.document.createElement = () => ({getContext:() => ({drawImage(){}}),toBlob:callback => {attempts += 1; callback({size:6*1024*1024,type:'image/jpeg'});}});
  await assert.rejects(ui.tools.captureFile(ui.video),/용량이 너무/);
  assert.equal(attempts,3);
  ui.unmount();
});
