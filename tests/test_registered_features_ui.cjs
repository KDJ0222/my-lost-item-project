const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const {test} = require('node:test');
const vm = require('node:vm');

function renderQuestions(props) {
  const context = vm.createContext({
    React:{createElement:(type, props, ...children)=>({type, props:props || {}, children}), Fragment:'fragment',useState:initial=>[initial,()=>{}]},
    localStorage:{getItem:()=>'a'.repeat(64)}, window:{},
  });
  vm.runInContext(readFileSync('static/js/ownership-ui.js','utf8'), context);
  function flatten(value) {
    return !value || typeof value !== 'object' ? [] :
      [value, ...(value.children || []).flat(Infinity).flatMap(flatten)];
  }
  return flatten(context.window.OwnershipUI.Questions(props));
}

test('automatic questions accept text and preserve other answers when typing', ()=>{
  let updated;
  const nodes = renderQuestions({fields:[
    {id:'color',label:'색상',kind:'core',input:'text',max_length:50},
    {id:'keywords',label:'특징',kind:'core',input:'text',max_length:1100},
  ], answers:{color:'갈색', keywords:'직사각형'}, onChange:value=>updated=value});
  const inputs = nodes.filter(node=>node.type === 'input');
  assert.equal(inputs.length, 2);
  assert.equal(inputs[0].props.type, 'text');
  assert.equal(inputs[0].props.maxLength, 50);
  assert.equal(inputs[0].props['aria-label'], '색상');
  assert.equal(inputs[0].props.required, true);
  inputs[0].props.onChange({target:{value:'흰색'}});
  assert.deepEqual(JSON.parse(JSON.stringify(updated)), {color:'흰색',keywords:'직사각형'});
});

test('blank text shows an input error and disabled fieldsets block editing', ()=>{
  const nodes = renderQuestions({fields:[{id:'material',label:'재질',kind:'core',input:'text',max_length:100}],
    answers:{material:'  '}, onChange(){}, attempted:true, disabled:true});
  assert.equal(nodes.find(node=>node.type==='fieldset').props.disabled, true);
  assert.equal(nodes.find(node=>node.type==='fieldset').props.className, 'question missing');
  assert.ok(nodes.some(node=>node.props.className==='field-error' && node.children[0]==='특징을 입력해 주세요.'));
});

test('previous multiple choice questions still use their own options', ()=>{
  let answer;
  const nodes = renderQuestions({fields:[{id:'brand',label:'브랜드',kind:'core',options:[{value:'apple',label:'애플'}]}],
    answers:{}, onChange:value=>answer=value});
  const input = nodes.find(node=>node.type==='input');
  assert.equal(input.props.type, 'radio');
  input.props.onChange();
  assert.equal(answer.brand, 'apple');
});

test('the common editor has no item-type selector and only adds a known brand question', ()=>{
  const catalog = JSON.parse(readFileSync('resources/ownership-questions.json','utf8'));
  let changed, cursor=0;const states=[];
  const context = vm.createContext({
    React:{createElement:(type,props,...children)=>({type,props:props||{},children}),Fragment:'fragment',
      useState:initial=>{const slot=cursor++;if(!(slot in states))states[slot]=initial===null?catalog:initial;return [states[slot],value=>states[slot]=value];},useEffect(){}},
    localStorage:{getItem:()=>'a'.repeat(64)},window:{},
  });
  vm.runInContext(readFileSync('static/js/ownership-ui.js','utf8'),context);
  const ui=context.window.OwnershipUI;
  function flatten(node){return !node||typeof node!=='object'?[]:[node,...node.children.flat(Infinity).flatMap(flatten)];}
  const answers={color:'white',material:'plastic',scratch:'no',sticker:'no',engraving:'no'};
  let current={profile_id:'universal',answers};
  function render(){cursor=0;return flatten(ui.Editor({value:current,onChange:value=>{changed=value;current=value;}}));}
  let nodes=render();
  assert.equal(nodes.some(node=>node.type==='select'),false);
  const fields=nodes.find(node=>node.type===ui.Questions).props.fields;
  assert.deepEqual(Array.from(fields,field=>field.id),['color','material','scratch','sticker','engraving']);
  assert.equal(nodes.some(node=>node.type==='input'&&node.props.name==='known-brand'),false);
  nodes.find(node=>node.type==='button'&&node.children.includes('직접 입력')).props.onClick();
  nodes=render();
  nodes.find(node=>node.type==='input'&&node.props.name==='known-brand').props.onChange({target:{value:'락앤락'}});
  assert.equal(changed.answers.brand,'락앤락');
  assert.equal(changed.answers.color,'white');
  nodes=render();
  assert.deepEqual(Array.from(nodes.find(node=>node.type===ui.Questions).props.fields,field=>field.id),
    ['color','brand','material','scratch','sticker','engraving']);
  nodes.find(node=>node.type==='button'&&node.children.includes('확인 불가')).props.onClick();
  assert.equal('brand' in changed.answers,false);
});

test('claimant can type a brand outside the choices or select unknown',()=>{
  let cursor=0,answers={color:'white',brand:'',material:'plastic'};const states=[];
  const context=vm.createContext({React:{Fragment:'fragment',createElement:(type,props,...children)=>({type,props:props||{},children}),
    useState:initial=>{const slot=cursor++;if(!(slot in states))states[slot]=initial;return[states[slot],value=>states[slot]=typeof value==='function'?value(states[slot]):value];}},
    localStorage:{getItem:()=>'a'.repeat(64)},window:{}});
  vm.runInContext(readFileSync('static/js/ownership-ui.js','utf8'),context);
  const field={id:'brand',label:'브랜드',kind:'core',allow_custom:true,options:[{value:'락앤락',label:'락앤락'},{value:'unknown',label:'확인 불가'}]};
  function flatten(node){return !node||typeof node!=='object'?[]:[node,...node.children.flat(Infinity).flatMap(flatten)];}
  function render(){cursor=0;return flatten(context.window.OwnershipUI.Questions({fields:[field],answers,onChange:value=>answers=value}));}
  render().find(node=>node.type==='input'&&node.props.value==='__custom__').props.onChange();
  let nodes=render();
  nodes.find(node=>node.type==='input'&&node.props.name==='brand-custom').props.onChange({target:{value:'새 브랜드'}});
  assert.equal(answers.brand,'새 브랜드');assert.equal(answers.color,'white');
  assert.equal(render().find(node=>node.type==='input'&&node.props.value==='__custom__').props.checked,true);
  render().find(node=>node.type==='input'&&node.props.value==='unknown').props.onChange();
  assert.equal(answers.brand,'unknown');
  assert.equal(render().some(node=>node.props.name==='brand-custom'),false);
});
