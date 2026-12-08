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
  function commonFields(catalog, answers={}) {
    const fields=[...(catalog.profiles.find(entry=>entry.id==='universal')?.fields||[])];
    const brand=answers.brand?.trim();
    if(brand){
      const groups=catalog.brand_groups||[];
      const normalize=name=>name.normalize('NFKC').replace(/\s/g,'').toLowerCase();
      const group=groups.find(group=>group.some(name=>normalize(name)===normalize(brand)))||['삼성','애플','나이키','아디다스','락앤락'];
      const options=[...new Set([...group,brand])].sort().map(name=>({value:name,label:name}));
      options.push({value:'unknown',label:'확인 불가'});
      fields.splice(1,0,{id:'brand',label:'어느 브랜드의 제품인가요?',kind:'core',hint:'목록에 없으면 직접 입력하거나 확인 불가를 선택해 주세요.',allow_custom:true,options});
    }
    return fields;
  }
  function Editor({value,onChange,disabled=false,required=false}) {
    const [catalog,setCatalog]=React.useState(null),[error,setError]=React.useState(''),[retry,setRetry]=React.useState(0);
    const [brandEntry,setBrandEntry]=React.useState(false);
    React.useEffect(()=>{let active=true;profiles().then(data=>{if(active){setCatalog(data);setError('');}}).catch(error=>{if(active)setError(error.message);});return()=>{active=false;};},[retry]);
    function changeBrand(brand){const answers={...value.answers};if(brand.trim())answers.brand=brand;else delete answers.brand;onChange({profile_id:'universal',answers});}
    function changeAnswers(answers){if(answers.brand==='unknown'){answers={...answers};delete answers.brand;setBrandEntry(false);}else if(answers.brand===''){setBrandEntry(true);}onChange({profile_id:'universal',answers});}
    return h('section',{className:'ownership-editor','aria-label':'확인용 비공개 특징 설정'},
      h('h3',null,'소유 확인용 정답'),h('p',{className:'field-hint'},'모든 종류의 물품에 같은 문항을 사용합니다. AI가 채운 색상·외형 재질·스크래치·스티커·각인 유무를 확인하고, 빠졌거나 다른 답은 직접 선택해 주세요.'),
      error?h('div',{role:'alert'},error,h('button',{type:'button',className:'text-button',onClick:()=>setRetry(value=>value+1)},'다시 불러오기')):
      !catalog?h('p',{role:'status'},'검증 문항을 불러오는 중…'):h(React.Fragment,null,
        h('div',{className:'field'},h('span',null,'브랜드 (선택)'),h('div',{className:'options'},
          h('button',{type:'button',className:'option '+(brandEntry||value.answers.brand?'selected':''),'aria-pressed':Boolean(brandEntry||value.answers.brand),disabled,onClick:()=>setBrandEntry(true)},'직접 입력'),
          h('button',{type:'button',className:'option '+(!brandEntry&&!value.answers.brand?'selected':''),'aria-pressed':!brandEntry&&!value.answers.brand,disabled,onClick:()=>{setBrandEntry(false);changeBrand('');}},'확인 불가'))),
        (brandEntry||value.answers.brand)&&h('label',{className:'field'},'브랜드 직접 입력',h('input',{className:'feature-answer',type:'text',name:'known-brand',value:value.answers.brand||'',maxLength:80,disabled,placeholder:'AI가 파악하지 못한 브랜드도 직접 입력할 수 있어요',onChange:event=>changeBrand(event.target.value),onBlur:event=>changeBrand(event.target.value.trim())})),
        h('p',{className:'field-hint'},'브랜드를 알면 직접 입력하고, 알 수 없다면 확인 불가를 선택해 주세요. 확인 불가이면 소유 검증에서 브랜드 문항을 제외합니다. 정답은 신청자에게 공개되지 않습니다.'),
        h(Questions,{fields:commonFields(catalog,value.answers),answers:value.answers,onChange:changeAnswers,disabled})));
  }
  function Questions({fields,answers,onChange,disabled=false,attempted=false}) {
    const [customFields,setCustomFields]=React.useState({});
    function select(field,value,custom=false){setCustomFields(previous=>({...previous,[field.id]:custom}));onChange({...answers,[field.id]:value});}
    function question(field){
      const custom=field.allow_custom&&(customFields[field.id]||Boolean(answers[field.id]&&!field.options.some(option=>option.value===answers[field.id])));
      const missing=attempted&&!answers[field.id]?.trim();
      const option=(value,label,color,isCustom=false)=>{
        const checked=isCustom?custom:!custom&&answers[field.id]===value;
        return h('label',{key:value,className:'option '+(checked?'selected':'')},
          h('input',{type:'radio',name:field.id,value,checked:Boolean(checked),required:true,onChange:()=>select(field,isCustom?'':value,isCustom)}),
          color&&h('span',{className:'swatch',style:{background:color},'aria-hidden':true}),h('span',null,label),h('span',{className:'selection-mark','aria-hidden':true},checked?'✓':''));
      };
      return h('fieldset',{key:field.id,className:'question'+(missing?' missing':''),disabled},
        h('legend',null,field.label,h('span',{className:'required'},'필수')),field.hint&&h('p',{className:'question-hint'},field.hint),
        field.input==='text'?h('input',{className:'feature-answer',type:'text',name:field.id,'aria-label':field.label,value:answers[field.id]||'',required:true,maxLength:field.max_length,autoComplete:'off',onChange:event=>onChange({...answers,[field.id]:event.target.value})}):
        h('div',{className:'options '+(field.id==='color'?'colors':'')},...field.options.map(entry=>option(entry.value,entry.label,entry.color)),field.allow_custom&&option('__custom__','직접 입력',null,true)),
        custom&&h('label',{className:'custom-answer'},'브랜드 직접 입력',h('input',{className:'feature-answer',type:'text',name:field.id+'-custom',value:answers[field.id]||'',required:true,maxLength:80,autoComplete:'off',onChange:event=>onChange({...answers,[field.id]:event.target.value})})),
        missing&&h('p',{className:'field-error'},custom?'브랜드를 입력해 주세요.':field.input==='text'?'특징을 입력해 주세요.':'하나를 선택해 주세요.'));
    }
    return h(React.Fragment,null,...['core','additional'].map(kind=>h('section',{key:kind,className:'question-section','aria-label':kind==='core'?'핵심 특징':'부가 특징'},
      h('div',{className:'group-heading'},h('div',null,h('h3',null,kind==='core'?'핵심 특징':'부가 특징'),h('p',null,kind==='core'?'등록자가 확인한 핵심 특징은 모두 일치해야 1차 검증을 통과합니다.':'핵심 특징이 맞으면 부가 특징의 차이는 2차 확인 대상으로 분류합니다.')),h('span',{className:'badge '+kind},kind==='core'?'일치 필수':'차이 허용')),
      ...fields.filter(field=>field.kind===kind).map(question))));
  }
  window.OwnershipUI={token,api,profiles,Editor,Questions,commonFields};
})();
