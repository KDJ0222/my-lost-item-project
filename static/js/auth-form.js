'use strict';
(() => {
  const form = document.getElementById('account-form'), error = document.getElementById('account-error');
  const signup = location.pathname === '/signup';
  const next = window.CampusAuth.safeNext(new URLSearchParams(location.search).get('next'));
  if (new URLSearchParams(location.search).get('expired') === '1') error.textContent = '로그인이 필요하거나 세션이 만료되었습니다. 다시 로그인해 주세요.';
  if (signup) form.elements.password.autocomplete = 'new-password';
  document.getElementById('account-title').textContent = signup ? '회원가입' : '로그인';
  document.querySelectorAll('[data-signup]').forEach(node => {node.hidden = !signup; node.querySelector('input').required = signup; node.querySelector('input').disabled = !signup;});
  const submit = form.querySelector('[type=submit]'); submit.textContent = signup ? '가입하고 시작하기' : '로그인';
  const switchLink = document.getElementById('account-switch');
  switchLink.textContent = signup ? '이미 계정이 있어요 · 로그인' : '처음 오셨나요? 회원가입';
  switchLink.href = (signup ? '/login' : '/signup') + '?next=' + encodeURIComponent(next);
  form.addEventListener('submit', async event => {
    event.preventDefault(); error.textContent = '';
    if (!form.reportValidity()) return;
    const data = Object.fromEntries(new FormData(form));
    if (signup && !/^[0-9]{8}$/.test(data.student_id)) {error.textContent = '학번은 숫자 8자리로 입력해 주세요.'; return;}
    if (!/^[a-zA-Z0-9_]{4,32}$/.test(data.username)) {error.textContent = '아이디는 영문·숫자·밑줄 4~32자로 입력해 주세요.'; return;}
    if (data.password.length < 10 || data.password.length > 128) {error.textContent = '비밀번호는 10~128자로 입력해 주세요.'; return;}
    if (signup && (!data.display_name.trim() || data.display_name.trim().length > 50)) {error.textContent = '표시 이름은 1~50자로 입력해 주세요.'; return;}
    if (signup && data.password !== data.password_confirm) {error.textContent = '비밀번호 확인이 일치하지 않습니다.'; return;}
    submit.disabled = true;
    try {
      const response = await fetch('/api/auth/' + (signup ? 'register' : 'login'), {method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify(data)});
      const result = await response.json();
      if (!response.ok) {if (response.status === 401 || response.status === 403) window.CampusAuth.resetCSRF(); throw new Error(result.detail || '요청을 처리하지 못했습니다.');}
      form.reset(); window.CampusAuth.changed(); location.replace(next);
    } catch (failure) {error.textContent = failure.message || '서버 연결을 확인해 주세요.';}
    finally {submit.disabled = false;}
  });
})();
