/* Live ownership checks: private answers and decisions stay on the server. */
'use strict';
(() => {
  const h=React.createElement;
  const {api,Editor,Questions}=window.OwnershipUI;
  const params=new URLSearchParams(location.search);
  const itemId=Number(params.get('item_id'));
  const settingsMode=params.get('mode')==='settings';
  const base='/api/items/'+itemId+'/ownership';
  const button=(label,onClick,variant='',props={})=>h('button',{type:'button',className:'btn '+variant,onClick,...props},label);
  function VerifiedDetails({attemptId}) {
    const [photo,setPhoto]=React.useState(null),[error,setError]=React.useState('');
    React.useEffect(()=>{let active=true;setPhoto(null);setError('');
      api('/api/items/'+itemId).then(value=>{if(active)setPhoto(value);}).catch(error=>{if(active)setError(error.message);});
      return()=>{active=false;};
    },[attemptId]);
    return h('section',{className:'verified-photo','aria-label':'1차 검증 후 공개된 사진·상세 위치·설명'},h('h3',null,'등록된 물품 사진·상세 위치·설명'),
      error?h('p',{role:'alert'},error):!photo?h('p',{role:'status'},'사진·위치·설명을 확인하는 중입니다…'):
      h(React.Fragment,null,h('p',null,'건물: '+photo.building),
        h('p',null,photo.location_locked?'상세 위치는 1차 검증 후 공개':'상세 위치: '+photo.location),
        h('p',null,photo.description_locked?'설명은 1차 검증 후 공개':'설명: '+(photo.description||'미입력')),
        photo.latitude != null && photo.longitude != null && h('p',{className:'subtext'},'지도 좌표: '+photo.latitude.toFixed(6)+', '+photo.longitude.toFixed(6)),
        photo.image_path?h('img',{src:photo.image_path,alt:photo.title+' 등록 사진'}):
        h('p',null,photo.image_locked?'검증 정보가 변경되어 사진을 볼 수 없습니다. 최신 질문으로 다시 확인해 주세요.':'등록된 사진이 없습니다.')));
  }
  function App(){
    const [challenge,setChallenge]=React.useState(null),[item,setItem]=React.useState(null);
    const [settings,setSettings]=React.useState({profile_id:'',answers:{}}),[revision,setRevision]=React.useState(0);
    const [answers,setAnswers]=React.useState({}),[result,setResult]=React.useState(null);
    const [loading,setLoading]=React.useState(true),[busy,setBusy]=React.useState(false),[attempted,setAttempted]=React.useState(false);
    const [error,setError]=React.useState(''),[saved,setSaved]=React.useState(false),[refresh,setRefresh]=React.useState(0);
    const resultHeading=React.useRef(null);
    React.useEffect(()=>{let active=true;setLoading(true);setError('');setResult(null);setChallenge(null);setItem(null);setAnswers({});setAttempted(false);
      if(!Number.isSafeInteger(itemId)||itemId<1){setError('홈의 물품 상세 화면에서 소유 확인을 선택해 주세요.');setLoading(false);return;}
      (settingsMode?Promise.all([api('/api/items/'+itemId),api(base+'/settings')]):Promise.all([api(base+'/challenge?choice=true'),api(base+'/latest')]))
        .then(([first,second])=>{if(!active)return;if(settingsMode){setItem(first);setSettings(second.profile_id==='universal'?{profile_id:second.profile_id,answers:second.answers}:second.suggested_verification||{profile_id:'universal',answers:{}});setRevision(second.revision);}else{setChallenge(first);if(!first.requires_setup&&second?.revision===first.revision)setResult(second);}})
        .catch(error=>{if(active)setError(error.message);}).finally(()=>{if(active)setLoading(false);});
      return()=>{active=false;};
    },[refresh]);
    React.useEffect(()=>{if(result)resultHeading.current?.focus();},[result]);
    function failure(error){setError(error.message+(error.retryAfter?' 약 '+Math.ceil(error.retryAfter/60)+'분 후 다시 시도해 주세요.':''));}
    async function save(event){event.preventDefault();if(busy)return;setBusy(true);setError('');setSaved(false);
      try{const data=await api(base+'/settings',{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify({...settings,expected_revision:revision})});setRevision(data.revision);setSaved(true);}
      catch(error){failure(error);}finally{setBusy(false);}}
    async function suggest(){if(busy)return;setBusy(true);setError('');setSaved(false);
      try{setSettings(await api(base+'/suggestion',{method:'POST'}));}
      catch(error){failure(error);}finally{setBusy(false);}}
    async function check(event){event.preventDefault();if(busy)return;setAttempted(true);
      if(challenge.fields.some(field=>!answers[field.id]?.trim())){setError('모든 문항에 답해 주세요.');return;}
      setBusy(true);setError('');
      try{setResult(await api(base+'/check',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({revision:challenge.revision,answers,choice:true})}));}
      catch(error){failure(error);}finally{setBusy(false);}}
    const errorView=error&&h('div',{className:'error-box',role:'alert'},error);
    const answered=challenge?.fields.filter(field=>answers[field.id]?.trim()).length||0;
    function resultView(){const passed=result.kind==='secondary';return h('section',{className:'work-card result-card'},h('span',{className:'badge '+(passed?'':'failed')},passed?'1차 검증 통과':'등록 정보와 불일치'),
      h('div',{className:'result-hero '+(passed?'pass':'fail')},h('div',{className:'result-icon','aria-hidden':true},passed?'✓':'×'),h('h2',{ref:resultHeading,tabIndex:-1},passed?'1차 검증을 통과했어요':'등록된 물건의 특징과 달라요'),h('p',null,passed?(challenge.profile_id==='registered_features'?'입력한 답변이 등록된 물품 특징의 비교 기준을 충족합니다.':result.match==='exact'?'선택한 특징이 등록된 확인용 특징과 모두 일치합니다.':'핵심 특징이 모두 일치하며 부가 특징에만 차이가 있습니다.'):'핵심 특징이 일치하지 않습니다. 정답과 틀린 항목은 공개하지 않습니다.')),
      h('dl',{className:'result-summary'},h('div',null,h('dt',null,'검증 기록'),h('dd',null,'#'+result.attempt_id)),h('div',null,h('dt',null,'처리 시각'),h('dd',null,new Date(result.created_at).toLocaleString('ko-KR'))),h('div',null,h('dt',null,'저장 상태'),h('dd',null,'서버에 검증 결과 저장 완료'))),
      passed&&h(VerifiedDetails,{attemptId:result.attempt_id}),
      passed&&h('div',{className:'next-stage'},h('span',{className:'next-stage-icon','aria-hidden':true},'Ⅱ'),h('div',null,h('span',{className:'badge paused'},'준비 중'),h('h3',null,'2차 검증 대상입니다'),h('p',null,'2차 검증은 아직 구현하지 않았습니다. 소유 승인·물건 인계·신고 해결 처리는 진행되지 않습니다.')),button('2차 검증 준비 중',null,'secondary',{disabled:true})),
      h('div',{className:'result-actions'},button('답변 다시 선택하기',()=>{setResult(null);setAttempted(false);setError('');},'secondary')));}
    return h(React.Fragment,null,h('header',{className:'topbar'},h('div',{className:'bar'},h('a',{href:'/',className:'brand'},h('span',{className:'brand-symbol'},'✓'),'캠퍼스 찾음'),h('span',{className:'prototype'},window.CampusAuth.user?.display_name), button('로그아웃',()=>window.CampusAuth.logout().catch(error=>setError(error.message)),'secondary'))),
      h('main',{className:'shell'},h('div',{className:'breadcrumb'},h('a',{href:'/'},'물품 목록'),h('span',null,'/'),h('span',null,settingsMode?'확인용 특징 설정':'1차 소유 확인')),
        h('div',{className:'intro'},h('div',null,h('p',{className:'eyebrow'},'A LITTLE PROOF, A SAFE RETURN'),h('h1',null,settingsMode?'주인 확인에 사용할 정답을 확인해 주세요':'내 물건의 특징을 선택해 주세요'),h('p',null,settingsMode?'AI가 채운 초안을 확인하고 정답을 바꿀 수 있어요. 등록자만 조회하고 수정할 수 있습니다.':'색상·외형 재질과 부가 특징을 선택하면 서버에서 자동으로 비교합니다. 브랜드는 확인된 경우에만 묻습니다.'))),
        loading?h('p',{role:'status'},'물품 정보를 불러오는 중입니다…'):
        settingsMode&&item?h('section',{className:'work-card live-settings'},h('h2',null,item.title),h('p',{className:'subtext'},'설정한 특징은 물품 목록이나 공개 상세 응답에 포함되지 않습니다. 사진에서 보이지 않는 특징은 추측하지 말고 직접 확인해 주세요.'),
          item.image_path&&button(busy?'처리 중…':'등록 사진으로 정답 초안 다시 생성',suggest,'secondary',{disabled:busy}),
          h('form',{onSubmit:save},h(Editor,{value:settings,onChange:value=>{setSettings(value);setSaved(false);},disabled:busy,required:true}),errorView,saved&&h('div',{className:'notice',role:'status'},'확인용 특징을 저장했습니다. 다른 브라우저의 신청자가 물품 상세에서 1차 검증을 진행할 수 있습니다.'),
            h('div',{className:'submit-bar'},h('p',{className:'subtext'},'저장 버전 '+revision),button(busy?'저장 중…':'확인용 특징 저장',null,'',{type:'submit',disabled:busy||!settings.profile_id})),error&&button('최신 설정 다시 불러오기',()=>setRefresh(value=>value+1),'text',{disabled:busy}))):
        challenge?h('div',{className:'workspace'},h('aside',{className:'sidebar'},h('section',{className:'criteria-card'},h('h3',null,'확인 대상 물품 #'+itemId),h('p',null,challenge.title),h('p',{className:'subtext'},challenge.location),h('p',{className:'criteria-note'},'같은 물품은 계정당 15분 동안 최대 5번 검증할 수 있습니다. 1차 통과만으로 실제 소유자가 확정되는 것은 아닙니다.'))),
          h('div',{className:'main-column'},challenge.requires_setup?h('section',{className:'work-card'},h('h2',null,'등록자의 정답 확인을 기다리고 있어요'),h('p',{className:'notice'},'기존 특징만으로는 선택형 정답을 모두 정할 수 없습니다. 등록자가 소유 확인용 특징 설정에서 빠진 답을 확인하면 버튼으로 검증할 수 있어요.'),button('설정 상태 다시 확인',()=>setRefresh(value=>value+1),'secondary')):result?resultView():h('section',{className:'work-card'},h('div',{className:'section-top'},h('span',{className:'section-label'},'1차 자동 검증'),h('span',{className:'badge'},'서버 비교')),
            h('h2',null,'물건의 주인만 알 수 있는 특징을 선택해 주세요'),h('form',{onSubmit:check,noValidate:true},h(Questions,{fields:challenge.fields,answers,onChange:setAnswers,disabled:busy,attempted}),errorView,
              h('div',{className:'submit-bar'},h('strong',null,answered,' / ',challenge.fields.length,'개 선택'),button(busy?'서버에서 비교 중…':'1차 검증하기',null,'',{type:'submit',disabled:busy}))),error&&button('최신 질문 다시 불러오기',()=>setRefresh(value=>value+1),'text',{disabled:busy})))):
        h('section',{className:'work-card'},errorView,button('다시 불러오기',()=>setRefresh(value=>value+1),'secondary'),h('p',null,h('a',{href:'/'},'물품 목록으로 돌아가기'))),
        h('footer',null,h('span',null,h('strong',null,'캠퍼스 찾음'),'1차 검증 · 서버 저장'),h('a',{href:'/'},'물품 목록으로'))));
  }
  class ErrorBoundary extends React.Component{constructor(props){super(props);this.state={failed:false};}static getDerivedStateFromError(){return{failed:true};}render(){return this.state.failed?h('p',{className:'boot',role:'alert'},'화면을 불러오지 못했습니다. 새로고침해 주세요.'):this.props.children;}}
  window.CampusAuth.ready.then(user => {if (!user) {window.CampusAuth.login(); return;} ReactDOM.createRoot(document.getElementById('ownership-live')).render(h(ErrorBoundary,null,h(App)));}).catch(() => {document.getElementById('ownership-live').textContent='로그인 정보를 확인하지 못했습니다. 새로고침해 주세요.';});
})();
