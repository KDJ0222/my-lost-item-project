const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const {test} = require('node:test');
const vm = require('node:vm');
const catalog = require('../resources/ownership-questions.json');
const profile = catalog.profiles.find(profile=>profile.id==='universal');
const answers = Object.fromEntries(profile.fields.map(field=>[field.id,field.options[0].value]));

async function view({settings=false, requiresSetup=false}={}) {
  const values=[], effects=[], deps=new Map(), requests=[];
  let cursor=0, root;
  function Questions() {}
  function Editor() {}
  const context = vm.createContext({
    React:{createElement:(type,props,...children)=>({type,props:props||{},children}),Fragment:'fragment',Component:class {},
      useState(initial){const slot=cursor++;if(!(slot in values))values[slot]=typeof initial==='function'?initial():initial;
        return [values[slot],value=>values[slot]=typeof value==='function'?value(values[slot]):value];},
      useRef(initial){const slot=cursor++;if(!(slot in values))values[slot]={current:initial};return values[slot];},
      useEffect(callback,next){const slot=cursor++,previous=deps.get(slot);
        if(!previous||next.some((value,i)=>value!==previous[i])){deps.set(slot,next);effects.push(callback);}}},
    ReactDOM:{createRoot:()=>({render:node=>root=node})},URLSearchParams,
    location:{search:'?item_id=7'+(settings?'&mode=settings':'')},
    document:{getElementById:()=>({})},
    window:{CampusAuth:{ready:Promise.resolve({display_name:'테스트'}),user:{display_name:'테스트'}},
      OwnershipUI:{Questions,Editor,async api(path,options){requests.push({path,options});
        if(path.endsWith('/latest'))return null;
        if(path.endsWith('/challenge?choice=true'))return {item_id:7,revision:2,profile_id:'universal',
          title:'플라스틱 병',location:'학생회관',fields:profile.fields,requires_setup:requiresSetup};
        if(path.endsWith('/settings'))return options?{revision:3}:{revision:2,profile_id:'registered_features',
          answers:{keywords:'비공개 설명'},suggested_verification:{profile_id:'universal',answers:{color:'white'}}};
        if(path.endsWith('/check'))return {kind:'secondary',match:'exact',attempt_id:10,created_at:'2026-12-08T00:00:00Z'};
        return {id:7,title:'플라스틱 병'};
      }}}});
  vm.runInContext(readFileSync('static/js/ownership-live.js','utf8'),context);
  await Promise.resolve();
  const App=root.children[0].type;
  function flatten(node){return !node||typeof node!=='object'?[]:[node,...node.children.flat(Infinity).flatMap(flatten)];}
  function render(){cursor=0;const nodes=flatten(App());while(effects.length)effects.shift()();return nodes;}
  render();
  for(let i=0;i<6;i++)await Promise.resolve();
  return {render,requests,Questions,Editor};
}

test('item-detail verification requests demo choices and submits selected answers to the server',async()=>{
  const screen=await view();
  let nodes=screen.render();
  const questions=nodes.find(node=>node.type===screen.Questions);
  assert.deepEqual(questions.props.fields,profile.fields);
  assert.equal(nodes.some(node=>node.type==='input'&&node.props.type==='text'),false);
  questions.props.onChange(answers);
  nodes=screen.render();
  await nodes.find(node=>node.type==='form').props.onSubmit({preventDefault(){}});
  const request=screen.requests.find(request=>request.path.endsWith('/check'));
  assert.deepEqual(JSON.parse(request.options.body),{revision:2,answers,choice:true});
  assert.ok(screen.render().some(node=>node.type==='h2'&&node.children.includes('1차 검증을 통과했어요')));
});

test('owner can correct a legacy AI suggestion and save it as a choice profile',async()=>{
  const screen=await view({settings:true});
  const editor=screen.render().find(node=>node.type===screen.Editor);
  assert.equal(editor.props.value.profile_id,'universal');
  assert.equal(editor.props.value.answers.color,'white');
  editor.props.onChange({profile_id:'universal',answers});
  await screen.render().find(node=>node.type==='form').props.onSubmit({preventDefault(){}});
  const request=screen.requests.find(request=>request.options?.method==='PUT');
  assert.deepEqual(JSON.parse(request.options.body),{profile_id:'universal',answers,expected_revision:2});
  assert.ok(screen.render().some(node=>node.props.role==='status'));
});

test('incomplete legacy data waits for the owner instead of showing a text form',async()=>{
  const screen=await view({requiresSetup:true});
  const nodes=screen.render();
  assert.equal(nodes.some(node=>node.type==='form'),false);
  assert.ok(nodes.some(node=>node.type==='h2'&&node.children.includes('등록자의 정답 확인을 기다리고 있어요')));
});
