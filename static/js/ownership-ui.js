/* Shared real-service client and registration controls. Contains no reference answers. */
'use strict';
(() => {
  const h=React.createElement;
  let token;
  try {token=localStorage.getItem('campus-find-owner-v1');} catch (_) { /* Keep an in-memory token. */ }
  if(!/^[a-f0-9]{64}$/.test(token||'')) {
    token=Array.from(crypto.getRandomValues(new Uint8Array(32)),value=>value.toString(16).padStart(2,'0')).join('');
    try {localStorage.setItem('campus-find-owner-v1',token);} catch (_) { /* No persistent browser storage. */ }
  }
  async function api(path,options={}) {
    const headers=new Headers(options.headers);
    let response;
    try {response=await fetch(path,{...options,headers,cache:'no-store'});} catch (_) {throw new Error('서버에 연결하지 못했습니다. 연결을 확인한 뒤 다시 시도해 주세요.');}
    const data=await response.json();
    if(!response.ok) {
      const error=new Error(typeof data.detail==='string'?data.detail:'입력한 값이 올바른지 확인해 주세요.');
      error.status=response.status;error.retryAfter=Number(response.headers.get('Retry-After')||0);throw error;
    }
    return data;
  }
  let pendingCatalog;
  function profiles(){if(!pendingCatalog)pendingCatalog=api('/api/ownership/profiles').catch(error=>{pendingCatalog=null;throw error;});return pendingCatalog;}
  function Editor({value,onChange,disabled=false,required=false}) {
    const [catalog,setCatalog]=React.useState(null),[error,setError]=React.useState(''),[retry,setRetry]=React.useState(0);
    React.useEffect(()=>{let active=true;profiles().then(data=>{if(active){setCatalog(data);setError('');}}).catch(error=>{if(active)setError(error.message);});return()=>{active=false;};},[retry]);
    const profile=catalog?.profiles.find(entry=>entry.id===value.profile_id);
    return h('section',{className:'ownership-editor','aria-label':'확인용 비공개 특징 설정'},
      h('h3',null,'소유 확인용 특징'),h('p',{className:'field-hint'},'신청자의 선택 답변과 비교할 등록값입니다. 직접 확인한 특징만 선택해 주세요. 이 입력값은 공개 목록·상세 응답에 포함되지 않습니다.'),
      error?h('div',{role:'alert'},error,h('button',{type:'button',className:'text-button',onClick:()=>setRetry(value=>value+1)},'다시 불러오기')):
      !catalog?h('p',{role:'status'},'검증 문항을 불러오는 중…'):h(React.Fragment,null,
        h('label',{className:'field'},'검증용 물품 종류'+(required?' *':''),h('select',{value:value.profile_id,disabled,required,onChange:event=>onChange({profile_id:event.target.value,answers:{}})},h('option',{value:''},required?'물품 종류를 선택해 주세요':'설정하지 않음 (나중에 설정 가능)'),...catalog.profiles.map(entry=>h('option',{key:entry.id,value:entry.id},entry.label)))),
        profile&&h('div',{className:'ownership-editor-fields'},...profile.fields.map(field=>h('label',{key:field.id,className:'field'},field.label+' · '+(field.kind==='core'?'핵심':'부가'),h('select',{value:value.answers[field.id]||'',disabled,required:true,onChange:event=>onChange({...value,answers:{...value.answers,[field.id]:event.target.value}})},h('option',{value:''},'직접 확인 후 선택'),...field.options.map(option=>h('option',{key:option.value,value:option.value},option.label))),field.hint&&h('small',{className:'field-hint'},field.hint))))));
  }
  function Questions({fields,answers,onChange,disabled=false,attempted=false}) {
    return h(React.Fragment,null,...['core','additional'].map(kind=>h('section',{key:kind,className:'question-section','aria-label':kind==='core'?'핵심 특징':'부가 특징'},
      h('div',{className:'group-heading'},h('div',null,h('h3',null,kind==='core'?'핵심 특징':'부가 특징'),h('p',null,kind==='core'?'모두 일치해야 1차 검증을 통과합니다.':'핵심 특징이 맞으면 부가 특징의 차이는 2차 확인 대상으로 분류합니다.')),h('span',{className:'badge '+kind},kind==='core'?'일치 필수':'차이 허용')),
      ...fields.filter(field=>field.kind===kind).map(field=>h('fieldset',{key:field.id,className:'question'+(attempted&&!answers[field.id]?.trim()?' missing':''),disabled},h('legend',null,field.label,h('span',{className:'required'},'필수')),field.hint&&h('p',{className:'question-hint'},field.hint),
        field.input==='text'?h('input',{className:'feature-answer',type:'text',name:field.id,'aria-label':field.label,value:answers[field.id]||'',required:true,maxLength:field.max_length,autoComplete:'off',onChange:event=>onChange({...answers,[field.id]:event.target.value})}):
        h('div',{className:'options '+(field.id==='color'?'colors':'')},...field.options.map(option=>h('label',{key:option.value,className:'option '+(answers[field.id]===option.value?'selected':'')},h('input',{type:'radio',name:field.id,value:option.value,checked:answers[field.id]===option.value,required:true,onChange:()=>onChange({...answers,[field.id]:option.value})}),option.color&&h('span',{className:'swatch',style:{background:option.color},'aria-hidden':true}),h('span',null,option.label),h('span',{className:'selection-mark','aria-hidden':true},answers[field.id]===option.value?'✓':'')))),attempted&&!answers[field.id]?.trim()&&h('p',{className:'field-error'},field.input==='text'?'특징을 입력해 주세요.':'하나를 선택해 주세요.'))))));
  }
  window.OwnershipUI={token,api,profiles,Editor,Questions};
})();
