/* Demo fixtures and deterministic first-stage comparison. No AI/API calls. */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.OwnershipCheck = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';
  const choice = (value,label,color) => ({value,label,color});
  const colors = [choice('pink','분홍색','#ef99b9'),choice('red','빨간색','#d96964'),choice('yellow','노란색','#e8c956'),choice('sky','하늘색','#91c6e1'),choice('white','흰색','#fff'),choice('black','검정색','#303b36'),choice('navy','남색','#405677'),choice('purple','보라색','#ad97c6'),choice('green','초록색','#80a78d'),choice('brown','갈색','#a68062'),choice('gray','회색','#b6bfbb'),choice('other','기타')];
  const yesNo = [choice('yes','있어요'),choice('no','없어요')];
  const field = (id,label,options,kind='core',hint='') => ({id,label,options,kind,hint});
  const color = field('color','주된 색상은 무엇인가요?',colors,'core','이어폰은 바깥 보호 케이스를 포함한 색상을 선택해 주세요.');
  const scratch = field('scratch','눈에 띄는 스크래치가 있나요?',yesNo,'additional','작은 생활 흠집은 기억과 다를 수 있어 부가 특징으로 비교해요.');
  const sticker = field('sticker','스티커가 붙어 있나요?',yesNo,'additional');
  const items = [
    {id:'earbuds',category:'무선이어폰',title:'무선이어폰 케이스',location:'형남공학관',date:'2026. 11. 22.',art:'earbuds',
      fields:[color,field('brand','어느 브랜드의 제품인가요?',[choice('apple','애플'),choice('samsung','삼성'),choice('sony','소니'),choice('bose','보스'),choice('other','기타')]),
        field('material','바깥 케이스의 재질은 무엇인가요?',[choice('silicone','실리콘'),choice('plastic','플라스틱'),choice('leather','가죽'),choice('metal','금속')],'core','보호 케이스가 있다면 보호 케이스의 재질을 선택해 주세요.'),scratch,sticker,field('engraving','각인된 글자나 문구가 있나요?',yesNo,'additional')],
      reference:{color:'pink',brand:'apple',material:'silicone',scratch:'yes',sticker:'no',engraving:'no'}},
    {id:'wallet',category:'지갑',title:'접이식 지갑',location:'중앙도서관',date:'2026. 11. 21.',art:'wallet',
      fields:[{...color,hint:'겉면에서 가장 넓은 부분의 색상을 선택해 주세요.'},field('brand','어느 브랜드의 제품인가요?',[choice('louis','루이비통'),choice('gucci','구찌'),choice('coach','코치'),choice('other','기타·브랜드 없음')]),
        field('material','주된 재질은 무엇인가요?',[choice('leather','가죽'),choice('synthetic','인조가죽'),choice('fabric','패브릭'),choice('nylon','나일론')]),field('shape','어떤 형태의 지갑인가요?',[choice('bifold','반지갑'),choice('long','장지갑'),choice('card','카드지갑'),choice('coin','동전지갑')]),scratch,sticker],
      reference:{color:'brown',brand:'other',material:'leather',shape:'bifold',scratch:'no',sticker:'no'}},
    {id:'bag',category:'가방',title:'교내에서 발견한 가방',location:'학생회관',date:'2026. 11. 22.',art:'bag',
      fields:[{...color,hint:'가방 본체에서 가장 넓은 부분의 색상을 선택해 주세요.'},field('brand','어느 브랜드의 제품인가요?',[choice('nike','나이키'),choice('adidas','아디다스'),choice('northface','노스페이스'),choice('other','기타·브랜드 없음')]),
        field('material','주된 재질은 무엇인가요?',[choice('polyester','폴리에스터'),choice('canvas','캔버스'),choice('leather','가죽'),choice('nylon','나일론')]),field('shape','어떤 형태의 가방인가요?',[choice('backpack','백팩'),choice('tote','에코백·토트백'),choice('cross','크로스백'),choice('pouch','파우치')]),scratch,field('keyring','키링이나 장식이 달려 있나요?',yesNo,'additional')],
      reference:{color:'black',brand:'nike',material:'polyester',shape:'backpack',scratch:'no',keyring:'yes'}},
  ];
  const validOption = (field,value) => field.options.some(option=>option.value===value);
  function evaluate(itemId,answers) {
    const item=items.find(entry=>entry.id===itemId);
    if(!item||item.fields.some(field=>!validOption(field,item.reference[field.id])))return {kind:'unavailable'};
    const supplied=answers&&typeof answers==='object'?answers:{};
    const missing=item.fields.filter(field=>!validOption(field,supplied[field.id])).map(field=>field.id);
    if(missing.length)return {kind:'incomplete',missing};
    const differs=field=>supplied[field.id]!==item.reference[field.id];
    if(item.fields.some(field=>field.kind==='core'&&differs(field)))return {kind:'mismatch'};
    return {kind:'secondary',match:item.fields.some(field=>field.kind==='additional'&&differs(field))?'additional':'exact'};
  }
  function demoAnswers(itemId,scenario) {
    const item=items.find(entry=>entry.id===itemId);
    if(!item||!['exact','additional','mismatch'].includes(scenario))return {};
    const answers={...item.reference};
    const target=item.fields.find(field=>field.kind===(scenario==='additional'?'additional':'core'));
    if(scenario!=='exact')answers[target.id]=target.options.find(option=>option.value!==answers[target.id]).value;
    return answers;
  }
  return {items,evaluate,demoAnswers};
});
