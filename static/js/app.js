/* The supplied React preview, connected to the same-origin FastAPI service. */
"use strict";
const {useState, useEffect, useRef} = React;
const h = React.createElement;
const buildings = ['전체','학생회관','중앙도서관','진리관','조만식기념관','숭덕경상관','형남공학관',
  '베어드홀','문화관','미래관','안익태기념관','교육관','백마관','한경직기념관','벤처중소기업센터',
  '신양관','한국기독교박물관','연구관','창신관','글로벌브레인홀','레지던스홀','전산관','정보과학관',
  '웨스트민스터홀','창의관','운동장','중앙 광장','길','건물(이름 미확인)','기타'];
  const locationGroups = [
  {
    label: '주요 · 학생시설',
    places: ['전체', '학생회관', '중앙도서관', '한경직기념관', '웨스트민스터홀', '레지던스홀', '한국기독교박물관']
  },
  {
    label: '강의 · 연구동',
    places: ['진리관', '조만식기념관', '숭덕경상관', '형남공학관', '베어드홀', '문화관', '미래관', '안익태기념관', '교육관', '백마관', '신양관', '연구관', '창신관', '글로벌브레인홀', '전산관', '정보과학관', '창의관', '벤처중소기업센터']
  },
  {
    label: '야외 · 기타',
    places: ['운동장', '중앙 광장', '길', '건물(이름 미확인)', '기타']
  }
];
const featuredBuildings = ['전체', '학생회관', '중앙도서관', '조만식기념관', '숭덕경상관', '형남공학관', '베어드홀', '정보과학관'];
const identity = window.OwnershipUI?.token || (() => {
  const key = 'campus-find-owner-v1';
  let token;
  try { token = localStorage.getItem(key); } catch (_) { /* Session-only identity below. */ }
  if (!/^[a-f0-9]{64}$/.test(token || '')) {
    token = Array.from(crypto.getRandomValues(new Uint8Array(32)), x => x.toString(16).padStart(2, '0')).join('');
    try { localStorage.setItem(key, token); } catch (_) { /* The page still works without persistent storage. */ }
  }
  return token;
})();
const today = () => new Date().toLocaleDateString('sv-SE');
const labels = {title:'물품 이름',category:'물품 종류',location:'장소',contact:'연락처',author:'작성자',keywords:'키워드',event_date:'날짜'};

async function api(path, options = {}) {
  const headers = new Headers(options.headers);
  // Legacy identity is sent only by the explicit import action.
  let response;
  try { response = await fetch(path, {...options, headers, cache:'no-store'}); }
  catch (error) {
    if (error.name === 'AbortError') throw error;
    throw new Error('서버에 연결할 수 없습니다. 연결 상태를 확인한 뒤 다시 시도해 주세요.');
  }
  if (response.status === 204) return null;
  let data;
  try { data = await response.json(); }
  catch (_) { throw new Error('서버 응답을 읽을 수 없습니다. 잠시 후 다시 시도해 주세요.'); }
  if (!response.ok) {
    const detail = data.detail;
    const message = Array.isArray(detail)
      ? detail.map(x => `${labels[x.loc?.[1]] || '입력값'}: ${x.msg}`).join(' / ')
      : (typeof detail === 'string' ? detail : '요청을 처리하지 못했습니다. 다시 시도해 주세요.');
    throw new Error(message);
  }
  return data;
}

function present(item) {
  const matchedBuilding = buildings.slice(1).find(b => item.location === b || item.location.startsWith(b + ' '));
  return {...item, building:item.building || matchedBuilding || '기타',
    description:item.description_locked ? null : item.description,
    place:item.location_locked ? '' : matchedBuilding ? item.location.slice(matchedBuilding.length).trim() : item.location,
    kind:item.report_type === 'lost' ? '분실' : '발견',
    image:item.image_path, icon:'📦',
    date:item.event_date || new Date(item.created_at).toLocaleDateString('sv-SE'),
    dateLabel:item.event_date ? (item.report_type === 'lost' ? '분실일' : '발견일') : '등록일',
  };
}
const button = (text, onClick, className = 'button', props = {}) =>
  h('button', {type:'button', className, onClick, ...props}, text);

function applyMapPoint(fields, point) {
  const location = point ? window.CampusLocations.classify(point) : null;
  return {...fields, latitude:point?.latitude ?? null, longitude:point?.longitude ?? null,
    building:location && location.kind !== 'outside' ? location.label : fields.building};
}

function applyReportBuilding(fields, building) {
  return building === fields.building ? fields : {...fields, building, latitude:null, longitude:null};
}

function mapCoordinatesRequired(kind, original = null) {
  return kind !== '분실' && (!original || original.report_type === 'lost' || original.latitude != null || original.longitude != null);
}

function mapValidationError(fields, original = null, kind = original?.report_type === 'lost' ? '분실' : '발견') {
  if (fields.latitude == null && fields.longitude == null) {
    return mapCoordinatesRequired(kind, original) ? '신고할 캠퍼스 내 위치를 지도에서 선택해 주세요.' : '';
  }
  const location = window.CampusLocations.classify(fields);
  return !location ? '캠퍼스 경계를 확인할 수 없습니다. 새로고침 후 다시 시도해 주세요.' :
    location.kind === 'outside' ? '캠퍼스 외부입니다. 숭실대 서울캠퍼스 내부 위치만 등록할 수 있습니다.' : '';
}

function initialReportFields(item = null) {
  const display = item ? present(item) : null;
  return {title:item?.title || '', category:item?.category || '',
    building:display?.building || '학생회관', place:display?.place || '',
    date:item ? (item.event_date || '') : today(), keywords:(item?.keywords || []).join(', '),
    description:item?.description || '', color:item?.color || '', material:item?.material || '',
    contact:item?.contact || '', author:item?.author || window.CampusAuth?.user?.display_name || '사용자',
    latitude:item?.latitude ?? null, longitude:item?.longitude ?? null};
}

function reportPayload(fields, imagePath, kind, original = null) {
  const previous = original ? initialReportFields(original) : null;
  const unchangedLocation = previous && fields.building === previous.building && fields.place.trim() === previous.place.trim();
  return {
    title:fields.title.trim(), category:fields.category.trim(), color:fields.color.trim() || null,
    material:fields.material.trim() || null, description:fields.description.trim() || null,
    keywords:[...new Set(fields.keywords.split(',').map(x => x.trim()).filter(Boolean))],
    image_path:imagePath,
    location:unchangedLocation ? original.location : (fields.building + ' ' + fields.place.trim()).trim(),
    contact:fields.contact.trim() || null, author:fields.author.trim(), event_date:fields.date || null,
    report_type:kind === '분실' ? 'lost' : 'found', ...(original ? {} : {status:'open'}),
    latitude:fields.latitude ?? null, longitude:fields.longitude ?? null,
  };
}

function ItemCard({item, onOpen}) {
  return h('button', {type:'button', className:'item-card', onClick:() => onOpen(item.id)},
    h('div', {className:'item-image'}, item.image ? h('img', {src:item.image, alt:item.title, loading:'lazy'}) :
      item.image_locked ? h('div', {className:'locked-photo'}, h('span', {'aria-hidden':true}, '🔒'), h('small', null, item.report_type === 'found' ? '1차 검증 후 사진 공개' : '작성자·관리자 전용 사진')) : h('span', {'aria-hidden':true}, item.icon),
      h('span', {className:'status ' + (item.status === 'resolved' ? 'resolved' : item.kind === '분실' ? 'lost' : '')}, item.status === 'resolved' ? '해결 완료' : item.kind === '발견' ? '보관 중' : '찾고 있어요')),
    h('div', {className:'card-copy'}, h('small', null, item.building), h('h3', null, item.title),
      h('p', null, item.location_locked ? '상세 위치는 1차 검증 후 공개' : item.place || item.location),
      h('div', {className:'tags'}, ...item.keywords.slice(0, 3).map((keyword, i) => h('span', {key:i}, '#' + keyword))),
      h('div', {className:'card-bottom'}, h('span', null, item.dateLabel + ' ' + item.date), h('span', null, item.is_mine ? '내 등록' : item.author))));
}

function ReportForm({kind, setKind, onBack, onSaved, notify, onBusy, item = null}) {
  const [fields, setFields] = useState(() => initialReportFields(item));
  const [file, setFile] = useState(null);
  const [preview, setPreview] = useState('');
  const [cameraOpen, setCameraOpen] = useState(false);
  const [photoSource, setPhotoSource] = useState('');
  const [imagePath, setImagePath] = useState(item?.image_path || null);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [verification, setVerification] = useState({profile_id:'universal', answers:{}});
  const [verificationRevision, setVerificationRevision] = useState(0);
  const [verificationReady, setVerificationReady] = useState(!item || !item.is_mine);
  const verificationTouched = useRef(false);
  const selectedLocation = window.CampusLocations.classify(fields);
  const outside = selectedLocation?.kind === 'outside';
  const fileInput = useRef(null);
  const captureInput = useRef(null);
  useEffect(() => {
    if (!item?.is_mine) return;
    let active = true;
    api('/api/items/'+item.id+'/ownership/settings').then(data => {
      if (!active) return;
      setVerification(data.profile_id === 'universal'
        ? {profile_id:data.profile_id, answers:data.answers} : data.suggested_verification || {profile_id:'universal',answers:{}});
      setVerificationRevision(data.revision); setVerificationReady(true);
    }).catch(error => {if (active) setError(error.message);});
    return () => {active = false;};
  }, [item?.id]);
  useEffect(() => {
    if (!file) { setPreview(imagePath || ''); return; }
    const url = URL.createObjectURL(file);
    setPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [file, imagePath]);
  function setPending(value) { setBusy(value); onBusy(Boolean(value)); }
  function field(label, name, type = 'text', props = {}) {
    return h('label', {className:'field'}, label,
      h('input', {name, type, value:fields[name],
        onChange:e => setFields(prev => ({...prev, [name]:e.target.value})),
        onInput:type === 'date' ? e => setFields(prev => ({...prev, [name]:e.target.value})) : undefined,
        ...props}));
  }
  function acceptPhoto(next, source) {
    if (!next) return false;
    if (!['image/jpeg','image/png','image/webp'].includes(next.type) || next.size > 5 * 1024 * 1024) {
      notify('JPG, PNG, WEBP 형식의 5MB 이하 사진을 선택해 주세요.');
      return false;
    }
    setFile(next); setImagePath(null); setPhotoSource(source); setError('');
    setVerification({profile_id:'universal',answers:{}}); verificationTouched.current = false;
    return true;
  }
  function chooseFile(event, source = 'upload') {
    acceptPhoto(event.target.files?.[0], source);
    event.target.value = ''; // Selecting the same file again must still trigger change.
  }
  function closeCamera() {setCameraOpen(false); setPending('');}
  function cameraIcon() {
    return h('svg', {viewBox:'0 0 24 24', width:27, height:27, fill:'none', stroke:'currentColor', strokeWidth:1.6, 'aria-hidden':true},
      h('path', {d:'M8 5l1.5-2h5L16 5h4a2 2 0 012 2v12a2 2 0 01-2 2H4a2 2 0 01-2-2V7a2 2 0 012-2z'}),
      h('circle', {cx:12, cy:12.5, r:4}));
  }
  async function analyze() {
    if (!file || busy) return;
    setPending('analyze');
    try {
      const form = new FormData(); form.append('file', file);
      const result = await api('/api/images/analyze', {method:'POST', body:form});
      setImagePath(result.image_path);
      if (!verificationTouched.current) setVerification(result.verification || {profile_id:'universal',answers:{}});
      setFields(prev => ({...prev,
        title:prev.title.trim() || result.title, category:prev.category.trim() || result.category,
        color:prev.color.trim() || result.color || '', material:prev.material.trim() || result.material || '',
        description:prev.description.trim() || result.description || '',
        keywords:[...new Set([...prev.keywords.split(',').map(x => x.trim()).filter(Boolean), ...result.keywords])].slice(0,20).join(', '),
      }));
      notify('사진의 특징과 선택형 정답 초안을 불러왔습니다. 빠진 답과 잘못된 답을 확인한 뒤 등록해 주세요.');
    } catch (error) { notify(error.message + ' 직접 특징을 입력해서 등록할 수도 있습니다.'); }
    finally { setPending(''); }
  }
  async function submit(event) {
    event.preventDefault();
    if (busy) return;
    const locationError = mapValidationError(fields, item, kind);
    if (locationError) {setError(locationError); return;}
    const keywords = [...new Set(fields.keywords.split(',').map(x => x.trim()).filter(Boolean))];
    if (keywords.length > 20 || keywords.some(x => x.length > 50)) {
      setError('키워드는 각 50자 이내로 최대 20개까지 입력해 주세요.'); return;
    }
    const required = item ? ['title','category','author'] : ['title','category','place','author','contact'];
    if (required.some(name => !fields[name].trim())) {
      setError(item ? '물품 이름, 종류와 작성자를 입력해 주세요.' : '물품 이름, 종류, 위치, 작성자와 연락처를 입력해 주세요.'); return;
    }
    if (kind === '발견' && !keywords.length && !fields.description.trim()) {
      setError('소유 확인을 위해 구별되는 키워드나 기타 설명을 하나 이상 입력해 주세요. 이름·종류·색상은 공개 정보입니다.'); return;
    }
    const canSetVerification = !item || item.is_mine;
    if (kind === '발견' && canSetVerification && (!verificationReady || ['color','material','scratch','sticker','engraving'].some(key=>!verification.answers[key]))) {
      setError('소유 확인용 색상·외형 재질과 부가 특징의 정답을 모두 선택해 주세요.'); return;
    }
    setError(''); setPending('save');
    try {
      let savedImage = imagePath;
      if (file && !savedImage) {
        const form = new FormData(); form.append('file', file);
        savedImage = (await api('/api/images', {method:'POST', body:form})).image_path;
        setImagePath(savedImage);
      }
      const payload = reportPayload(fields, savedImage, kind, item);
      if (kind === '발견' && canSetVerification && verification.profile_id) {
        payload.verification = verification;
        if (item) payload.expected_verification_revision = verificationRevision;
      }
      const saved = await api(item ? '/api/items/' + item.id : '/api/items', {
        method:item ? 'PUT' : 'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify(payload),
      });
      onSaved(saved);
    } catch (error) {setError(error.message); notify(error.message);}
    finally { setPending(''); }
  }
  return h('section', {className:'form-section'},
    button(item ? '← 수정 취소' : '← 목록으로', onBack, 'text-button', {disabled:Boolean(busy)}),
    h('div', {className:'eyebrow'}, 'SHARE A LITTLE KINDNESS'),
    h('h1', null, item ? '신고 내용을 수정해 주세요.' : kind === '발견' ? '어떤 물건을 주우셨나요?' : '어떤 물건을 잃어버렸나요?'),
    h('p', {className:'muted'}, item ? '기존 정보를 불러왔습니다. 수정한 내용은 저장 버튼을 누르면 반영됩니다.' : '사진과 특징을 남겨 주세요. * 표시된 항목은 꼭 입력해 주세요.'),
    item && h('p', {className:'muted'}, '현재 상태: ' + (item.status === 'resolved' ? '해결 완료' : '진행 중') + ' · 상태는 상세 화면에서 변경할 수 있어요.'),
    h('div', {className:'chips'}, ...['발견','분실'].map(k => button(k + ' 신고', () => setKind(k), 'chip ' + (kind === k ? 'selected' : ''), {key:k, disabled:Boolean(busy), 'aria-pressed':kind === k}))),
    h('form', {onSubmit:submit, className:'report-layout', 'aria-busy':Boolean(busy)},
      h('div', {className:'photo-panel'},
        h('div', {className:'photo-heading'}, h('div', null, h('span', {className:'eyebrow'}, 'A PHOTO HELPS'), h('h2', null, '물품 사진')),
          h('span', {className:'photo-optional'}, '선택 사항')),
        h('div', {className:'photo-preview ' + (preview ? 'has-photo' : '')}, preview ?
          h(React.Fragment, null, h('img', {src:preview, alt:'선택한 물품 사진'}),
            h('span', {className:'photo-source'}, photoSource === 'camera' ? '촬영한 사진' : file ? '업로드한 사진' : '등록된 사진')) :
          h('div', {className:'photo-empty'}, cameraIcon(), h('strong', null, kind === '발견' ? '발견한 순간을 담아 주세요' : '찾고 있는 물품의 사진을 남겨 주세요'),
            h('p', null, '바로 촬영하거나 가지고 있는 사진을 선택할 수 있어요.'))),
        h('div', {className:'photo-methods'},
          button(h(React.Fragment, null, cameraIcon(), h('span', null, h('strong', null, preview ? '다시 촬영' : '사진 촬영'), h('small', null, '카메라로 바로 찍기'))),
            () => {setPending('camera'); setCameraOpen(true);}, 'photo-method primary', {disabled:Boolean(busy), 'aria-label':preview ? '다시 촬영' : '사진 촬영'}),
          button(h(React.Fragment, null, h('span', {className:'photo-upload-icon', 'aria-hidden':true}, '＋'),
            h('span', null, h('strong', null, '사진 업로드'), h('small', null, '기존 사진 선택'))),
            () => fileInput.current?.click(), 'photo-method', {disabled:Boolean(busy), 'aria-label':'사진 업로드'})),
        h('input', {ref:fileInput, className:'photo-input', type:'file', accept:'image/jpeg,image/png,image/webp', onChange:event => chooseFile(event), disabled:Boolean(busy), 'aria-label':'물품 사진 업로드'}),
        h('input', {ref:captureInput, className:'photo-input', type:'file', accept:'image/*', capture:'environment', onChange:event => chooseFile(event,'camera'), disabled:Boolean(busy) && busy !== 'camera', 'aria-label':'휴대폰 카메라 촬영'}),
        h('p', {className:'photo-note'}, 'JPG · PNG · WEBP / 최대 5MB · 사진 없이 직접 입력도 가능해요.'),
        h('div', {className:'form-actions'}, button(busy === 'analyze' ? '사진 분석 중…' : 'AI로 특징 채우기', analyze, 'button secondary', {disabled:!file || Boolean(busy)}),
          (file || imagePath) && button('사진 삭제', () => {setFile(null); setImagePath(null); setPhotoSource('');}, 'text-button', {disabled:Boolean(busy)})),
        h('div', {className:'info-box', role:'status'}, busy === 'analyze' ? '사진에서 물품의 특징을 확인하고 있어요. 잠시만 기다려 주세요.' :
          item && imagePath && imagePath === item.image_path && !file ? '기존 사진을 유지합니다. 촬영하거나 새 사진을 선택하면 교체할 수 있어요.' :
          imagePath ? '사진이 준비되었습니다. 분석된 내용은 아래에서 자유롭게 수정할 수 있어요.' : '촬영하거나 사진을 선택한 뒤 AI 분석을 누르면 물품 종류, 색상과 키워드를 제안해 드려요.'),
        cameraOpen && h(window.CameraCapture, {onClose:closeCamera,
          onCaptured:photo => {if (acceptPhoto(photo,'camera')) closeCamera();},
          onNativeCapture:() => {closeCamera(); captureInput.current.click();}})),
      h('div', {className:'form-fields'},
        field('물품 이름 *', 'title', 'text', {required:true, maxLength:100, placeholder:'예: 이어폰 케이스'}),
        h('div', {className:'form-row'}, field('물품 종류 *', 'category', 'text', {required:true, maxLength:50, placeholder:'예: 지갑, 이어폰, 우산'}),
          field((kind === '발견' ? '발견 날짜' : '분실 날짜') + (item ? '' : ' *'), 'date', 'date', {required:!item, max:today()})),
        h('label', {className:'field'}, kind === '발견' ? '발견 장소 *' : '예상 분실 장소 *',
          h('select', {name:'building', 'aria-label':kind === '발견' ? '발견 장소 *' : '예상 분실 장소 *', value:fields.building,
            disabled:kind !== '분실' && fields.latitude != null && !outside,
            onChange:e => {const building = e.target.value; setFields(prev => applyReportBuilding(prev, building)); setError('');}}, ...buildings.slice(1).map(b => h('option', {key:b, value:b}, b)))),
        h('p', {className:'field-hint'}, kind === '분실' ? '예상 분실 장소를 직접 선택할 수 있어요. 장소를 바꾸면 기존 지도 위치가 제거됩니다. 지도는 선택 사항입니다.' : '지도 위치를 선택하면 건물 이름 또는 운동장·중앙 광장·길이 자동으로 입력됩니다.'),
        field('상세 위치' + (item ? '' : ' *'), 'place', 'text', {required:!item, maxLength:item ? 200 : 120, placeholder:'예: 2층 휴게 공간 테이블'}),
        h('p', {className:'field-hint'}, '건물명은 공개합니다. 상세 위치와 정확한 지도 좌표는 작성자·관리자 또는 해당 물품의 1차 검증 통과자만 볼 수 있어요.'),
        h(window.CampusMap, {value:fields, locationKey:fields.building, disabled:Boolean(busy), required:mapCoordinatesRequired(kind, item),
          onChange:point => {setFields(prev => applyMapPoint(prev, point)); setError('');}}),
        h('div', {className:'form-row'}, field('색상', 'color', 'text', {maxLength:50, placeholder:'예: 검정'}), field('재질', 'material', 'text', {maxLength:100, placeholder:'예: 가죽'})),
        field('키워드', 'keywords', 'text', {maxLength:1000, placeholder:'예: 직사각형, 손잡이 안쪽 스티커 (쉼표로 구분)'}),
        kind === '발견' && h('p', {className:'field-hint'}, '구별되는 키워드 또는 기타 설명이 하나 이상 필요해요. 공개되는 이름·종류·색상만으로는 소유 확인을 할 수 없어요.'),
        h('label', {className:'field'}, kind === '분실' ? '기타 설명 (작성자·관리자 전용)' : '기타 설명 (1차 검증 후 공개)', h('textarea', {name:'description', value:fields.description, onChange:e => setFields(prev => ({...prev, description:e.target.value})), rows:4, maxLength:3000, placeholder:kind === '분실' ? '이 설명은 작성자와 관리자만 볼 수 있어요.' : '작성자·관리자와 이 물품의 1차 검증 통과자만 볼 수 있는 설명을 적어 주세요.'})),
        h('div', {className:'form-row'}, field('작성자 *', 'author', 'text', {required:true, maxLength:50, readOnly:true}), field('연락처' + (item ? '' : ' *'), 'contact', 'text', {required:!item, maxLength:200, placeholder:'연락 가능한 이메일 등'})),
        h('p', {className:'muted'}, '연락처는 물품 상세 화면에 표시됩니다. 공개 가능한 연락용 이메일 등을 입력해 주세요.'),
        kind === '발견' && (!item || item.is_mine) && h(window.OwnershipUI.Editor, {value:verification,
          onChange:value => {verificationTouched.current = true; setVerification(value);}, disabled:Boolean(busy) || !verificationReady, required:true}),
        kind === '발견' && h('div', {className:'info-box'}, '물품 종류와 관계없이 색상·외형 재질과 부가 특징을 선택해 소유 확인을 진행합니다. 브랜드는 확인된 경우에만 묻습니다. 사진 분석 후 자동으로 채운 정답을 확인하고 빠진 답은 직접 선택해 주세요.'),
        error && h('div', {className:'info-box error-box', role:'alert'}, error),
        h('button', {type:'submit', className:'button full', disabled:Boolean(busy) || outside}, outside ? '캠퍼스 외부 · 등록 불가' : busy === 'save' ? '저장 중…' : item ? '수정 내용 저장' : '등록하기 ↗'))));
}

function AdminReference({itemId}) {
  const [reference, setReference] = useState(null), [loading, setLoading] = useState(false), [error, setError] = useState('');
  const request = useRef(null);
  useEffect(() => () => request.current?.abort(), []);
  async function show() {
    if (loading) return;
    const controller = new AbortController(); request.current = controller;
    setLoading(true); setError('');
    try {
      const [data, catalog] = await Promise.all([
        api('/api/admin/items/'+itemId+'/ownership/reference', {signal:controller.signal}), window.OwnershipUI.profiles(),
      ]);
      if (!controller.signal.aborted) setReference({...data, profile:data.profile || catalog.profiles.find(value => value.id === data.profile_id)});
    } catch (error) {if (!controller.signal.aborted) setError(error.message);}
    finally {if (!controller.signal.aborted) setLoading(false);}
  }
  return h('section', {className:'admin-reference', 'aria-label':'관리자용 소유 확인 정답'},
    h('h3', null, '관리자용 소유 확인 정답'),
    reference ? h(React.Fragment, null,
      reference.profile ? h(React.Fragment, null, h('p', {className:'muted'}, reference.profile.label+' · 등록 버전 '+reference.revision),
        h('dl', null, ...reference.profile.fields.map(field => h('div', {key:field.id}, h('dt', null, field.label),
          h('dd', null, field.input === 'text' ? reference.answers[field.id] || '미등록' : field.options.find(option => option.value === reference.answers[field.id])?.label || '미등록'))))) : h('p', null, '등록된 소유 확인용 정답이 없습니다.'),
      button('정답 숨기기', () => {setReference(null);setError('');}, 'button secondary')) :
      button(loading ? '불러오는 중…' : '소유 확인용 정답 보기', show, 'button secondary', {disabled:loading}),
    error && h('p', {className:'error-box',role:'alert'}, error));
}

function Detail({item, onClose, onDeleted, onEdit, onUpdated, onBusy, notify}) {
  const canManage = item.is_mine || window.CampusAuth?.user?.role === 'admin';
  const dialog = useRef(null);
  const busyRef = useRef(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  busyRef.current = busy;
  useEffect(() => {
    const previousFocus = document.activeElement;
    dialog.current?.querySelector('button')?.focus();
    function keydown(event) {
      if (event.key === 'Escape' && !busyRef.current) onClose();
      if (event.key !== 'Tab') return;
      const nodes = [...dialog.current.querySelectorAll('button:not(:disabled),a[href],input:not(:disabled),[tabindex="0"]')].filter(node => node.getClientRects().length);
      const first = nodes[0], last = nodes[nodes.length - 1];
      if (event.shiftKey && document.activeElement === first) {event.preventDefault(); last?.focus();}
      else if (!event.shiftKey && document.activeElement === last) {event.preventDefault(); first?.focus();}
    }
    document.addEventListener('keydown', keydown);
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {document.removeEventListener('keydown', keydown); document.body.style.overflow = previousOverflow; previousFocus?.focus();};
  }, []);
  async function remove() {
    if (busy) return;
    setBusy(true); onBusy(true); setError('');
    try { await api('/api/items/' + item.id, {method:'DELETE'}); onDeleted(); }
    catch (error) { setError(error.message); notify(error.message); setBusy(false); }
    finally {onBusy(false);}
  }
  async function changeStatus() {
    if (busy) return;
    setBusy(true); onBusy(true); setError('');
    try {
      const status = item.status === 'resolved' ? 'open' : 'resolved';
      const saved = await api('/api/items/' + item.id + '/status', {
        method:'PATCH', headers:{'Content-Type':'application/json'}, body:JSON.stringify({status}),
      });
      onUpdated(saved);
      notify(status === 'resolved' ? '해결 완료로 변경했습니다.' : '진행 중으로 되돌렸습니다.');
    } catch (error) {setError(error.message);}
    finally {setBusy(false); onBusy(false);}
  }
  return h('div', {className:'modal-backdrop', onClick:event => {if (event.target === event.currentTarget && !busy) onClose();}},
    h('section', {ref:dialog, className:'modal', role:'dialog', 'aria-modal':true, 'aria-labelledby':'detail-title'},
      button('✕ 닫기', onClose, 'close-button', {disabled:busy}),
      h('div', {className:'detail-image'}, item.image ? h('img', {src:item.image, alt:item.title}) :
        item.image_locked ? h('div', {className:'locked-photo',role:'status'}, h('span', {'aria-hidden':true}, '🔒'),
          h('p', null, item.report_type === 'found' ? '사진은 이 물품의 1차 검증을 통과한 뒤 볼 수 있어요.' : '이 신고 사진은 작성자와 관리자만 볼 수 있어요.')) : h('span', {'aria-hidden':true}, item.icon)),
      h('div', {className:'detail-copy'}, h('span', {className:'eyebrow'}, item.kind + ' 신고 · ' + (item.is_mine ? '내 등록' : item.author)),
        h('h2', {id:'detail-title'}, item.title),
        h('span', {className:'report-status ' + item.status, role:'status'}, item.status === 'resolved' ? '해결 완료' : '진행 중'),
        h('dl', null, ...[
          ['건물', item.building || item.location],
          ['상세 위치', item.location_locked ? '상세 위치는 1차 검증 후 공개' : item.place || '미입력'],
          [item.dateLabel, item.date], ['종류', item.category],
          ['색상', item.color || '미입력'],
          ['특징', item.characteristics_locked ? '특징은 1차 검증 후 공개' : item.keywords.join(', ') || '미입력'], ['설명', item.description_locked ? '설명은 1차 검증 후 공개' : item.description || '미입력'],
          ['작성자', item.author], ['연락처', item.contact || '등록된 연락처가 없습니다.'],
        ].map(([term, value]) => h('div', {key:term}, h('dt', null, term), h('dd', null, value)))),
        item.location_locked ? h('div', {className:'info-box',role:'status'}, '상세 위치는 1차 검증 후 공개') :
          h(window.CampusMap, {key:item.id, value:item, readOnly:true}),
        h('div', {className:'info-box'}, '연락처로 문의하고, 공개되지 않은 물품 특징을 확인한 뒤 인계해 주세요.'),
        item.kind === '발견' && (item.is_mine ? h('p', null, h('a', {className:'button secondary', href:'/ownership-check?item_id='+item.id+'&mode=settings'}, '소유 확인용 특징 설정')) :
          item.ownership_check_available && h('p', null, h('a', {className:'button', href:'/ownership-check?item_id='+item.id}, '내 물건인지 1차 검증하기'))),
        item.kind === '발견' && item.status === 'open' && !item.ownership_check_available && h('p', {className:'info-box'}, '공개 정보 이외의 확인할 특징이 부족합니다. 작성자가 신고 수정에서 구별되는 키워드나 기타 설명을 추가하면 소유 확인을 할 수 있어요.'),
        item.kind === '발견' && window.CampusAuth?.user?.role === 'admin' && h(AdminReference, {itemId:item.id}),
        error && h('div', {className:'info-box error-box', role:'alert'}, error),
        canManage && !confirmDelete && h('div', {className:'dialog-actions'},
          button('신고 수정', () => onEdit(item), 'button secondary', {disabled:busy}),
          button(busy ? '처리 중…' : item.status === 'resolved' ? '진행 중으로 되돌리기' : '해결 완료로 표시', changeStatus, 'button', {disabled:busy})),
        canManage && (confirmDelete ? h('div', null,
          h('p', {className:'muted'}, '이 신고를 삭제할까요? 삭제한 신고는 목록에서 사라집니다.'),
          h('div', {className:'dialog-actions'}, button(busy ? '삭제 중…' : '삭제 확인', remove, 'button danger', {disabled:busy}), button('취소', () => setConfirmDelete(false), 'button secondary', {disabled:busy}))) :
          button(item.is_mine ? '내 등록 삭제' : '관리자로 삭제', () => setConfirmDelete(true), 'button danger', {disabled:busy})))));
}

function AdminAccounts({onBusy, notify}) {
  const [users, setUsers] = useState([]), [offset, setOffset] = useState(0), [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(true), [error, setError] = useState(''), [revision, setRevision] = useState(0);
  const [editing, setEditing] = useState(null), [deleting, setDeleting] = useState(null), [confirmation, setConfirmation] = useState('');
  const [pending, setPending] = useState(false);
  const [resetting, setResetting] = useState(null), [newPassword, setNewPassword] = useState(''), [confirmPassword, setConfirmPassword] = useState('');
  useEffect(() => {
    const controller = new AbortController(); setLoading(true); setError(''); setUsers([]);
    api('/api/admin/users?offset='+offset+'&limit=20', {signal:controller.signal}).then(values => {
      if (!controller.signal.aborted) {setUsers(values); setHasMore(values.length === 20);}
    }).catch(error => {if (!controller.signal.aborted) setError(error.message);})
      .finally(() => {if (!controller.signal.aborted) setLoading(false);});
    return () => controller.abort();
  }, [offset, revision]);
  async function save(event) {
    event.preventDefault(); if (pending) return;
    if (!/^[a-zA-Z0-9_]{4,32}$/.test(editing.username) || !editing.display_name.trim() || editing.display_name.trim().length > 50) {setError('아이디는 영문·숫자·밑줄 4~32자, 표시 이름은 1~50자로 입력해 주세요.'); return;}
    if (editing.student_id && !/^[0-9]{8}$/.test(editing.student_id)) {setError('학번은 숫자 8자리로 입력해 주세요.'); return;}
    setPending(true); onBusy(true); setError('');
    try {
      const saved = await api('/api/admin/users/'+editing.id, {method:'PUT', headers:{'Content-Type':'application/json'},
        body:JSON.stringify({username:editing.username, display_name:editing.display_name.trim(), student_id:editing.student_id || null})});
      setUsers(values => values.map(value => value.id === saved.id ? saved : value)); setEditing(null);
      notify('계정 정보를 수정했습니다. 해당 사용자는 모든 기기에서 다시 로그인해야 합니다.');
    } catch (error) {setError(error.message);} finally {setPending(false); onBusy(false);}
  }
  async function remove(event) {
    event.preventDefault(); if (pending || confirmation !== deleting.username) return;
    setPending(true); onBusy(true); setError('');
    try {
      await api('/api/admin/users/'+deleting.id, {method:'DELETE', headers:{'Content-Type':'application/json'}, body:JSON.stringify({confirm_username:confirmation})});
      setDeleting(null); setConfirmation(''); setRevision(value => value+1);
      notify('계정을 삭제하고 로그인 세션을 폐기했습니다. 기존 신고와 사진은 보존됩니다.');
    } catch (error) {setError(error.message);} finally {setPending(false); onBusy(false);}
  }
  function clearReset() {setResetting(null);setNewPassword('');setConfirmPassword('');setConfirmation('');setError('');}
  async function resetPassword(event) {
    event.preventDefault(); if (pending) return;
    if (newPassword.length < 10 || newPassword.length > 128 || newPassword !== confirmPassword) {setError('새 비밀번호는 10~128자이며 확인 값과 같아야 합니다.'); return;}
    if (confirmation !== resetting.username) {setError('대상 계정의 아이디를 정확히 입력해 주세요.'); return;}
    setPending(true); onBusy(true); setError('');
    try {
      await api('/api/admin/users/'+resetting.id+'/password', {method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({confirm_username:confirmation,password:newPassword,password_confirm:confirmPassword})});
      clearReset(); notify('비밀번호를 재설정하고 해당 사용자의 모든 로그인 세션을 폐기했습니다. 새 비밀번호로 다시 로그인해야 합니다.');
    } catch (error) {setNewPassword('');setConfirmPassword('');setError(error.message);}
    finally {setPending(false); onBusy(false);}
  }
  const editField = (label, name, props={}) => h('label', {className:'field'}, label,
    h('input', {name, value:editing[name] || '', disabled:pending, onChange:event => setEditing({...editing,[name]:event.target.value}), ...props}));
  return h('section', {className:'admin-accounts', 'aria-label':'일반 계정 관리'},
    h('h2', null, '일반 계정 관리'), h('p', {className:'muted'}, '아이디·표시 이름·학번을 수정하거나 계정을 삭제할 수 있습니다. 수정·삭제하면 해당 사용자의 모든 로그인 세션이 폐기됩니다.'),
    loading && h('p', {role:'status'}, '계정 목록을 불러오는 중입니다…'),
    error && h('div', {className:'info-box error-box',role:'alert'}, error, !editing && !deleting && !resetting && button('다시 불러오기', () => setRevision(value=>value+1), 'text-button')),
    resetting && h('form', {className:'admin-account-editor',onSubmit:resetPassword,autoComplete:'off'}, h('h3', null, '비밀번호 재설정 · '+resetting.username),
      h('p', null, '기존 비밀번호는 복원할 수 없는 해시로 저장되어 조회할 수 없습니다. 새 비밀번호를 지정하면 모든 기기에서 로그아웃됩니다.'),
      h('label', {className:'field'}, '대상 계정 아이디 확인', h('input', {value:confirmation,onChange:event=>setConfirmation(event.target.value),required:true,disabled:pending,autoComplete:'off'})),
      h('label', {className:'field'}, '새 비밀번호 (10~128자)', h('input', {type:'password',value:newPassword,onChange:event=>setNewPassword(event.target.value),required:true,minLength:10,maxLength:128,autoComplete:'new-password',disabled:pending})),
      h('label', {className:'field'}, '새 비밀번호 확인', h('input', {type:'password',value:confirmPassword,onChange:event=>setConfirmPassword(event.target.value),required:true,minLength:10,maxLength:128,autoComplete:'new-password',disabled:pending})),
      h('div', {className:'dialog-actions'}, h('button', {type:'submit',className:'button',disabled:pending||confirmation!==resetting.username},pending?'재설정 중…':'비밀번호 재설정 저장'),button('재설정 취소',clearReset,'button secondary',{disabled:pending}))),
    editing && h('form', {className:'admin-account-editor',onSubmit:save}, h('h3', null, '계정 수정 · '+editing.username),
      editField('아이디','username',{required:true,minLength:4,maxLength:32,pattern:'[a-zA-Z0-9_]{4,32}',autoComplete:'off'}),
      editField('표시 이름','display_name',{required:true,maxLength:50}),
      editField('학번 (숫자 8자리, 기존 학번 없는 계정은 비워둘 수 있음)','student_id',{minLength:8,maxLength:8,pattern:'[0-9]{8}',inputMode:'numeric'}),
      h('div', {className:'dialog-actions'}, h('button', {type:'submit',className:'button',disabled:pending},pending?'저장 중…':'계정 수정 저장'),button('수정 취소',()=>{setEditing(null);setError('');},'button secondary',{disabled:pending}))),
    deleting && h('form', {className:'admin-account-editor',onSubmit:remove}, h('h3', null, '계정 삭제 · '+deleting.username),
      h('p', null, '삭제하면 로그인할 수 없습니다. 기존 신고·사진·소유 검증 기록과 중복 가입 방지용 계정 정보는 보존하며, 같은 아이디·학번으로 다시 가입할 수 없습니다.'),
      h('label', {className:'field'}, '삭제 확인을 위해 아이디를 입력하세요', h('input', {value:confirmation,disabled:pending,autoComplete:'off',onChange:event=>setConfirmation(event.target.value)})),
      h('div', {className:'dialog-actions'}, h('button', {type:'submit',className:'button danger',disabled:pending||confirmation!==deleting.username},pending?'삭제 중…':'계정 삭제 확인'),button('삭제 취소',()=>{setDeleting(null);setConfirmation('');setError('');},'button secondary',{disabled:pending}))),
    !loading && !editing && !deleting && !resetting && h('div', {className:'admin-user-list'}, ...users.map(user => h('article', {key:user.id,className:'admin-user-card'},
      h('div', null, h('h3', null, user.display_name), h('p', null, '아이디: '+user.username), h('p', {className:'muted'}, '학번: '+(user.student_id || '미등록'))),
      h('div', {className:'dialog-actions'},button('계정 수정',()=>{setEditing({...user});setError('');},'button secondary'),button('비밀번호 재설정',()=>{clearReset();setResetting(user);},'button secondary'),button('계정 삭제',()=>{setDeleting(user);setConfirmation('');setError('');},'button danger')))),
      !users.length && h('p', {className:'empty'}, '일반 사용자 계정이 없습니다.')),
    !editing && !deleting && !resetting && h('div', {className:'dialog-actions'},button('이전 계정 목록',()=>setOffset(value=>Math.max(0,value-20)),'button secondary',{disabled:loading||offset===0}),button('다음 계정 목록',()=>setOffset(value=>value+20),'button secondary',{disabled:loading||!hasMore})));
}

function App() {
  const [page, setPage] = useState(() => {const value = new URLSearchParams(location.search).get('view'); return ['mine','report','admin'].includes(value) ? value : 'home';}), [query, setQuery] = useState(''), [building, setBuilding] = useState('전체'), [kind, setKind] = useState('전체');
  const [showAllLocations, setShowAllLocations] = useState(false);
  const [status, setStatus] = useState(''), [editing, setEditing] = useState(null);
  const [items, setItems] = useState([]), [loading, setLoading] = useState(true), [moreBusy, setMoreBusy] = useState(false), [hasMore, setHasMore] = useState(false);
  const [error, setError] = useState(''), [message, setMessage] = useState(''), [selected, setSelected] = useState(null), [reportKind, setReportKind] = useState(() => new URLSearchParams(location.search).get('kind') === 'lost' ? '분실' : '발견');
  const [revision, setRevision] = useState(0), [busy, setBusy] = useState(false);
  const account = window.CampusAuth?.user;
  const listAbort = useRef(null);
  const viewVersion = useRef(0);
  useEffect(() => {
    const url = new URL(location.href);
    if (page === 'home') {url.searchParams.delete('view'); url.searchParams.delete('kind');}
    else {url.searchParams.set('view', page); if (page === 'report') url.searchParams.set('kind', reportKind === '분실' ? 'lost' : 'found');}
    history.replaceState(null, '', url.pathname + url.search);
  }, [page, reportKind]);
  function params(offset = 0) {
    const value = new URLSearchParams({offset:String(offset), limit:'20'});
    if (status) value.set('status', status);
    if (page === 'mine') value.set('mine', 'true');
    else {
      if (query.trim()) value.set('keyword', query.trim());
      if (building !== '전체') value.set('location', building);
      if (kind !== '전체') value.set('report_type', kind === '분실' ? 'lost' : 'found');
    }
    return value;
  }
  useEffect(() => {
    if (page === 'report') return;
    const controller = new AbortController();
    listAbort.current = controller; viewVersion.current += 1;
    setLoading(true); setMoreBusy(false); setError(''); setItems([]); setHasMore(false);
    const timer = setTimeout(async () => {
      try {
        const result = await api((page === 'admin' ? '/api/items/admin/list?' : '/api/items?') + params(), {signal:controller.signal});
        if (!controller.signal.aborted) {setItems(result.map(present)); setHasMore(result.length === 20);}
      } catch (err) {if (!controller.signal.aborted) setError(err.message);}
      finally {if (!controller.signal.aborted) setLoading(false);}
    }, page === 'home' && query ? 250 : 0);
    return () => {clearTimeout(timer); controller.abort();};
  }, [page, query, building, kind, status, revision]);
  async function loadMore() {
    if (moreBusy || loading) return;
    const version = viewVersion.current;
    setMoreBusy(true);
    try {
      const result = await api((page === 'admin' ? '/api/items/admin/list?' : '/api/items?') + params(items.length), {signal:listAbort.current.signal});
      if (version === viewVersion.current) {setItems(prev => [...prev, ...result.map(present).filter(x => !prev.some(y => y.id === x.id))]); setHasMore(result.length === 20);}
    } catch (err) {if (err.name !== 'AbortError' && version === viewVersion.current) setMessage(err.message);}
    finally {if (version === viewVersion.current) setMoreBusy(false);}
  }
  function navigate(next) {if (['mine','report','admin'].includes(next) && !account) {window.CampusAuth.login('/?view='+next); return;} if (!busy) {setPage(next); setSelected(null); setEditing(null); setMessage(''); window.scrollTo({top:0});}}
  function report(type) {if (!account) {window.CampusAuth.login('/?view=report&kind=' + (type === '분실' ? 'lost' : 'found')); return;} if (!busy) {setReportKind(type); navigate('report');}}
  async function openItem(id) {
    try {setSelected(present(await api('/api/items/' + id)));}
    catch (err) {setMessage(err.message);}
  }
  function editItem(item) {
    if (busy || (!item.is_mine && account?.role !== 'admin')) return;
    setEditing(item); setReportKind(item.report_type === 'lost' ? '분실' : '발견');
    setSelected(null); setPage('report'); setMessage(''); window.scrollTo({top:0});
  }
  function statusFilter() {
    return h('select', {value:status, onChange:e => setStatus(e.target.value), 'aria-label':'처리 상태'},
      h('option', {value:''}, '전체 상태'), h('option', {value:'open'}, '진행 중'), h('option', {value:'resolved'}, '해결 완료'));
  }
  function cards(values) {return h('div', {className:'grid'}, ...values.map(item => h(ItemCard, {key:item.id, item, onOpen:openItem})));}
  async function importLegacy() {
    try {const result = await api('/api/items/import-legacy', {method:'POST', headers:{'X-Owner-Token':identity}}); setMessage(result.imported_count+'개의 이전 신고를 계정에 연결했습니다.'); setRevision(x => x+1);} catch (error) {setMessage(error.message);}
  }
  const loadingView = loading && h('div', {className:'loading-text', role:'status'}, '물품을 불러오고 있어요…');
  const errorView = error && h('div', {className:'empty error-box', role:'alert'}, error, h('div', null, button('다시 불러오기', () => setRevision(x => x + 1), 'button secondary')));
  const moreView = !loading && !error && hasMore && h('div', {className:'load-more'}, button(moreBusy ? '불러오는 중…' : '더 불러오기', loadMore, 'button secondary', {disabled:moreBusy}));
  return h(React.Fragment, null,
    h('header', {className:'topbar'}, h('div', {className:'bar-inner'},
      button(h(React.Fragment, null, h('span', {className:'brand-icon'}, '↗'), '찾았숭'), () => navigate('home'), 'brand', {disabled:busy}),
      h('nav', {'aria-label':'주 메뉴'}, button('분실물 찾기', () => navigate('home'), 'nav ' + (page === 'home' ? 'active' : ''), {disabled:busy}), button('내 정보', () => navigate('mine'), 'nav ' + (page === 'mine' ? 'active' : ''), {disabled:busy}), h('a', {href:'/ownership-demo', className:'nav', style:{textDecoration:'none'}}, '소유 확인 데모')),
      h('div', {className:'account-controls'}, account ? h(React.Fragment, null, h('span', null, account.display_name), account.role === 'admin' && button('관리자', () => navigate('admin'), 'nav'), button('로그아웃', () => window.CampusAuth.logout().catch(error => setMessage(error.message)), 'nav')) : h(React.Fragment, null, h('a', {className:'nav', href:'/login'}, '로그인'), h('a', {className:'nav', href:'/signup'}, '회원가입'))))),
    h('main', null,
      message && h('div', {className:'notice', role:'status'}, h('span', null, message), button('닫기', () => setMessage(''), 'text-button')),
      page === 'home' && h(React.Fragment, null,
        h('section', {className:'hero'}, h('div', {className:'hero-copy'}, h('div', {className:'eyebrow'}, 'CAMPUS LOST & FOUND'),
          h('h1', null, '잃어버린 물건을', h('br'), '캠퍼스에서 찾아보세요'), h('p', null, '분실물 게시글을 확인하고,', h('br'), '주운 물건은 등록해 주세요.'),
          h('div', {className:'hero-actions'}, button('＋ 물건을 주웠어요', () => report('발견')), button('물건을 잃어버렸어요 ↗', () => report('분실'), 'button secondary'))),
          h('div', {className:'hero-art', 'aria-hidden':true}, h('span', {className:'orbit orbit-one'}), h('span', {className:'orbit orbit-two'}), h('div', {className:'floating-card float-one'}, '🔑', h('small', null, '여기 있었네요!')), h('div', {className:'floating-card float-two'}, '🎧'), h('div', {className:'round-mark'}, '↗'), h('div', {className:'art-caption'}, 'LOST. FOUND. CONNECTED.'))),
        h('section', {className:'search-area', 'aria-label':'분실물 검색'},
          h('div', {className:'search-input'},
            h('span', {'aria-hidden':true}, '⌕'),
            h('input', {value:query, maxLength:100, onChange:e => setQuery(e.target.value), placeholder:'어떤 물건을 찾고 있나요? 이름, 색상, 장소로 검색', 'aria-label':'물품 검색'}),
            query && button('지우기', () => setQuery(''), 'text-button')),
          h('div', {className:'location-filter-box'},
            h('div', {className:'filter-header'},
              h('div', {className:'filter-title-wrap'},
                h('span', {className:'filter-label'}, '장소별로 찾아보기'),
                building !== '전체' && h('span', {className:'active-location-badge'}, '선택됨: ' + building)),
              h('div', {className:'filter-controls'},
                building !== '전체' && button('초기화', () => setBuilding('전체'), 'text-button small-reset'),
                button(showAllLocations ? '접기 ▲' : `전체 장소 보기 (${buildings.length - 1}) ▼`, () => setShowAllLocations(prev => !prev), 'toggle-locations-btn', {'aria-expanded':showAllLocations}))),
            !showAllLocations
              ? h('div', {className:'chips featured-chips'},
                  ...(featuredBuildings.includes(building) ? featuredBuildings : ['전체', building, ...featuredBuildings.slice(1)]).map(b =>
                    button((building === b ? '✓ ' : '') + b, () => setBuilding(b), 'chip ' + (building === b ? 'selected' : ''), {key:b, 'aria-pressed':building === b})))
              : h('div', {className:'location-groups'},
                  ...locationGroups.map(group =>
                    h('div', {key:group.label, className:'location-group'},
                      h('span', {className:'group-name'}, group.label),
                      h('div', {className:'chips'},
                        ...group.places.map(b =>
                          button((building === b ? '✓ ' : '') + b, () => setBuilding(b), 'chip ' + (building === b ? 'selected' : ''), {key:b, 'aria-pressed':building === b})))))))),
        h('section', {className:'feed'}, h('div', {className:'section-heading'},
          h('div', null, h('span', {className:'eyebrow'}, 'ON CAMPUS'), h('h2', null, '캠퍼스 분실물 ', h('span', {className:'count'}, loading ? '…' : items.length + (hasMore ? '+' : '')))),
          h('div', {className:'feed-filters'},
            h('select', {value:kind, onChange:e => setKind(e.target.value), 'aria-label':'신고 유형'}, ...['전체','발견','분실'].map(k => h('option', {key:k, value:k}, k === '전체' ? '모든 신고' : k + ' 신고'))), statusFilter())),
          h('p', {className:'muted'}, '캠퍼스에서 등록한 분실·습득 신고를 최신순으로 보여 드려요.'), loadingView, errorView,
          !loading && !error && (items.length ? cards(items) : h('div', {className:'empty'}, '아직 등록된 물품이 없거나 검색 결과가 없어요.', h('p', null, '다른 검색어나 장소를 선택하거나 새 신고를 등록해 보세요.'), button('필터 초기화', () => {setQuery(''); setBuilding('전체'); setKind('전체'); setStatus('');}, 'button secondary'))), moreView)),
      page === 'report' && h(ReportForm, {key:editing?.id || 'new', item:editing, kind:reportKind, setKind:setReportKind,
        onBack:() => {if (editing) {setPage(editing.is_mine ? 'mine' : 'admin'); setSelected(editing); setEditing(null);} else navigate('home');}, notify:setMessage, onBusy:setBusy,
        onSaved:saved => {setPage(editing && !editing.is_mine ? 'admin' : 'mine'); setRevision(x => x + 1); if (editing) setSelected(present(saved)); setEditing(null);
          setMessage(editing ? '수정 내용을 저장했습니다.' : '등록했습니다. 내 정보에서 등록한 물품을 확인할 수 있어요.'); window.scrollTo({top:0});}}),
      page === 'mine' && h('section', {className:'mine'}, h('div', {className:'eyebrow'}, 'MY CAMPUS'), h('h1', null, '내 정보'),
        h('div', {className:'profile'}, h('span', {className:'avatar'}, '나'), h('div', null, h('h2', null, account?.display_name + '님의 등록 물품'), h('p', null, '같은 계정으로 로그인하면 다른 기기에서도 내 신고를 관리할 수 있어요.'))),
        h('p', {className:'field-hint'}, '이전 브라우저에서 등록한 신고가 있다면 직접 가져올 수 있습니다. 이름만 같은 신고는 가져오지 않습니다.'), button('이 브라우저의 이전 신고 가져오기', importLegacy, 'button secondary'),
        h('div', {className:'my-filter'}, h('span', {className:'muted'}, '처리 상태로 보기'), statusFilter()),
        loadingView, errorView, !loading && !error && ['발견','분실'].map(k => h('section', {key:k, className:'my-section'}, h('h2', null, k === '발견' ? '내가 발견한 물품' : '내가 찾는 물품'),
          items.some(item => item.kind === k) ? cards(items.filter(item => item.kind === k)) : h('div', {className:'empty'}, status ? '선택한 상태에 해당하는 물품이 없어요.' : '아직 등록한 물품이 없어요.', h('div', null,
            status ? button('전체 상태 보기', () => setStatus(''), 'button secondary') : button(k + ' 신고하기', () => report(k), 'button secondary'))))), moreView),
      page === 'admin' && account?.role === 'admin' && h('section', {className:'mine'}, h('h1', null, '관리자'), h(AdminAccounts, {onBusy:setBusy,notify:setMessage}), h('h2', null, '신고 관리'), h('p', null, '신고 상세에서 본문 수정·처리 상태 변경·삭제를 할 수 있습니다.'), loadingView, errorView, cards(items), moreView),
      h('footer', null, h('strong', null, '찾았숭'), h('span', null, '주운 물건을 등록해 주인을 찾아주세요.'), h('a', {href:'/ownership-demo'}, '소유 확인 데모'), h('small', null, '숭실대학교 캠퍼스 분실물 서비스'))),
    h('div', {className:'mobile-nav'}, button('⌂ 홈', () => navigate('home'), 'nav ' + (page === 'home' ? 'active' : ''), {disabled:busy}), button('＋ 신고', () => report('발견'), 'nav', {disabled:busy}), button('○ 내 정보', () => navigate('mine'), 'nav ' + (page === 'mine' ? 'active' : ''), {disabled:busy})),
    selected && h(Detail, {key:selected.id, item:selected, onClose:() => setSelected(null), notify:setMessage, onBusy:setBusy, onEdit:editItem,
      onUpdated:saved => {setSelected(present(saved)); setRevision(x => x + 1);},
      onDeleted:() => {setSelected(null); setRevision(x => x + 1); setMessage('등록한 물품을 삭제했습니다.');}}));
}

class AppErrorBoundary extends React.Component {
  constructor(props) {super(props); this.state = {failed:false};}
  static getDerivedStateFromError() {return {failed:true};}
  render() {return this.state.failed ? h('main', null, h('div', {className:'empty', role:'alert'}, '화면을 표시하지 못했습니다. 페이지를 새로고침해 주세요.', h('div', null, button('새로고침', () => window.location.reload())))) : this.props.children;}
}
function mountApp() {
  const auth = window.CampusAuth;
  const view = auth ? new URLSearchParams(location.search).get('view') : null;
  if (auth && ['mine','report','admin'].includes(view) && !auth.user) {auth.login(); return;}
  ReactDOM.createRoot(document.getElementById('root')).render(h(AppErrorBoundary, null, h(App)));
}
if (window.CampusAuth) window.CampusAuth.ready.then(mountApp).catch(() => {document.getElementById('root').textContent = '로그인 정보를 확인하지 못했습니다. 새로고침해 주세요.';});
else mountApp();

