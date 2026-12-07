import json
from pathlib import Path
from unittest.mock import Mock

import pytest

from models import Item
from services.campus import campus_data, classify_location, contains, ring_position
from services.ownership import token_hash


CASES = json.loads((Path(__file__).parent / 'fixtures/campus-locations.json').read_text(encoding='utf-8'))
OWNER = {'X-Owner-Token':'a' * 64}


@pytest.mark.parametrize('case', CASES, ids=lambda case:case['label'])
def test_reference_campus_locations(case):
    result = classify_location(case['latitude'], case['longitude'])
    assert result['kind'] == case['kind']
    assert result['label'] == case['label']


def test_boundary_not_bounding_box_and_separate_campus_areas():
    assert classify_location(37.4978, 126.954)['kind'] == 'outside'
    assert classify_location(37.4947, 126.9593)['label'] == '창의관'
    assert classify_location(37.49453, 126.9598)['label'] == '정보과학관'
    campus = next(f for f in campus_data()['features'] if f['properties']['kind'] == 'campus')
    for polygon in campus['geometry']['coordinates']:
        for longitude, latitude in polygon[0]:
            assert classify_location(latitude, longitude)['kind'] != 'outside'


def test_geometry_holes_edges_and_concave_shapes():
    outer = [[0,0],[4,0],[4,4],[0,4],[0,0]]
    hole = [[1,1],[3,1],[3,3],[1,3],[1,1]]
    geometry = {'type':'Polygon', 'coordinates':[outer, hole]}
    assert ring_position([0,0], outer) == 0
    assert contains([0,2], geometry)
    assert not contains([2,2], geometry)
    assert not contains([1,2], geometry)
    concave = {'type':'Polygon', 'coordinates':[[[0,0],[4,0],[4,1],[1,1],[1,4],[0,4],[0,0]]]}
    assert contains([0.5,3], concave)
    assert not contains([2,2], concave)


@pytest.mark.parametrize('coordinates', [(None,None), (float('nan'),126.95), (True,126.95), (91,126.95)])
def test_invalid_coordinates_are_not_classified(coordinates):
    assert classify_location(*coordinates) is None


def test_catalog_served_and_official_building_roster_available(client):
    response = client.get('/api/campus')
    assert response.status_code == 200
    catalog = response.json()
    assert 'OpenStreetMap' in catalog['metadata']['attribution']
    assert len([f for f in catalog['features'] if f['properties'].get('named')]) == 24
    assert next(f for f in catalog['features'] if f['properties']['kind'] == 'square')['properties']['label'] == '중앙 광장'
    assert '/assets/js/campus-locations.js' in client.get('/').text
    registration = client.get('/openapi.json').json()['components']['schemas']['ItemRegistration']
    assert not {'latitude','longitude'}.intersection(registration['required'])


@pytest.mark.parametrize('change', [
    {'latitude':None,'longitude':None}, {'latitude':37.5,'longitude':126.95},
    {'latitude':37.4978,'longitude':126.954}, {'latitude':37.4962342,'longitude':None},
])
def test_registration_cannot_bypass_campus_requirement(client, payload, change):
    response = client.post('/api/items', headers=OWNER, json={
        **payload, **change, 'location':'중앙도서관',
        'campus_location':{'kind':'building','label':'중앙도서관'},
    })
    assert response.status_code == 422
    assert client.get('/api/items').json() == []


def test_outside_registration_is_rejected_before_ai_or_image_storage(client, png, monkeypatch):
    from routers import items
    ai = Mock()
    monkeypatch.setattr(items, 'analyze_image', ai)
    response = client.post('/api/items/report', headers=OWNER, data={
        'location':'중앙도서관', 'author':'테스터', 'contact':'qa@example.com',
        'latitude':'37.5', 'longitude':'126.95',
    }, files={'file':('qa.png',png,'image/png')})
    assert response.status_code == 422
    assert '캠퍼스 외부' in response.json()['detail']
    ai.assert_not_called()
    assert list(client.app.state.upload_dir.iterdir()) == []


def test_update_cannot_remove_or_move_coords_outside_and_read_classification_is_authoritative(client, payload):
    created = client.post('/api/items', headers=OWNER, json=payload).json()
    assert created['campus_location']['label'] == '중앙도서관'
    path = f"/api/items/{created['id']}"
    for change in ({'latitude':None,'longitude':None}, {'latitude':0,'longitude':0}):
        assert client.put(path, headers=OWNER, json={**payload, **change}).status_code == 422
        assert client.get(path, headers=OWNER).json() == created
    updated = client.put(path, headers=OWNER, json={**payload, 'latitude':37.49644,'longitude':126.9574})
    assert updated.status_code == 200
    assert updated.json()['campus_location']['label'] == '중앙 광장'


def test_old_coordinate_less_reports_remain_visible_and_editable(client, payload, OWNER):
    legacy = {**payload, 'latitude':None, 'longitude':None}
    with client.app.state.session_factory() as db:
        from models import User
        from sqlalchemy import select
        item = Item(**legacy, author_user_id=db.scalar(select(User.id).where(User.username=='owner')))
        db.add(item); db.commit(); item_id = item.id
    path = f'/api/items/{item_id}'
    assert client.get(path).json()['campus_location'] is None
    response = client.put(path, headers=OWNER, json={**legacy,'title':'기존 신고 수정'})
    assert response.status_code == 200
    assert response.json()['latitude'] is None
    assert response.json()['title'] == '기존 신고 수정'


@pytest.mark.parametrize('coordinates', [{}, {'latitude':None, 'longitude':None}])
def test_lost_report_can_register_with_only_expected_location(client, payload, coordinates):
    data = {key:value for key,value in payload.items() if key not in ('latitude', 'longitude')}
    data.update(report_type='lost', location='형남공학관 3층 복도', **coordinates)
    response = client.post('/api/items', headers=OWNER, json=data)
    assert response.status_code == 201, response.text
    saved = response.json()
    assert saved['location'] == data['location']
    assert saved['latitude'] is None and saved['longitude'] is None
    assert saved['campus_location'] is None
    assert client.get(f"/api/items/{saved['id']}", headers=OWNER).json() == saved


def test_found_report_still_requires_coordinates_when_fields_are_omitted(client, payload):
    data = {key:value for key,value in payload.items() if key not in ('latitude', 'longitude')}
    assert client.post('/api/items', headers=OWNER, json=data).status_code == 422
    assert client.get('/api/items').json() == []


@pytest.mark.parametrize('coordinates', [
    {'latitude':37.5, 'longitude':126.95},
    {'latitude':37.4962342, 'longitude':None},
    {'latitude':None, 'longitude':126.9585774},
])
def test_optional_lost_coordinates_must_still_be_paired_and_inside_campus(client, payload, coordinates):
    response = client.post('/api/items', headers=OWNER, json={**payload, 'report_type':'lost', **coordinates})
    assert response.status_code == 422
    assert client.get('/api/items').json() == []


def test_lost_report_can_remove_coordinates_and_change_expected_location(client, payload):
    data = {**payload, 'report_type':'lost'}
    created = client.post('/api/items', headers=OWNER, json=data).json()
    path = f"/api/items/{created['id']}"
    changed = {**data, 'latitude':None, 'longitude':None, 'location':'형남공학관 3층 복도'}
    response = client.put(path, headers=OWNER, json=changed)
    assert response.status_code == 200, response.text
    assert response.json()['location'] == changed['location']
    assert response.json()['latitude'] is None and response.json()['longitude'] is None
    assert client.put(path, headers=OWNER, json={**changed, 'report_type':'found'}).status_code == 422
    assert client.get(path).json()['report_type'] == 'lost'


@pytest.mark.parametrize('report_type,status', [('lost',201), ('found',422)])
def test_photo_registration_without_coordinates_depends_on_report_type(client, png, monkeypatch, report_type, status):
    from routers import items
    from schemas import ImageAnalysis
    ai = Mock(return_value=ImageAnalysis(title='우산', category='우산', keywords=['검정']))
    monkeypatch.setattr(items, 'analyze_image', ai)
    response = client.post('/api/items/report', headers=OWNER, data={
        'location':'형남공학관 3층 복도', 'author':'테스터', 'contact':'qa@example.com',
        'report_type':report_type,
    }, files={'file':('qa.png',png,'image/png')})
    assert response.status_code == status, response.text
    if report_type == 'lost':
        assert response.json()['latitude'] is None and response.json()['longitude'] is None
        assert response.json()['report_type'] == 'lost'
        assert client.get(response.json()['image_path']).content == png
        ai.assert_called_once()
    else:
        ai.assert_not_called()
        assert list(client.app.state.upload_dir.iterdir()) == []
