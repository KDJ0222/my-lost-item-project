const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const {test} = require('node:test');
const vm = require('node:vm');

async function setup() {
  let currentUser = {id:1, display_name:'학생'}, status = 200;
  const calls = [], redirects = [], cleared = [], listeners = {};
  const location = {origin:'https://campus.test', pathname:'/', search:'', hash:'',
    assign:value=>redirects.push(value), replace:value=>redirects.push(value), reload:()=>redirects.push('reload')};
  const window = {addEventListener:(event, fn)=>{listeners[event]=fn;},
    fetch:async (path, options) => {
      calls.push({path, options});
      if (path === '/api/auth/me') return {ok:true, json:async()=>({user:currentUser})};
      if (path === '/api/auth/csrf') return {ok:true, json:async()=>({csrf_token:'csrf-only'})};
      return {ok:status===200, status, json:async()=>({})};
    }};
  const context = vm.createContext({window,location,URL,Headers,Request,fetch:(...args)=>window.fetch(...args),
    document:{getElementById:id=>({replaceChildren:()=>cleared.push(id)})},
    localStorage:{setItem(){}}});
  vm.runInContext(readFileSync('static/js/auth.js','utf8'),context);
  await window.CampusAuth.ready;
  return {window,location,calls,redirects,cleared,listeners,setUser:user=>{currentUser=user;},setStatus:value=>{status=value;}};
}

test('login return addresses stay within this site', async()=>{
  const {window} = await setup(), safe=window.CampusAuth.safeNext;
  for (const address of ['https://evil.test','//evil.test','/\\evil.test','javascript:alert(1)',' /report','/login','/signup?next=//evil.test','/a/../login','/\nevil.test']) assert.equal(safe(address),'/');
  assert.equal(safe('/ownership-check?item_id=3&mode=settings'),'/ownership-check?item_id=3&mode=settings');
  assert.equal(safe('/?view=report&kind=lost'),'/?view=report&kind=lost');
});

test('unsafe same-origin requests share one CSRF bootstrap and include credentials', async()=>{
  const {window,calls} = await setup();
  await Promise.all([window.fetch('/api/items',{method:'POST'}),window.fetch('/api/images',{method:'POST'})]);
  assert.equal(calls.filter(call=>call.path==='/api/auth/csrf').length,1);
  for (const call of calls.filter(call=>['/api/items','/api/images'].includes(call.path))) {
    assert.equal(call.options.headers.get('X-CSRF-Token'),'csrf-only');
    assert.equal(call.options.credentials,'same-origin');
    assert.equal(call.options.headers.has('X-Owner-Token'),false);
  }
  await window.fetch('https://outside.test/file',{method:'POST'});
  assert.equal(calls.at(-1).options.headers,undefined);
});

test('expired requests clear private screens before redirecting to login', async()=>{
  const state=await setup(); state.location.search='?view=mine'; state.setStatus(401);
  await state.window.fetch('/api/items?mine=true');
  assert.deepEqual(state.cleared,['root','ownership-live']);
  assert.equal(state.window.CampusAuth.user,null);
  assert.match(state.redirects[0],/^\/login\?next=%2F%3Fview%3Dmine&expired=1$/);
});

test('a changed account and other-tab sign-out clear previous private content', async()=>{
  const state=await setup(); state.setUser({id:2}); await state.window.CampusAuth.refresh();
  assert.deepEqual(state.cleared,['root','ownership-live']); assert.equal(state.redirects[0],'reload');
  state.listeners.storage({key:'campus-account-change'});
  assert.equal(state.cleared.length,4);
  state.listeners.pageshow({persisted:true}); assert.equal(state.redirects.at(-1),'reload');
});

test('logout revokes session through a CSRF-protected request and leaves the private page', async()=>{
  const state=await setup(); await state.window.CampusAuth.logout();
  assert.equal(state.window.CampusAuth.user,null);
  assert.equal(state.redirects.at(-1),'/');
  const call=state.calls.find(call=>call.path==='/api/auth/logout');
  assert.equal(call.options.method,'POST'); assert.equal(call.options.headers.get('X-CSRF-Token'),'csrf-only');
});
