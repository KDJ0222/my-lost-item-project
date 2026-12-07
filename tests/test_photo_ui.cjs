const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
const {test}=require('node:test');
const vm=require('node:vm');

const context=vm.createContext({
  React:{createElement:(type,props,...children)=>({type,props:props||{},children}),
    useState:value=>[typeof value==='function'?value():value,()=>{}],useEffect(){},useRef:()=>({current:null}),Component:class {}},
  ReactDOM:{createRoot:()=>({render(){}})},window:{},document:{getElementById:()=>({})},localStorage:{getItem:()=>'a'.repeat(64)},
});
vm.runInContext(readFileSync('static/js/app.js','utf8'),context);
function nodes(value){return !value||typeof value!=='object'?[]:[value,...value.children.flat(Infinity).flatMap(nodes)];}
const base={id:1,title:'검증 물품',category:'이어폰',location:'학생회관',author:'등록자',created_at:'2026-12-06T00:00:00Z',
  report_type:'found',status:'open',keywords:[],image_path:null,has_image:true,image_locked:true,is_mine:false};

test('locked list cards do not render an image request',()=>{
  const tree=nodes(context.ItemCard({item:context.present(base),onOpen(){}}));
  assert.equal(tree.filter(node=>node.type==='img').length,0);
  assert.ok(tree.some(node=>node.children.includes('1차 검증 후 사진 공개')));
});

test('locked detail explains first-stage verification without rendering an image',()=>{
  const tree=nodes(context.Detail({item:context.present(base)}));
  assert.equal(tree.filter(node=>node.type==='img').length,0);
  assert.ok(tree.some(node=>node.children.includes('사진은 이 물품의 1차 검증을 통과한 뒤 볼 수 있어요.')));
});

test('authorized photo paths render normally and missing photos are not labeled locked',()=>{
  const authorized=context.present({...base,image_path:'/static/uploads/test.png',image_locked:false});
  assert.equal(nodes(context.ItemCard({item:authorized})).find(node=>node.type==='img').props.src,authorized.image_path);
  const absent=context.present({...base,has_image:false,image_locked:false});
  assert.equal(nodes(context.ItemCard({item:absent})).filter(node=>node.props.className==='locked-photo').length,0);
});

test('locked location keeps the building visible without forwarding exact coordinates to a map',()=>{
  const Map=function CampusMap(){};context.window.CampusMap=Map;
  const item=context.present({...base,building:'학생회관',location:'학생회관 9층 비밀742호',location_locked:true,latitude:37.4966,longitude:126.9544});
  assert.equal(item.building,'학생회관');assert.equal(item.place,'');
  const detail=nodes(context.Detail({item})),card=nodes(context.ItemCard({item}));
  assert.equal(detail.filter(node=>node.type===Map).length,0);
  assert.ok(detail.some(node=>node.children.includes('학생회관')));
  assert.ok(card.some(node=>node.children.includes('상세 위치는 1차 검증 후 공개')));
  for(const tree of [detail,card])assert.ok(!tree.some(node=>node.children.some(value=>typeof value==='string'&&value.includes('742'))));
});

test('locked descriptions show the verification notice without rendering private text',()=>{
  const item=context.present({...base,description:'학생회관 3층 비밀 키오스크 5827',description_locked:true});
  assert.equal(item.description,null);
  const detail=nodes(context.Detail({item}));
  assert.ok(detail.some(node=>node.children.includes('설명은 1차 검증 후 공개')));
  assert.ok(!JSON.stringify(detail).includes('5827'));
  const lost=nodes(context.Detail({item:{...item,report_type:'lost'}}));
  assert.ok(lost.some(node=>node.children.includes('설명은 1차 검증 후 공개')));
});

test('authorized descriptions and missing descriptions are shown normally',()=>{
  const item=context.present({...base,description:'검증 후 볼 수 있는 설명',description_locked:false});
  assert.ok(nodes(context.Detail({item})).some(node=>node.children.includes(item.description)));
  const absent=nodes(context.Detail({item:context.present({...base,description:null,description_locked:false})}));
  assert.ok(!absent.some(node=>node.children.includes('설명은 1차 검증 후 공개')));
});
