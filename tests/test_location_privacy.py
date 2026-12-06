import sqlite3

import pytest
from sqlalchemy import select

from conftest import account_headers
from database import initialize_database, make_engine
from models import Item, ItemVerification, User
from services.location_privacy import public_building


ANSWERS={'color':'pink','brand':'apple','material':'silicone','scratch':'yes','sticker':'no','engraving':'no'}
LOCATION='중앙도서관 비밀9층 사물함742호'


@pytest.fixture
def setup(anon_client,payload):
    c=anon_client
    actors={name:account_headers(c,name,'admin' if name=='administrator' else 'user')
            for name in ('reporter','claimant','stranger','administrator')}
    response=c.post('/api/items',headers=actors['reporter'],json={**payload,'location':LOCATION,
        'verification':{'profile_id':'earbuds','answers':ANSWERS}})
    assert response.status_code==201,response.text
    return actors,response.json()


def verify(c,actor,item_id,revision=1,answers=None):
    return c.post(f'/api/items/{item_id}/ownership/check',headers=actor,json={'revision':revision,'answers':answers or ANSWERS})


def assert_public(row):
    assert row['building']=='중앙도서관' and row['location']=='중앙도서관'
    assert row['location_locked'] is True
    assert row['latitude'] is None and row['longitude'] is None and row['campus_location'] is None
    assert '사물함742호' not in str(row) and '비밀9층' not in str(row)


def test_building_is_public_but_details_and_coordinates_are_redacted(anon_client,setup):
    c=anon_client;actors,item=setup
    for actor in (None,actors['claimant'],actors['stranger']):
        assert_public(c.get(f"/api/items/{item['id']}",headers=actor).json())
        assert_public(c.get('/api/items',headers=actor).json()[0])
    for actor in ('reporter','administrator'):
        private=c.get(f"/api/items/{item['id']}",headers=actors[actor]).json()
        assert private['location']==LOCATION and private['location_locked'] is False
        assert private['latitude']==item['latitude'] and private['longitude']==item['longitude']
        assert private['campus_location']==item['campus_location']


@pytest.mark.parametrize('filter_name',['keyword','location'])
def test_hidden_details_cannot_be_guessed_by_search(anon_client,setup,filter_name):
    c=anon_client;actors,item=setup
    for actor in (None,actors['claimant'],actors['stranger']):
        for text in ('742','비밀9층','사물함'):
            assert c.get('/api/items',params={filter_name:text},headers=actor).json()==[]
        assert c.get('/api/items',params={filter_name:'도서관'},headers=actor).json()[0]['id']==item['id']
    for actor in ('reporter','administrator'):
        assert c.get('/api/items',params={filter_name:'742'},headers=actors[actor]).json()[0]['id']==item['id']
    assert verify(c,actors['claimant'],item['id']).status_code==201
    assert c.get('/api/items',params={filter_name:'742'},headers=actors['claimant']).json()[0]['location']==LOCATION
    assert c.get('/api/items',params={filter_name:'742'},headers=actors['stranger']).json()==[]


def test_challenge_does_not_disclose_details_before_pass(anon_client,setup):
    c=anon_client;actors,item=setup;path=f"/api/items/{item['id']}/ownership/challenge"
    response=c.get(path,headers=actors['claimant'])
    assert response.json()['location']=='중앙도서관' and response.json()['location_locked'] is True
    assert '742' not in response.text and str(item['latitude']) not in response.text
    assert verify(c,actors['claimant'],item['id']).status_code==201
    assert c.get(path,headers=actors['claimant']).json()['location']==LOCATION


@pytest.mark.parametrize('answers',[ANSWERS,{**ANSWERS,'scratch':'no'}])
def test_photo_permissions_unlock_location_even_without_a_photo(anon_client,setup,answers):
    c=anon_client;actors,item=setup
    assert item['has_image'] is False
    assert verify(c,actors['claimant'],item['id'],answers=answers).status_code==201
    private=c.get(f"/api/items/{item['id']}",headers=actors['claimant']).json()
    assert private['location']==LOCATION and private['latitude'] is not None and private['location_locked'] is False
    new_device=account_headers(c,'claimant')
    assert c.get(f"/api/items/{item['id']}",headers=new_device).json()['location']==LOCATION
    assert_public(c.get(f"/api/items/{item['id']}",headers=actors['stranger']).json())


def test_revision_changes_and_latest_failure_relock_location_and_search(anon_client,setup):
    c=anon_client;actors,item=setup
    verify(c,actors['claimant'],item['id'])
    c.put(f"/api/items/{item['id']}/ownership/settings",headers=actors['reporter'],json={
        'profile_id':'earbuds','answers':ANSWERS,'expected_revision':1})
    assert_public(c.get(f"/api/items/{item['id']}",headers=actors['claimant']).json())
    assert c.get('/api/items?location=742',headers=actors['claimant']).json()==[]
    assert verify(c,actors['claimant'],item['id'],revision=2).status_code==201
    assert c.get('/api/items?location=742',headers=actors['claimant']).json()[0]['location']==LOCATION
    assert verify(c,actors['claimant'],item['id'],revision=2,answers={**ANSWERS,'color':'red'}).status_code==201
    assert_public(c.get(f"/api/items/{item['id']}",headers=actors['claimant']).json())
    assert c.get('/api/items?keyword=742',headers=actors['claimant']).json()==[]


def test_public_building_updates_when_owner_changes_location(anon_client,setup,payload):
    c=anon_client;actors,item=setup
    response=c.put(f"/api/items/{item['id']}",headers=actors['reporter'],json={**payload,
        'location':'학생회관 7층 비밀상담실','latitude':37.4966,'longitude':126.9544,'public_building':'7층 비밀상담실'})
    assert response.status_code==200
    public=c.get(f"/api/items/{item['id']}").json()
    assert public['building']=='학생회관' and public['location']=='학생회관'
    assert '상담실' not in str(public)
    assert c.get('/api/items?location=도서관').json()==[]
    assert c.get('/api/items?location=학생회관').json()[0]['id']==item['id']


@pytest.mark.parametrize('location,latitude,longitude,expected',[
    ('중앙도서관3층',None,None,'중앙도서관'),
    ('기타 복도 사물함',None,None,'기타'),
    ('이름 모를 비밀 위치',None,None,'기타'),
    ('비밀 상세 위치',37.4962342,126.9585774,'중앙도서관'),
    ('운동장 관람석 3열',None,None,'운동장'),
])
def test_only_safe_place_labels_are_public(location,latitude,longitude,expected):
    assert public_building(location,latitude,longitude)==expected


def test_legacy_location_migration_is_idempotent_and_preserves_precise_values(tmp_path):
    path=tmp_path/'legacy.db'
    with sqlite3.connect(path) as db:
        db.execute('''CREATE TABLE items (id INTEGER PRIMARY KEY,title VARCHAR(100) NOT NULL,category VARCHAR(50) NOT NULL,
            color VARCHAR(50),material VARCHAR(100),description TEXT,image_path VARCHAR(255),keywords JSON NOT NULL,
            location VARCHAR(200) NOT NULL,latitude FLOAT,longitude FLOAT,author VARCHAR(50) NOT NULL,
            report_type VARCHAR(10) NOT NULL,status VARCHAR(10) NOT NULL,created_at DATETIME NOT NULL)''')
        db.execute("INSERT INTO items VALUES (1,'wallet','wallet',NULL,NULL,NULL,NULL,'[]',?,37.4962342,126.9585774,'owner','found','open','2026-12-06')",(LOCATION,))
    engine=make_engine('sqlite:///'+path.as_posix())
    initialize_database(engine);initialize_database(engine)
    with sqlite3.connect(path) as db:
        assert db.execute('SELECT location,latitude,longitude,public_building FROM items').fetchone()==(LOCATION,37.4962342,126.9585774,'중앙도서관')
