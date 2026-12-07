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
  headers.set('X-Owner-Token', identity);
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
  const building = buildings.slice(1).find(b => item.location === b || item.location.startsWith(b + ' '));
  return {...item, building:building || '기타',
    place:building ? item.location.slice(building.length).trim() : item.location,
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

function mapValidationError(fields, original = null) {
  if (fields.latitude == null && fields.longitude == null) {
    return !original || original.latitude != null || original.longitude != null ? '신고할 캠퍼스 내 위치를 지도에서 선택해 주세요.' : '';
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
    contact:item?.contact || '', author:item?.author || '테스트 사용자',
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
    report_type:kind === '분실' ? 'lost' : 'found', status:original?.status || 'open',
    latitude:fields.latitude ?? null, longitude:fields.longitude ?? null,
  };
}

function ItemCard({item, onOpen}) {
  return h('button', {type:'button', className:'item-card', onClick:() => onOpen(item.id)},
    h('div', {className:'item-image'}, item.image ? h('img', {src:item.image, alt:item.title, loading:'lazy'}) : h('span', {'aria-hidden':true}, item.icon),
      h('span', {className:'status ' + (item.status === 'resolved' ? 'resolved' : item.kind === '분실' ? 'lost' : '')}, item.status === 'resolved' ? '해결 완료' : item.kind === '발견' ? '보관 중' : '찾고 있어요')),
    h('div', {className:'card-copy'}, h('small', null, item.building), h('h3', null, item.title), h('p', null, item.place || item.location),
      h('div', {className:'tags'}, ...item.keywords.slice(0, 3).map((keyword, i) => h('span', {key:i}, '#' + keyword))),
      h('div', {className:'card-bottom'}, h('span', null, item.dateLabel + ' ' + item.date), h('span', null, item.is_mine ? '내 등록' : item.author))));
}

function ReportForm({kind, setKind, onBack, onSaved, notify, onBusy, item = null}) {
  const [fields, setFields] = useState(() => initialReportFields(item));
  const [verification, setVerification] = useState({profile_id:'',answers:{}});
  const [file, setFile] = useState(null);
  const [preview, setPreview] = useState('');
  const [cameraOpen, setCameraOpen] = useState(false);
  const [photoSource, setPhotoSource] = useState('');
  const [imagePath, setImagePath] = useState(item?.image_path || null);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const selectedLocation = window.CampusLocations.classify(fields);
  const outside = selectedLocation?.kind === 'outside';
  const fileInput = useRef(null);
  const captureInput = useRef(null);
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
      setFields(prev => ({...prev,
        title:prev.title.trim() || result.title, category:prev.category.trim() || result.category,
        color:prev.color.trim() || result.color || '', material:prev.material.trim() || result.material || '',
        description:prev.description.trim() || result.description || '',
        keywords:[...new Set([...prev.keywords.split(',').map(x => x.trim()).filter(Boolean), ...result.keywords])].slice(0,20).join(', '),
      }));
      notify('사진의 특징을 불러왔습니다. 내용을 확인하고 수정한 뒤 등록해 주세요.');
    } catch (error) { notify(error.message + ' 직접 특징을 입력해서 등록할 수도 있습니다.'); }
    finally { setPending(''); }
  }
  async function submit(event) {
    event.preventDefault();
    if (busy) return;
    const locationError = mapValidationError(fields, item);
    if (locationError) {setError(locationError); return;}
    const keywords = [...new Set(fields.keywords.split(',').map(x => x.trim()).filter(Boolean))];
    if (keywords.length > 20 || keywords.some(x => x.length > 50)) {
      setError('키워드는 각 50자 이내로 최대 20개까지 입력해 주세요.'); return;
    }
    const required = item ? ['title','category','author'] : ['title','category','place','author','contact'];
    if (required.some(name => !fields[name].trim())) {
      setError(item ? '물품 이름, 종류와 작성자를 입력해 주세요.' : '물품 이름, 종류, 위치, 작성자와 연락처를 입력해 주세요.'); return;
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
      if (!item && kind === '발견' && verification.profile_id) payload.verification = verification;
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
            disabled:fields.latitude != null && !outside, onChange:e => setFields(prev => ({...prev, building:e.target.value}))}, ...buildings.slice(1).map(b => h('option', {key:b, value:b}, b)))),
        h('p', {className:'field-hint'}, '지도 위치를 선택하면 건물 이름 또는 운동장·중앙 광장·길이 자동으로 입력됩니다.'),
        field('상세 위치' + (item ? '' : ' *'), 'place', 'text', {required:!item, maxLength:item ? 200 : 120, placeholder:'예: 2층 휴게 공간 테이블'}),
        h(window.CampusMap, {value:fields, disabled:Boolean(busy), required:!item || item.latitude != null || item.longitude != null,
          onChange:point => {setFields(prev => applyMapPoint(prev, point)); setError('');}}),
        h('div', {className:'form-row'}, field('색상', 'color', 'text', {maxLength:50, placeholder:'예: 검정'}), field('재질', 'material', 'text', {maxLength:100, placeholder:'예: 가죽'})),
        field('키워드', 'keywords', 'text', {maxLength:1000, placeholder:'색상, 재질, 특징 (쉼표로 구분)'}),
        h('label', {className:'field'}, '기타 설명', h('textarea', {name:'description', value:fields.description, onChange:e => setFields(prev => ({...prev, description:e.target.value})), rows:4, maxLength:3000, placeholder:'공개 가능한 특징이나 보관 장소를 적어 주세요.'})),
        h('div', {className:'form-row'}, field('작성자 *', 'author', 'text', {required:true, maxLength:50}), field('연락처' + (item ? '' : ' *'), 'contact', 'text', {required:!item, maxLength:200, placeholder:'연락 가능한 이메일 등'})),
        h('p', {className:'muted'}, '연락처는 물품 상세 화면에 표시됩니다. 공개 가능한 연락용 이메일 등을 입력해 주세요.'),
        !item && kind === '발견' && window.OwnershipUI && h(window.OwnershipUI.Editor, {value:verification, onChange:setVerification, disabled:Boolean(busy)}),
        item && kind === '발견' && h('p', {className:'field-hint'}, h('a', {href:'/ownership-check?item_id='+item.id+'&mode=settings'}, '소유 확인용 비공개 특징은 별도 설정 화면에서 변경합니다.')),
        error && h('div', {className:'info-box error-box', role:'alert'}, error),
        h('button', {type:'submit', className:'button full', disabled:Boolean(busy) || outside}, outside ? '캠퍼스 외부 · 등록 불가' : busy === 'save' ? '저장 중…' : item ? '수정 내용 저장' : '등록하기 ↗'))));
}

function Detail({item, onClose, onDeleted, onEdit, onUpdated, onBusy, notify}) {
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
      h('div', {className:'detail-image'}, item.image ? h('img', {src:item.image, alt:item.title}) : h('span', {'aria-hidden':true}, item.icon)),
      h('div', {className:'detail-copy'}, h('span', {className:'eyebrow'}, item.kind + ' 신고 · ' + (item.is_mine ? '내 등록' : item.author)),
        h('h2', {id:'detail-title'}, item.title),
        h('span', {className:'report-status ' + item.status, role:'status'}, item.status === 'resolved' ? '해결 완료' : '진행 중'),
        h('dl', null, ...[
          ['장소', item.location], [item.dateLabel, item.date], ['종류', item.category],
          ['특징', item.keywords.join(', ') || '미입력'], ['설명', item.description || '미입력'],
          ['작성자', item.author], ['연락처', item.contact || '등록된 연락처가 없습니다.'],
        ].map(([term, value]) => h('div', {key:term}, h('dt', null, term), h('dd', null, value)))),
        h(window.CampusMap, {key:item.id, value:item, readOnly:true}),
        h('div', {className:'info-box'}, '연락처로 문의하고, 공개되지 않은 물품 특징을 확인한 뒤 인계해 주세요.'),
        item.kind === '발견' && (item.is_mine ? h('p', null, h('a', {className:'button secondary', href:'/ownership-check?item_id='+item.id+'&mode=settings'}, '소유 확인용 특징 설정')) :
          item.ownership_check_available && h('p', null, h('a', {className:'button', href:'/ownership-check?item_id='+item.id}, '내 물건인지 1차 검증하기'))),
        error && h('div', {className:'info-box error-box', role:'alert'}, error),
        item.is_mine && !confirmDelete && h('div', {className:'dialog-actions'},
          button('신고 수정', () => onEdit(item), 'button secondary', {disabled:busy}),
          button(busy ? '처리 중…' : item.status === 'resolved' ? '진행 중으로 되돌리기' : '해결 완료로 표시', changeStatus, 'button', {disabled:busy})),
        item.is_mine && (confirmDelete ? h('div', null,
          h('p', {className:'muted'}, '이 신고를 삭제할까요? 삭제한 신고는 목록에서 사라집니다.'),
          h('div', {className:'dialog-actions'}, button(busy ? '삭제 중…' : '삭제 확인', remove, 'button danger', {disabled:busy}), button('취소', () => setConfirmDelete(false), 'button secondary', {disabled:busy}))) :
          button('내 등록 삭제', () => setConfirmDelete(true), 'button danger', {disabled:busy})))));
}

function ReportFeed({type, title, query, building, revision, onOpen}) {
  const [status, setStatus] = useState('');
  const [rows, setRows] = useState([]);
  const [offset, setOffset] = useState(0);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [request, setRequest] = useState(0);
  const controllerRef = useRef(null);
  const filtersKey = JSON.stringify([type, query, building, status, revision]);
  const [loadedKey, setLoadedKey] = useState(null);
  async function fetchPage(start, controller) {
    const params = new URLSearchParams({report_type:type, offset:String(start), limit:'20'});
    if (query.trim()) params.set('keyword', query.trim());
    if (building !== '전체') params.set('location', building);
    if (status) params.set('status', status);
    try {
      const result = await api('/api/items?' + params, {signal:controller.signal});
      if (controller.signal.aborted) return;
      setRows(prev => start ? [...prev, ...result.map(present).filter(x => !prev.some(y => y.id === x.id))] : result.map(present));
      setOffset(start + result.length);
      setHasMore(result.length === 20);
    } catch (err) {
      if (!controller.signal.aborted) setError(err.message);
    } finally {
      if (!controller.signal.aborted) setLoading(false);
    }
  }
  useEffect(() => {
    const controller = new AbortController();
    controllerRef.current = controller;
    setLoadedKey(filtersKey); setRows([]); setOffset(0); setHasMore(false); setError(''); setLoading(true);
    const timer = setTimeout(() => fetchPage(0, controller), query.trim() ? 250 : 0);
    return () => {clearTimeout(timer); controller.abort();};
  }, [filtersKey, request]);
  function loadMore() {
    if (loading || filtersKey !== loadedKey || !hasMore) return;
    setLoading(true); setError(''); fetchPage(offset, controllerRef.current);
  }
  const heading = 'report-list-' + type;
  const pending = filtersKey !== loadedKey;
  return h('section', {className:'report-list-section', 'aria-labelledby':heading, 'aria-busy':pending || loading},
    h('div', {className:'section-heading'}, h('h3', {id:heading}, title),
      h('div', {className:'feed-filters'}, h('select', {value:status, onChange:e => setStatus(e.target.value), 'aria-label':title + ' 처리 상태'},
        h('option', {value:''}, '전체 상태'), h('option', {value:'open'}, '진행 중'), h('option', {value:'resolved'}, '해결 완료')))),
    !pending && rows.length > 0 && h('div', {className:'grid'}, ...rows.map(item => h(ItemCard, {key:item.id, item, onOpen}))),
    (pending || loading) && h('p', {className:'loading-text', role:'status'}, '신고를 불러오고 있어요…'),
    !pending && !loading && error && h('div', {className:'empty error-box', role:'alert'}, error,
      button('다시 불러오기', () => offset ? loadMore() : setRequest(n => n + 1), 'button secondary')),
    !pending && !loading && !error && !rows.length && h('p', {className:'muted'}, '조건에 맞는 ' + title + '가 없어요.'),
    !pending && !loading && !error && hasMore && h('div', {className:'load-more'}, button(title + ' 더 불러오기', loadMore, 'button secondary')));
}

function App() {
  const [page, setPage] = useState('home'), [query, setQuery] = useState(''), [building, setBuilding] = useState('전체');
  const [showAllLocations, setShowAllLocations] = useState(false);
  const [status, setStatus] = useState(''), [editing, setEditing] = useState(null);
  const [items, setItems] = useState([]), [loading, setLoading] = useState(true), [moreBusy, setMoreBusy] = useState(false), [hasMore, setHasMore] = useState(false);
  const [error, setError] = useState(''), [message, setMessage] = useState(''), [selected, setSelected] = useState(null), [reportKind, setReportKind] = useState('발견');
  const [revision, setRevision] = useState(0), [busy, setBusy] = useState(false);
  const listAbort = useRef(null);
  const viewVersion = useRef(0);
  function params(offset = 0) {
    const value = new URLSearchParams({offset:String(offset), limit:'20'});
    if (status) value.set('status', status);
    value.set('mine', 'true');
    return value;
  }
  useEffect(() => {
    if (page !== 'mine') return;
    const controller = new AbortController();
    listAbort.current = controller; viewVersion.current += 1;
    setLoading(true); setMoreBusy(false); setError(''); setItems([]); setHasMore(false);
    const timer = setTimeout(async () => {
      try {
        const result = await api('/api/items?' + params(), {signal:controller.signal});
        if (!controller.signal.aborted) {setItems(result.map(present)); setHasMore(result.length === 20);}
      } catch (err) {if (!controller.signal.aborted) setError(err.message);}
      finally {if (!controller.signal.aborted) setLoading(false);}
    }, 0);
    return () => {clearTimeout(timer); controller.abort();};
  }, [page, status, revision]);
  async function loadMore() {
    if (moreBusy || loading) return;
    const version = viewVersion.current;
    setMoreBusy(true);
    try {
      const result = await api('/api/items?' + params(items.length), {signal:listAbort.current.signal});
      if (version === viewVersion.current) {setItems(prev => [...prev, ...result.map(present).filter(x => !prev.some(y => y.id === x.id))]); setHasMore(result.length === 20);}
    } catch (err) {if (err.name !== 'AbortError' && version === viewVersion.current) setMessage(err.message);}
    finally {if (version === viewVersion.current) setMoreBusy(false);}
  }
  function navigate(next) {if (!busy) {setPage(next); setSelected(null); setEditing(null); setMessage(''); window.scrollTo({top:0});}}
  function report(type) {if (!busy) {setReportKind(type); navigate('report');}}
  async function openItem(id) {
    try {setSelected(present(await api('/api/items/' + id)));}
    catch (err) {setMessage(err.message);}
  }
  function editItem(item) {
    if (busy || !item.is_mine) return;
    setEditing(item); setReportKind(item.report_type === 'lost' ? '분실' : '발견');
    setSelected(null); setPage('report'); setMessage(''); window.scrollTo({top:0});
  }
  function statusFilter() {
    return h('select', {value:status, onChange:e => setStatus(e.target.value), 'aria-label':'처리 상태'},
      h('option', {value:''}, '전체 상태'), h('option', {value:'open'}, '진행 중'), h('option', {value:'resolved'}, '해결 완료'));
  }
  function cards(values) {return h('div', {className:'grid'}, ...values.map(item => h(ItemCard, {key:item.id, item, onOpen:openItem})));}
  const loadingView = loading && h('div', {className:'loading-text', role:'status'}, '물품을 불러오고 있어요…');
  const errorView = error && h('div', {className:'empty error-box', role:'alert'}, error, h('div', null, button('다시 불러오기', () => setRevision(x => x + 1), 'button secondary')));
  const moreView = !loading && !error && hasMore && h('div', {className:'load-more'}, button(moreBusy ? '불러오는 중…' : '더 불러오기', loadMore, 'button secondary', {disabled:moreBusy}));
  return h(React.Fragment, null,
    h('header', {className:'topbar'}, h('div', {className:'bar-inner'},
      button(h(React.Fragment, null, h('span', {className:'brand-icon'}, '↗'), '찾았숭'), () => navigate('home'), 'brand', {disabled:busy}),
      h('nav', {'aria-label':'주 메뉴'}, button('분실물 찾기', () => navigate('home'), 'nav ' + (page === 'home' ? 'active' : ''), {disabled:busy}), button('내 정보', () => navigate('mine'), 'nav ' + (page === 'mine' ? 'active' : ''), {disabled:busy}), h('a', {href:'/ownership-demo', className:'nav', style:{textDecoration:'none'}}, '소유 확인 데모')),
      h('span', {className:'demo-label connection-label'}, '우리 캠퍼스의 연결'))),
    h('main', null,
      message && h('div', {className:'notice', role:'status'}, h('span', null, message), button('닫기', () => setMessage(''), 'text-button')),
      page === 'home' && h(React.Fragment, null,
        h('section', {className:'hero'}, h('div', {className:'hero-copy'}, h('div', {className:'eyebrow'}, 'CAMPUS LOST & FOUND'),
          h('h1', null, '잃어버린 물건을', h('br'), '캠퍼스에서 찾아보세요'), h('p', null, '분실물 게시글을 확인하고, 주운 물건은 등록해 주세요.')),
          h('div', {role:'group', 'aria-label':'물건 신고', style:{display:'grid', alignContent:'center', gap:'14px', minWidth:0, padding:'clamp(0px, 2vw, 24px)'}},
            button('물건을 주웠어요', () => report('발견'), 'button', {style:{width:'100%', minHeight:'76px', fontSize:'clamp(1rem, 2vw, 1.35rem)', whiteSpace:'normal'}}),
            button('물건을 잃어버렸어요', () => report('분실'), 'button secondary', {style:{width:'100%', minHeight:'76px', fontSize:'clamp(1rem, 2vw, 1.35rem)', whiteSpace:'normal'}}))),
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
          h('div', null, h('span', {className:'eyebrow'}, 'ON CAMPUS'), h('h2', null, '캠퍼스 분실물'))),
          h(ReportFeed, {type:'found', title:'발견 신고', query, building, revision, onOpen:openItem}),
          h(ReportFeed, {type:'lost', title:'분실 신고', query, building, revision, onOpen:openItem}))),
      page === 'report' && h(ReportForm, {key:editing?.id || 'new', item:editing, kind:reportKind, setKind:setReportKind,
        onBack:() => {if (editing) {setPage('mine'); setSelected(editing); setEditing(null);} else navigate('home');}, notify:setMessage, onBusy:setBusy,
        onSaved:saved => {setPage('mine'); setRevision(x => x + 1); if (editing) setSelected(present(saved)); setEditing(null);
          setMessage(editing ? '수정 내용을 저장했습니다.' : '등록했습니다. 내 정보에서 등록한 물품을 확인할 수 있어요.'); window.scrollTo({top:0});}}),
      page === 'mine' && h('section', {className:'mine'}, h('div', {className:'eyebrow'}, 'MY CAMPUS'), h('h1', null, '내 정보'),
        h('div', {className:'profile'}, h('span', {className:'avatar'}, '나'), h('div', null, h('h2', null, '내 등록 물품'), h('p', null, '이 브라우저에서 등록한 물품입니다. 브라우저 저장 정보를 지우면 내 등록을 구분할 수 없어요.'))),
        h('div', {className:'my-filter'}, h('span', {className:'muted'}, '처리 상태로 보기'), statusFilter()),
        loadingView, errorView, !loading && !error && ['발견','분실'].map(k => h('section', {key:k, className:'my-section'}, h('h2', null, k === '발견' ? '내가 발견한 물품' : '내가 찾는 물품'),
          items.some(item => item.kind === k) ? cards(items.filter(item => item.kind === k)) : h('div', {className:'empty'}, status ? '선택한 상태에 해당하는 물품이 없어요.' : '아직 등록한 물품이 없어요.', h('div', null,
            status ? button('전체 상태 보기', () => setStatus(''), 'button secondary') : button(k + ' 신고하기', () => report(k), 'button secondary'))))), moreView),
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
ReactDOM.createRoot(document.getElementById('root')).render(h(AppErrorBoundary, null, h(App)));
