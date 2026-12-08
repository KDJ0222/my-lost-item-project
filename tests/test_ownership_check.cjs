const {test} = require('node:test');
const assert = require('node:assert/strict');
const {items,evaluate,demoAnswers} = require('../static/js/ownership-check.js');
const catalog = require('../resources/ownership-questions.json');

test('legacy demo question templates remain compatible', () => {
  assert.deepEqual(catalog.profiles.filter(profile=>profile.id!=='universal').map(({id,fields})=>({id,fields})),
    JSON.parse(JSON.stringify(items.map(({id,fields})=>({id,fields})))));
});

test('common questions apply without a category, shape, keyring or unidentified brand', () => {
  assert.deepEqual(catalog.profiles.find(profile=>profile.id==='universal').fields.map(field=>field.id),
    ['color','material','scratch','sticker','engraving']);
});

for (const item of items) {
  test(`${item.id}: all answers matching lead to second-stage eligibility, not ownership approval`, () => {
    assert.deepEqual(evaluate(item.id,{...item.reference}),{kind:'secondary',match:'exact'});
  });
  test(`${item.id}: every combination of additional-feature differences stays eligible`, () => {
    const additional=item.fields.filter(field=>field.kind==='additional');
    for(let mask=1;mask<(1<<additional.length);mask++) {
      const answers={...item.reference};
      additional.forEach((field,index)=>{
        if(mask&(1<<index))answers[field.id]=field.options.find(option=>option.value!==answers[field.id]).value;
      });
      assert.deepEqual(evaluate(item.id,answers),{kind:'secondary',match:'additional'});
    }
  });
  test(`${item.id}: each core-feature difference rejects even when every other answer matches`, () => {
    for(const field of item.fields.filter(entry=>entry.kind==='core')) {
      const answers={...item.reference,[field.id]:field.options.find(option=>option.value!==item.reference[field.id]).value};
      assert.deepEqual(evaluate(item.id,answers),{kind:'mismatch'});
    }
  });
  test(`${item.id}: unanswered or invalid choices cannot become failures or passes`, () => {
    for(const field of item.fields) {
      const answers={...item.reference};delete answers[field.id];
      assert.deepEqual(evaluate(item.id,answers),{kind:'incomplete',missing:[field.id]});
      answers[field.id]='not-a-valid-option';
      assert.deepEqual(evaluate(item.id,answers),{kind:'incomplete',missing:[field.id]});
    }
  });
  test(`${item.id}: demo presets yield all three advertised scenarios without changing reference data`, () => {
    const original={...item.reference};
    assert.deepEqual(evaluate(item.id,demoAnswers(item.id,'exact')),{kind:'secondary',match:'exact'});
    assert.deepEqual(evaluate(item.id,demoAnswers(item.id,'additional')),{kind:'secondary',match:'additional'});
    assert.deepEqual(evaluate(item.id,demoAnswers(item.id,'mismatch')),{kind:'mismatch'});
    assert.deepEqual(item.reference,original);
  });
}
test('unknown items cannot be approved and a missing submission is incomplete', () => {
  assert.deepEqual(evaluate('unknown',{}),{kind:'unavailable'});
  assert.equal(evaluate('earbuds',null).kind,'incomplete');
});
test('missing registered features defer judgment instead of treating missing data as a match', () => {
  const item=items[0],previous=item.reference.color;
  try {delete item.reference.color;assert.deepEqual(evaluate(item.id,demoAnswers(item.id,'exact')),{kind:'unavailable'});}
  finally {item.reference.color=previous;}
});
