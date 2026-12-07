const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const {join} = require('node:path');
const {test, before} = require('node:test');
const vm = require('node:vm');

// Run pure request-building functions with no browser, network, or API key.
const context = vm.createContext({
  React:{createElement:() => ({}), useState(){}, useEffect(){}, useRef(){}, Component:class {}},
  ReactDOM:{createRoot:() => ({render(){}})},
  localStorage:{getItem:() => 'a'.repeat(64)}, document:{getElementById:() => ({})},
  window:{}, fetch:async () => ({ok:true, json:async () => JSON.parse(readFileSync(join(__dirname, '../resources/soongsil-campus.geojson'), 'utf8'))}),
});
vm.runInContext(readFileSync(join(__dirname, '../static/js/campus-locations.js'), 'utf8'), context);
before(async () => {await context.window.CampusLocations.load();});
vm.runInContext(readFileSync(join(__dirname, '../static/js/app.js'), 'utf8'), context);
const plain = value => JSON.parse(JSON.stringify(value));
const original = {
  id:9, title:'원래 지갑', category:'지갑', location:'중앙도서관 2층',
  color:'검정', material:'가죽', keywords:['검정','가죽'], description:'원래 설명',
  image_path:'/static/uploads/123.png', author:'사용자', contact:'test@example.com',
  event_date:'2026-11-16', created_at:'2026-11-17T00:00:00Z', report_type:'found',
  status:'resolved', latitude:0, longitude:126.9,
};

test('editing preserves content and leaves status to the dedicated update', () => {
  const fields = context.initialReportFields(original);
  fields.title = '수정한 지갑';
  const result = plain(context.reportPayload(fields, original.image_path, '발견', original));
  const expected = {...original, title:'수정한 지갑'};
  delete expected.id; delete expected.created_at;
  delete expected.status;
  assert.deepEqual(result, expected);
});

test('editing a report with an unrecognized location does not inject 기타', () => {
  const item = {...original, location:'교외 버스 정류장'};
  const fields = context.initialReportFields(item);
  fields.description = '새 설명';
  assert.equal(context.reportPayload(fields, item.image_path, '발견', item).location, item.location);
  fields.building = '형남공학관'; fields.place = '3층 복도';
  assert.equal(context.reportPayload(fields, item.image_path, '발견', item).location, '형남공학관 3층 복도');
});

test('editing does not invent a missing event date or contact', () => {
  const item = {...original, event_date:null, contact:null};
  const fields = context.initialReportFields(item);
  assert.equal(fields.date, '');
  const result = context.reportPayload(fields, item.image_path, '발견', item);
  assert.equal(result.event_date, null);
  assert.equal(result.contact, null);
});

test('replacing or removing a photo only changes the requested image reference', () => {
  const fields = context.initialReportFields(original);
  const unchanged = plain(context.reportPayload(fields, original.image_path, '발견', original));
  const replaced = plain(context.reportPayload(fields, '/static/uploads/new.png', '발견', original));
  assert.deepEqual(replaced, {...unchanged, image_path:'/static/uploads/new.png'});
  assert.equal(context.reportPayload(fields, null, '발견', original).image_path, null);
});

test('creating a new report starts open without inherited coordinates', () => {
  const fields = context.initialReportFields();
  Object.assign(fields, {title:'우산', category:'우산', place:'1층', contact:'test@example.com', keywords:'파랑, 파랑, 접이식'});
  const result = plain(context.reportPayload(fields, null, '분실'));
  assert.equal(result.status, 'open');
  assert.equal(result.report_type, 'lost');
  assert.equal(result.latitude, null);
  assert.equal(result.longitude, null);
  assert.deepEqual(result.keywords, ['파랑','접이식']);
});

test('new map selection is included in the report request without changing location text', () => {
  const fields = context.initialReportFields();
  Object.assign(fields, {latitude:37.4966, longitude:126.9544, place:'2층 휴게 공간'});
  const result = context.reportPayload(fields, null, '발견');
  assert.equal(result.latitude, 37.4966);
  assert.equal(result.longitude, 126.9544);
  assert.equal(result.location, '학생회관 2층 휴게 공간');
});

test('editing a map point replaces both coordinates and clearing it does not restore the original', () => {
  const fields = context.initialReportFields(original);
  fields.latitude = 37.496; fields.longitude = 126.955;
  const moved = context.reportPayload(fields, original.image_path, '발견', original);
  assert.equal(moved.latitude, fields.latitude);
  assert.equal(moved.longitude, fields.longitude);
  fields.latitude = null; fields.longitude = null;
  const cleared = context.reportPayload(fields, original.image_path, '발견', original);
  assert.equal(cleared.latitude, null);
  assert.equal(cleared.longitude, null);
  assert.equal(cleared.location, original.location);
});

test('map choice fills the exact building or outdoor label without changing detail text', () => {
  const fields = context.initialReportFields();
  fields.place = '1층 안내 데스크';
  for (const point of [{latitude:37.4962342,longitude:126.9585774,label:'중앙도서관'},
    {latitude:37.49731,longitude:126.95609,label:'운동장'},
    {latitude:37.49644,longitude:126.9574,label:'중앙 광장'},
    {latitude:37.496,longitude:126.957,label:'길'}]) {
    const selected = context.applyMapPoint(fields,point);
    assert.equal(selected.building,point.label);
    assert.equal(selected.place,fields.place);
    assert.equal(context.mapValidationError(selected),'');
  }
});

test('form blocks outside or missing coordinates and permits unmapped legacy edits', () => {
  const fields = context.initialReportFields();
  assert.match(context.mapValidationError(fields), /지도에서 선택/);
  assert.match(context.mapValidationError({...fields,latitude:37.5,longitude:126.95}), /캠퍼스 외부/);
  assert.equal(context.mapValidationError(fields,{latitude:null,longitude:null}),'');
  assert.match(context.mapValidationError(fields,original), /지도에서 선택/);
});

test('lost report accepts expected location after removing a GPS point', () => {
  let fields = context.initialReportFields();
  fields = context.applyMapPoint(fields,{latitude:37.4962342,longitude:126.9585774});
  fields = context.applyMapPoint(fields,null);
  fields = context.applyReportBuilding(fields,'형남공학관');
  fields.place = '3층 복도';
  assert.equal(context.mapValidationError(fields,null,'분실'),'');
  const payload = context.reportPayload(fields,null,'분실');
  assert.equal(payload.location,'형남공학관 3층 복도');
  assert.equal(payload.latitude,null);
  assert.equal(payload.longitude,null);
  assert.match(context.mapValidationError(fields,null,'발견'),/지도에서 선택/);
});

test('changing expected building clears the old point and preserves details', () => {
  const fields = {...context.initialReportFields(), place:'3층 복도'};
  const located = context.applyMapPoint(fields,{latitude:37.4962342,longitude:126.9585774});
  const changed = context.applyReportBuilding(located,'형남공학관');
  assert.equal(changed.latitude,null);
  assert.equal(changed.longitude,null);
  assert.equal(changed.place,'3층 복도');
  assert.equal(changed.building,'형남공학관');
  assert.equal(context.applyReportBuilding(located,located.building),located);
  assert.equal(context.mapValidationError(changed,null,'분실'),'');
});

test('lost edits allow coordinate removal, but switching to found requires a campus point', () => {
  const lost = {...original, report_type:'lost'};
  const fields = {...context.initialReportFields(lost), latitude:null, longitude:null};
  assert.equal(context.mapValidationError(fields,lost,'분실'),'');
  assert.match(context.mapValidationError(fields,lost,'발견'),/지도에서 선택/);
  assert.match(context.mapValidationError({...fields,latitude:37.5,longitude:126.95},lost,'분실'),/캠퍼스 외부/);
  assert.equal(context.mapCoordinatesRequired('분실',lost),false);
  assert.equal(context.mapCoordinatesRequired('발견',{...lost,latitude:null,longitude:null}),true);
});

for (const removePoint of [false,true]) {
  test(`lost form submits a manually chosen place after GPS (remove point: ${removePoint})`, async () => {
    const slots = [], requests = [], saved = [];
    let index = 0;
    const mapType = function Map() {};
    const formContext = vm.createContext({
      React:{
        createElement:(type,props,...children) => ({type,props:props || {},children}),
        useState(initial) {
          const slot = index++;
          if (!(slot in slots)) slots[slot] = typeof initial === 'function' ? initial() : initial;
          return [slots[slot],next => {slots[slot] = typeof next === 'function' ? next(slots[slot]) : next;}];
        },
        useEffect(){}, useRef:() => ({current:null}), Component:class {},
      },
      ReactDOM:{createRoot:() => ({render(){}})}, Headers,
      localStorage:{getItem:() => 'a'.repeat(64)}, document:{getElementById:() => ({})},
      window:{CampusMap:mapType},
      fetch:async (path,options) => {
        if (path === '/api/campus') return {ok:true,json:async () => JSON.parse(readFileSync(join(__dirname,'../resources/soongsil-campus.geojson'),'utf8'))};
        requests.push({path,options});
        return {ok:true,status:201,json:async () => ({id:12,...JSON.parse(options.body)})};
      },
    });
    vm.runInContext(readFileSync(join(__dirname,'../static/js/campus-locations.js'),'utf8'),formContext);
    await formContext.window.CampusLocations.load();
    vm.runInContext(readFileSync(join(__dirname,'../static/js/app.js'),'utf8'),formContext);
    function render() {
      index = 0;
      const tree = formContext.ReportForm({kind:'분실',setKind(){},onBack(){},onSaved:item => saved.push(item),notify(){},onBusy(){}});
      function nodes(node) {
        return !node || typeof node !== 'object' ? [] : [node,...(node.children || []).flat(Infinity).flatMap(nodes)];
      }
      return nodes(tree);
    }
    let nodes = render();
    nodes.find(node => node.type === mapType).props.onChange({latitude:37.4962342,longitude:126.9585774});
    nodes = render();
    assert.equal(nodes.find(node => node.type === 'select').props.disabled,false);
    assert.equal(nodes.find(node => node.type === mapType).props.required,false);
    if (removePoint) {
      nodes.find(node => node.type === mapType).props.onChange(null);
      nodes = render();
    }
    nodes.find(node => node.type === 'select').props.onChange({target:{value:'형남공학관'}});
    for (const [name,value] of Object.entries({title:'우산',category:'우산',place:'3층 복도',contact:'qa@example.com'})) {
      render().find(node => node.type === 'input' && node.props.name === name).props.onChange({target:{value}});
    }
    await render().find(node => node.type === 'form').props.onSubmit({preventDefault(){}});
    assert.equal(requests.length,1);
    assert.equal(requests[0].path,'/api/items');
    const payload = JSON.parse(requests[0].options.body);
    assert.equal(payload.location,'형남공학관 3층 복도');
    assert.equal(payload.report_type,'lost');
    assert.equal(payload.latitude,null);
    assert.equal(payload.longitude,null);
    assert.equal(saved.length,1);
  });
}
