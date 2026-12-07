const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const {test} = require('node:test');
const vm = require('node:vm');

function renderQuestions(props) {
  const context = vm.createContext({
    React:{createElement:(type, props, ...children)=>({type, props:props || {}, children}), Fragment:'fragment'},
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
