/* Shared same-origin session client. Session cookies are never read by JavaScript. */
'use strict';
(() => {
  let user = null, csrf = null, pendingCSRF = null, initialized = false, checking = null;
  const nativeFetch = window.fetch.bind(window);
  function safeNext(value) {
    try {
      if (!value || !value.startsWith('/') || value.startsWith('//') || /[\\\x00-\x20]/.test(value)) return '/';
      const url = new URL(value, location.origin);
      if (url.origin !== location.origin || ['/login','/signup'].includes(url.pathname)) return '/';
      return url.pathname + url.search + url.hash;
    } catch (_) { return '/'; }
  }
  function login(next = location.pathname + location.search + location.hash, expired = false) {
    location.assign('/login?next=' + encodeURIComponent(safeNext(next)) + (expired ? '&expired=1' : ''));
  }
  async function refresh() {
    const result = await nativeFetch('/api/auth/me', {credentials:'same-origin', cache:'no-store'});
    if (!result.ok) throw new Error('로그인 정보를 확인하지 못했습니다. 다시 시도해 주세요.');
    const data = await result.json(), previous = user?.id;
    user = data.user;
    if (initialized && previous !== user?.id) {document.getElementById('root')?.replaceChildren(); document.getElementById('ownership-live')?.replaceChildren(); location.reload();}
    initialized = true;
    return user;
  }
  async function csrfToken() {
    if (!csrf) {
      if (!pendingCSRF) pendingCSRF = (async () => {
        const response = await nativeFetch('/api/auth/csrf', {credentials:'same-origin', cache:'no-store'});
        if (!response.ok) throw new Error('보안 정보를 확인하지 못했습니다. 새로고침해 주세요.');
        csrf = (await response.json()).csrf_token;
      })().finally(() => {pendingCSRF = null;});
      await pendingCSRF;
    }
    return csrf;
  }
  window.fetch = async (path, options = {}) => {
    const url = new URL(path instanceof Request ? path.url : path, location.origin);
    if (url.origin !== location.origin || !url.pathname.startsWith('/api/')) return nativeFetch(path, options);
    const headers = new Headers(options.headers);
    if (!['GET','HEAD','OPTIONS'].includes((options.method || 'GET').toUpperCase())) headers.set('X-CSRF-Token', await csrfToken());
    const response = await nativeFetch(path, {...options, headers, credentials:'same-origin', cache:'no-store'});
    if (response.status === 401 && !url.pathname.startsWith('/api/auth/')) {
      user = null; csrf = null;
      document.getElementById('root')?.replaceChildren(); document.getElementById('ownership-live')?.replaceChildren();
      login(undefined, true);
    }
    return response;
  };
  function changed() {try {localStorage.setItem('campus-account-change', String(Date.now()));} catch (_) { /* Focus check also detects changes. */ }}
  async function logout() {
    const response = await fetch('/api/auth/logout', {method:'POST'});
    if (!response.ok) throw new Error('로그아웃하지 못했습니다. 다시 시도해 주세요.');
    user = null; csrf = null; changed(); location.replace('/');
  }
  window.addEventListener('storage', event => {if (event.key === 'campus-account-change') {document.getElementById('root')?.replaceChildren(); document.getElementById('ownership-live')?.replaceChildren(); location.reload();}});
  window.addEventListener('pageshow', event => {if (event.persisted) location.reload();});
  window.addEventListener('focus', () => {if (!checking) checking = refresh().catch(() => {}).finally(() => {checking = null;});});
  window.CampusAuth = {get user() {return user;}, safeNext, login, logout, changed, refresh,
    resetCSRF() {csrf = null;}, ready:refresh()};
  window.CampusAuth.ready.catch(() => {});
})();
