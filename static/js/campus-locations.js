/* Same GeoJSON and boundary rules as services/campus.py; no reverse-geocoding calls. */
"use strict";
(function () {
  const EPSILON = 1e-10;
  let data = null, pending = null;

  function ringPosition(point, ring) {
    const [x, y] = point;
    let inside = false;
    for (let i = 0; i < ring.length - 1; i++) {
      const [x1, y1] = ring[i], [x2, y2] = ring[i + 1], dx = x2 - x1, dy = y2 - y1;
      if (Math.min(x1, x2) - EPSILON <= x && x <= Math.max(x1, x2) + EPSILON &&
          Math.min(y1, y2) - EPSILON <= y && y <= Math.max(y1, y2) + EPSILON &&
          Math.abs((x - x1) * dy - (y - y1) * dx) <= EPSILON * Math.max(Math.abs(dx), Math.abs(dy), EPSILON)) return 0;
      if ((y1 > y) !== (y2 > y) && x < dx * (y - y1) / dy + x1) inside = !inside;
    }
    return inside ? 1 : -1;
  }

  function contains(point, geometry) {
    const polygons = geometry.type === 'Polygon' ? [geometry.coordinates] : geometry.coordinates;
    return polygons.some(polygon => ringPosition(point, polygon[0]) >= 0 && polygon.slice(1).every(hole => ringPosition(point, hole) < 0));
  }

  function classify(value, catalog = data) {
    const latitude = value?.latitude, longitude = value?.longitude;
    if (!catalog || !Number.isFinite(latitude) || !Number.isFinite(longitude) || Math.abs(latitude) > 90 || Math.abs(longitude) > 180) return null;
    const point = [longitude, latitude], features = catalog.features;
    if (!features.some(f => f.properties.kind === 'campus' && contains(point, f.geometry)))
      return {kind:'outside', label:'캠퍼스 외부', feature_id:null};
    const priority = f => f.properties.named ? 0 : ['field','square'].includes(f.properties.kind) ? 1 : 2;
    for (const feature of features.filter(f => f.properties.kind !== 'campus').sort((a,b) => priority(a) - priority(b))) {
      if (contains(point, feature.geometry)) return {kind:feature.properties.kind, label:feature.properties.label, feature_id:feature.id};
    }
    return {kind:'road', label:'길', feature_id:null};
  }

  function load() {
    if (data) return Promise.resolve(data);
    if (!pending) pending = fetch('/api/campus').then(response => {
      if (!response.ok) throw new Error('캠퍼스 경계를 불러오지 못했습니다. 새로고침 후 다시 시도해 주세요.');
      return response.json();
    }).then(result => {
      if (result.type !== 'FeatureCollection' || !result.features?.some(f => f.properties.kind === 'campus'))
        throw new Error('캠퍼스 경계 데이터를 확인할 수 없습니다.');
      data = result; return data;
    }).catch(error => {pending = null; throw error;});
    return pending;
  }

  window.CampusLocations = {classify, contains, ringPosition, load, getData:() => data};
})();
