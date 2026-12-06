/* Adapted from the teammate's static/map_test.html shared in chat:
 * Leaflet map, click/drag selection, geolocation permission and accuracy circle.
 * React lifecycle and report persistence are connected here.
 */
"use strict";
(function () {
  const {createElement:h, useState, useEffect, useRef} = React;
  const DEFAULT_CENTER = [37.4966, 126.9544];

  function coordinates(value) {
    const latitude = value?.latitude, longitude = value?.longitude;
    return Number.isFinite(latitude) && Number.isFinite(longitude) &&
      Math.abs(latitude) <= 90 && Math.abs(longitude) <= 180 ? {latitude, longitude} : null;
  }

  function CampusMap({value, onChange, disabled = false, readOnly = false, required = false, locationKey = ''}) {
    const point = coordinates(value);
    const [catalog, setCatalog] = useState(() => window.CampusLocations.getData());
    const [boundaryError, setBoundaryError] = useState('');
    const classification = point && catalog ? window.CampusLocations.classify(point, catalog) : null;
    const container = useRef(null), mapRef = useRef(null), markerRef = useRef(null), circleRef = useRef(null);
    const current = useRef({onChange, disabled}), request = useRef(0);
    current.current = {onChange, disabled, catalog};
    const [ready, setReady] = useState(false), [mapError, setMapError] = useState('');
    const [tileError, setTileError] = useState(false), [accuracy, setAccuracy] = useState(null);
    const [message, setMessage] = useState(''), [locating, setLocating] = useState(false);
    const [permission, setPermission] = useState('prompt');
    const supported = window.isSecureContext && Boolean(navigator.geolocation);

    function select(latitude, longitude, source, radius = null) {
      const next = coordinates({latitude, longitude});
      if (current.current.disabled || !next) return;
      if (!current.current.catalog) {request.current += 1; setLocating(false); setMessage('캠퍼스 경계를 불러온 뒤 위치를 선택해 주세요.'); return;}
      request.current += 1; // Ignore a pending GPS response after a manual selection.
      setLocating(false); setAccuracy(radius); setMessage(source);
      current.current.onChange?.(next);
    }

    useEffect(() => () => {request.current += 1;}, []);

    useEffect(() => {
      request.current += 1;
      setLocating(false);
    }, [locationKey]);

    useEffect(() => {
      let active = true;
      if (!catalog) window.CampusLocations.load().then(result => {if (active) setCatalog(result);})
        .catch(error => {if (active) setBoundaryError(error.message);});
      return () => {active = false;};
    }, []);

    useEffect(() => {
      if (readOnly) return;
      let active = true, status;
      if (supported && navigator.permissions?.query) {
        navigator.permissions.query({name:'geolocation'}).then(result => {
          if (!active) return;
          status = result;
          setPermission(result.state);
          status.onchange = () => {if (active) setPermission(status.state);};
        }).catch(() => { /* Some browsers only support requesting from the button. */ });
      }
      return () => {active = false; if (status) status.onchange = null;};
    }, [readOnly, supported]);

    useEffect(() => {
      if (readOnly && !point) return;
      if (!window.L) {
        setMapError('지도 기능을 불러오지 못했습니다. 새로고침하거나 상세 위치를 직접 입력해 주세요.');
        return;
      }
      const L = window.L;
      let map, resize;
      function keyboardSelect(event) {
        if (!readOnly && event.target === container.current && event.key === 'Enter') {
          event.preventDefault();
          const center = map.getCenter();
          select(center.lat, center.lng, '지도 중심을 선택했습니다.');
        }
      }
      try {
        map = L.map(container.current, {scrollWheelZoom:false}).setView(
          point ? [point.latitude, point.longitude] : DEFAULT_CENTER, point ? 17 : 16);
        mapRef.current = map;
        L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
          maxZoom:19,
          // OSM requires a Referer; override the app's same-origin policy for tile images only.
          referrerPolicy:'strict-origin-when-cross-origin',
          attribution:'&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
        }).on('tileerror', () => setTileError(true)).addTo(map);
        if (!readOnly) {
          map.on('click', event => select(event.latlng.lat, event.latlng.lng, '지도에서 위치를 선택했습니다.'));
          container.current.addEventListener('keydown', keyboardSelect);
        }
        if (window.ResizeObserver) {
          resize = new ResizeObserver(() => map.invalidateSize({pan:false}));
          resize.observe(container.current);
        }
        setReady(true);
      } catch (_) {
        setMapError('지도를 표시하지 못했습니다. 상세 위치를 직접 입력해 주세요.');
      }
      const element = container.current;
      return () => {
        request.current += 1;
        resize?.disconnect();
        element?.removeEventListener('keydown', keyboardSelect);
        map?.remove(); mapRef.current = null; markerRef.current = null; circleRef.current = null;
      };
      // Each form/detail instance owns one map; coordinate changes are applied below.
    }, []);

    useEffect(() => {
      if (!ready || !catalog || !window.L.geoJSON) return;
      const layer = window.L.geoJSON(catalog.features.filter(f => ['campus','field','square'].includes(f.properties.kind)), {
        interactive:false,
        style:feature => ({color:feature.properties.kind === 'campus' ? '#145f4c' : '#b88931',
          weight:feature.properties.kind === 'campus' ? 2 : 1, fillOpacity:feature.properties.kind === 'campus' ? 0 : 0.08}),
      }).addTo(mapRef.current);
      return () => {if (mapRef.current) mapRef.current.removeLayer(layer);};
    }, [ready, catalog]);

    useEffect(() => {
      const map = mapRef.current, L = window.L;
      if (!ready || !map) return;
      if (circleRef.current) {map.removeLayer(circleRef.current); circleRef.current = null;}
      if (!point) {
        if (markerRef.current) {map.removeLayer(markerRef.current); markerRef.current = null;}
        return;
      }
      const latlng = [point.latitude, point.longitude];
      if (markerRef.current) markerRef.current.setLatLng(latlng);
      else {
        const marker = L.marker(latlng, {draggable:!readOnly && !disabled, keyboard:!readOnly,
          alt:readOnly ? '저장된 신고 위치' : '선택한 신고 위치', title:readOnly ? '저장된 신고 위치' : '드래그하여 위치 수정'}).addTo(map);
        markerRef.current = marker;
        marker.on('dragstart', () => {request.current += 1; setLocating(false);});
        marker.on('dragend', () => {
          const position = marker.getLatLng();
          select(position.lat, position.lng, '핀을 옮겨 위치를 수정했습니다.');
        });
      }
      if (accuracy > 0) circleRef.current = L.circle(latlng, {radius:accuracy, weight:1, fillOpacity:0.1}).addTo(map);
      map.setView(latlng, map.getZoom(), {animate:false});
    }, [ready, point?.latitude, point?.longitude, accuracy]);

    useEffect(() => {
      const marker = markerRef.current;
      if (marker?.dragging) {
        if (disabled || readOnly) marker.dragging.disable(); else marker.dragging.enable();
      }
      if (disabled) {request.current += 1; setLocating(false);}
    }, [ready, disabled, readOnly, Boolean(point)]);

    function locate() {
      if (!supported || disabled || locating) return;
      const id = ++request.current;
      setLocating(true); setMessage('현재 위치를 확인하고 있습니다…');
      navigator.geolocation.getCurrentPosition(position => {
        if (id !== request.current || current.current.disabled) return;
        const {latitude, longitude, accuracy:radius} = position.coords;
        select(latitude, longitude, '현재 위치를 가져왔습니다. 실제 발견·분실 장소와 다르면 핀을 옮겨 주세요.',
          Number.isFinite(radius) && radius > 0 ? radius : null);
      }, error => {
        if (id !== request.current) return;
        setLocating(false);
        const messages = {
          1:'위치 권한이 거부됐습니다. 지도를 눌러 직접 선택하거나 브라우저 설정에서 허용해 주세요.',
          2:'현재 위치를 확인할 수 없습니다. 지도를 눌러 직접 선택해 주세요.',
          3:'위치 확인 시간이 초과됐습니다. 다시 시도하거나 지도를 눌러 선택해 주세요.',
        };
        setMessage(messages[error.code] || '위치를 가져오지 못했습니다. 지도에서 직접 선택해 주세요.');
      }, {enableHighAccuracy:true, timeout:10000, maximumAge:0});
    }

    const coordinateText = point ? `위도 ${point.latitude.toFixed(6)}, 경도 ${point.longitude.toFixed(6)}` : '선택한 지도 위치가 없습니다.';
    return h('section', {className:'location-picker', 'aria-label':readOnly ? '저장된 지도 위치' : '신고 지도 위치'},
      h('h3', null, readOnly ? '신고 위치' : required ? '지도에서 위치 선택 *' : '지도에서 위치 선택 (선택)'),
      !readOnly && h('p', {className:'muted'},
        '지도를 누르거나 핀을 옮겨 발견·분실 장소를 지정해 주세요. 층수·호실은 상세 위치에 입력해 주세요. ',
        '현재 위치는 버튼을 누르고 권한을 허용할 때만 확인합니다. 정확한 좌표는 작성자·관리자와 해당 물품의 1차 검증 통과자만 볼 수 있습니다.'),
      !readOnly && h('div', {className:'map-actions'},
        h('button', {type:'button', className:'button secondary', onClick:locate, disabled:disabled || locating || !supported || !catalog},
          locating ? '현재 위치 확인 중…' : '현재 위치 가져오기'),
        point && h('button', {type:'button', className:'text-button', disabled, onClick:() => {
          request.current += 1; setLocating(false); setAccuracy(null); setMessage('지도 위치를 제거했습니다.'); current.current.onChange?.(null);
        }}, '지도 위치 제거')),
      !readOnly && h('p', {className:'map-permission'}, !window.isSecureContext ? '현재 위치는 HTTPS 또는 localhost에서 사용할 수 있습니다. 지도에서 직접 선택할 수 있어요.' :
        !navigator.geolocation ? '이 브라우저는 현재 위치를 지원하지 않습니다. 지도에서 직접 선택해 주세요.' :
        permission === 'denied' ? '위치 권한: 거부됨 · 지도에서 직접 선택할 수 있어요.' :
        permission === 'granted' ? '위치 권한: 허용됨' : '현재 위치 버튼을 누르면 위치 권한을 확인합니다.'),
      (!readOnly || point) && h('div', {ref:container, className:'campus-map', role:'region',
        'aria-label':readOnly ? '저장된 신고 위치 지도' : '신고 위치 선택 지도', tabIndex:0}),
      mapError && h('p', {className:'map-notice', role:'alert'}, mapError),
      boundaryError && h('p', {className:'map-notice', role:'alert'}, boundaryError),
      !catalog && !boundaryError && h('p', {className:'map-help', role:'status'}, '캠퍼스 경계를 불러오고 있습니다…'),
      classification && h('p', {className:'map-place ' + classification.kind, role:classification.kind === 'outside' ? 'alert' : 'status'},
        classification.kind === 'outside' ? '캠퍼스 외부입니다. 숭실대 서울캠퍼스 안의 위치를 선택해 주세요. 외부 위치는 등록할 수 없습니다.' : '선택한 장소: ' + classification.label),
      tileError && h('p', {className:'map-notice', role:'status'}, '지도 배경 일부를 불러오지 못했습니다. 연결 상태를 확인해 주세요. 선택한 좌표는 유지됩니다.'),
      h('p', {className:'map-coordinates', 'aria-live':'polite'}, readOnly && !point ? '지도 위치가 등록되지 않았습니다.' : coordinateText,
        point && accuracy > 0 ? ` (오차 약 ${Math.round(accuracy)}m)` : ''),
      !readOnly && h('p', {className:'map-help'}, required ? '캠퍼스 안의 위치를 선택해야 저장할 수 있어요. 키보드는 지도에 초점을 맞추고 방향키로 이동한 뒤 Enter를 누르세요.' : '지도 위치 없이도 장소를 입력해 저장할 수 있어요. 지도를 사용하려면 교내 위치를 선택해 주세요. 키보드는 지도에 초점을 맞추고 방향키로 이동한 뒤 Enter를 누르세요.'),
      h('p', {className:'map-source'}, '경계·건물 데이터: ', h('a', {href:'https://www.openstreetmap.org/copyright', target:'_blank', rel:'noopener noreferrer'}, '© OpenStreetMap contributors'), ' · 지도 경계와 현재 위치에는 오차가 있을 수 있어요.'),
      !readOnly && message && h('p', {className:'map-message', role:'status'}, message));
  }

  window.CampusMap = CampusMap;
})();
