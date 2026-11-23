const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const {join} = require('node:path');
const {test} = require('node:test');
const vm = require('node:vm');

const catalog = JSON.parse(readFileSync(join(__dirname, '../resources/soongsil-campus.geojson'), 'utf8'));
const cases = JSON.parse(readFileSync(join(__dirname, 'fixtures/campus-locations.json'), 'utf8'));
function resolver(fetch) {
  const window = {};
  vm.runInNewContext(readFileSync(join(__dirname, '../static/js/campus-locations.js'), 'utf8'), {window, fetch});
  return window.CampusLocations;
}
const locations = resolver();

test('browser classifies all reference buildings, outdoor exceptions and outside areas', () => {
  for (const example of cases) {
    const result = locations.classify(example, catalog);
    assert.equal(result.label, example.label);
    assert.equal(result.kind, example.kind);
  }
});

test('browser respects campus edges, multipolygon islands, holes and concave outlines', () => {
  const campus = catalog.features.find(f => f.properties.kind === 'campus');
  for (const polygon of campus.geometry.coordinates) for (const [longitude, latitude] of polygon[0])
    assert.notEqual(locations.classify({latitude,longitude}, catalog).kind, 'outside');
  const geometry = {type:'Polygon', coordinates:[[[0,0],[4,0],[4,4],[0,4],[0,0]],[[1,1],[3,1],[3,3],[1,3],[1,1]]]};
  assert.equal(locations.contains([0,2],geometry), true);
  assert.equal(locations.contains([2,2],geometry), false);
  assert.equal(locations.contains([1,2],geometry), false);
  assert.equal(locations.contains([2,2],{type:'Polygon',coordinates:[[[0,0],[4,0],[4,1],[1,1],[1,4],[0,4],[0,0]]]}), false);
});

test('invalid or missing coordinates and unavailable data cannot be labeled as campus', () => {
  for (const value of [null,{}, {latitude:NaN,longitude:126.95}, {latitude:true,longitude:126.95}, {latitude:91,longitude:126.95}])
    assert.equal(locations.classify(value,catalog),null);
  assert.equal(locations.classify(cases[0]),null);
});

test('catalog loads once and a failed request can be retried without reverse-geocoding coordinates', async () => {
  let attempts = 0;
  const source = resolver(async url => {
    assert.equal(url,'/api/campus');
    if (++attempts === 1) return {ok:false};
    return {ok:true,json:async () => catalog};
  });
  await assert.rejects(source.load());
  await Promise.all([source.load(),source.load()]);
  assert.equal(attempts,2);
  assert.equal(source.classify(cases[0]).label,cases[0].label);
});
