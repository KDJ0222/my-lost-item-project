const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const {test} = require('node:test');
const vm = require('node:vm');

test('found report requires a distinguishing feature before uploading its photo', async ()=>{
  const values=[], requests=[]; let index=0;
  function Map() {}
  function Editor() {}
  const context = vm.createContext({
    React:{createElement:(type,props,...children)=>({type,props:props || {},children}),
      Component:class {}, useEffect(){}, useRef:()=>({current:null}),
      useState(initial){const slot=index++;if(!(slot in values))values[slot]=typeof initial==='function'?initial():initial;
        return [values[slot],next=>values[slot]=typeof next==='function'?next(values[slot]):next];}},
    ReactDOM:{createRoot:()=>({render(){}})},
    localStorage:{getItem:()=>'a'.repeat(64)}, document:{getElementById:()=>({})},
    window:{OwnershipUI:{token:'a'.repeat(64),Editor},CampusMap:Map, CampusLocations:{classify:value=>value.latitude == null ? null : {kind:'building',label:'중앙도서관'}}},
    Headers, FormData,
    fetch:async(path,options)=>{requests.push({path,options});return {ok:true,status:201,
      json:async()=>path==='/api/images'?{image_path:'/static/uploads/test.png'}:{id:7}};},
  });
  vm.runInContext(readFileSync('static/js/app.js','utf8'), context);
  function render(){
    index=0;
    const tree=context.ReportForm({kind:'발견',setKind(){},onBack(){},onSaved(){},notify(){},onBusy(){}});
    function flatten(node){return !node || typeof node!=='object'?[]:[node,...node.children.flat(Infinity).flatMap(flatten)];}
    return flatten(tree);
  }
  for(const [name,value] of Object.entries({title:'플라스틱 병',category:'병',place:'2층',contact:'test@example.com',color:'흰색'})){
    render().find(node=>node.type==='input'&&node.props.name===name).props.onChange({target:{value}});
  }
  render().find(node=>node.type===Map).props.onChange({latitude:37.4962342,longitude:126.9585774});
  render().find(node=>node.type==='input'&&node.props.type==='file').props.onChange({target:{files:[{type:'image/png',size:100}],value:''}});
  await render().find(node=>node.type==='form').props.onSubmit({preventDefault(){}});
  assert.equal(requests.length,0);
  assert.ok(render().some(node=>node.props.role==='alert'&&String(node.children[0]).includes('키워드나 기타 설명')));
  render().find(node=>node.type==='input'&&node.props.name==='keywords').props.onChange({target:{value:'손잡이 안쪽 스티커'}});
  await render().find(node=>node.type==='form').props.onSubmit({preventDefault(){}});
  assert.equal(requests.length,0);
  const answers={color:'white',material:'plastic',scratch:'yes',sticker:'no',engraving:'no'};
  render().find(node=>node.type===Editor).props.onChange({profile_id:'universal',answers});
  await render().find(node=>node.type==='form').props.onSubmit({preventDefault(){}});
  assert.deepEqual(requests.map(request=>request.path),['/api/images','/api/items']);
  assert.deepEqual(JSON.parse(requests[1].options.body).verification,{profile_id:'universal',answers});
});
