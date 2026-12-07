const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const {test} = require('node:test');
const vm = require('node:vm');

function referenceView(status=200) {
  const values=[], requests=[]; let index=0;
  const context=vm.createContext({
    React:{
      createElement:(type,props,...children)=>({type,props:props||{},children}), Component:class {},
      useState(initial) {const slot=index++;if(!(slot in values))values[slot]=initial;return[values[slot],value=>{values[slot]=value;}];},
      useRef(initial) {const slot=index++;if(!(slot in values))values[slot]={current:initial};return values[slot];},
      useEffect(){},
    },
    ReactDOM:{createRoot:()=>({render(){}})},document:{getElementById:()=>({})},
    localStorage:{getItem:()=>'a'.repeat(64)},Headers,AbortController,
    window:{OwnershipUI:{token:'a'.repeat(64),profiles:async()=>({profiles:[
      {id:'earbuds',label:'이어폰',fields:[{id:'color',label:'색상',options:[{value:'pink',label:'분홍색 정답'}]}]},
    ]})}},
    fetch:async(path,options)=>{requests.push({path,options});return{
      ok:status===200,status,json:async()=>status===200?{profile_id:'earbuds',revision:1,answers:{color:'pink'}}:{detail:'관리자만 이용할 수 있습니다.'},
    };},
  });
  vm.runInContext(readFileSync('static/js/app.js','utf8'),context);
  function nodes(value) {return !value||typeof value!=='object'?[]:[value,...value.children.flat(Infinity).flatMap(nodes)];}
  return {requests,render(){index=0;return nodes(context.AdminReference({itemId:42}));}};
}

test('administrator answers load only on click and are removed when hidden',async()=>{
  const view=referenceView();let nodes=view.render();
  assert.equal(view.requests.length,0);
  await nodes.find(node=>node.type==='button'&&node.children[0]==='소유 확인용 정답 보기').props.onClick();
  assert.equal(view.requests[0].path,'/api/admin/items/42/ownership/reference');
  assert.equal(view.requests[0].options.cache,'no-store');
  nodes=view.render();assert.ok(nodes.some(node=>node.type==='dd'&&node.children[0]==='분홍색 정답'));
  nodes.find(node=>node.type==='button'&&node.children[0]==='정답 숨기기').props.onClick();
  nodes=view.render();assert.ok(!nodes.some(node=>node.type==='dd'));
  assert.ok(nodes.some(node=>node.type==='button'&&node.children[0]==='소유 확인용 정답 보기'));
});

test('denied answer requests show a Korean error without rendering reference values',async()=>{
  const view=referenceView(403);let nodes=view.render();
  await nodes.find(node=>node.type==='button').props.onClick();
  nodes=view.render();assert.ok(!nodes.some(node=>node.type==='dd'));
  assert.ok(nodes.some(node=>node.props.role==='alert'&&node.children[0]==='관리자만 이용할 수 있습니다.'));
});
