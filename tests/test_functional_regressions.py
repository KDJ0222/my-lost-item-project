"""Reproductions of the functional review, asserted against corrected behavior."""
from concurrent.futures import ThreadPoolExecutor

from fastapi.testclient import TestClient
import pytest

from main import create_app
from models import Item, OwnershipAttempt
from routers import items, ownership_check
from schemas import ImageAnalysis
from services.ownership import token_hash
from test_registered_features import report, submit


def test_public_title_and_keyword_bundles_cannot_unlock_photos(anon_client, OWNER, CLAIMANT, payload, png):
    c = anon_client
    upload = c.post('/api/images', headers=OWNER, files={'file': ('photo.png', png, 'image/png')}).json()['image_path']
    item = report(c, OWNER, payload, color=None, material=None, image_path=upload,
                  keywords=['화분, 직사각형', '바닥 스티커'])
    path = f"/api/items/{item['id']}"
    public = c.get(path).json()
    for answer in (public['title'], '직사각형', '직사각형, 원형', '직사각형, 바닥 스티커, 원형'):
        result = submit(c, CLAIMANT, item['id'], {'keywords': answer})
        assert result.status_code == 201 and result.json()['kind'] == 'mismatch', result.text
        assert c.get(upload, headers=CLAIMANT).status_code == 403
        assert c.get(path, headers=CLAIMANT).json()['location_locked'] is True
    assert submit(c, CLAIMANT, item['id'], {'keywords': '바닥 스티커, 직사각형'}).json()['kind'] == 'secondary'
    assert c.get(upload, headers=CLAIMANT).content == png


@pytest.mark.parametrize('keywords,description', [
    ([], None), (['화분', '식물', '원예', '갈색화분'], None),
    (['화분, 갈색'], '갈색 화분입니다'), ([], '갈색 화분입니다'),
])
def test_registration_requires_nonpublic_features(anon_client, OWNER, payload, keywords, description):
    response = anon_client.post('/api/items', headers=OWNER, json={**payload, 'title': '화분',
        'category': '식물/원예', 'color': '갈색', 'keywords': keywords, 'description': description})
    assert response.status_code == 422, response.text
    assert '키워드' in response.json()['detail']
    assert anon_client.get('/api/items').json() == []


def test_report_endpoint_rejects_public_only_ai_features_without_saving_file(anon_client, OWNER, png, monkeypatch):
    monkeypatch.setattr(items, 'analyze_image', lambda *_: ImageAnalysis(
        title='화분', category='식물/원예', color='갈색', material='도자기',
        description='갈색 화분입니다', keywords=['화분', '갈색']))
    response = anon_client.post('/api/items/report', headers=OWNER,
        data={'location': '중앙도서관', 'contact': 'test@example.com', 'author': '사용자',
              'latitude': '37.4962342', 'longitude': '126.9585774'},
        files={'file': ('plant.png', png, 'image/png')})
    assert response.status_code == 422, response.text
    assert anon_client.get('/api/items').json() == []
    assert list(anon_client.app.state.upload_dir.iterdir()) == []


@pytest.mark.parametrize('stored_color,answer_color,stored_material,answer_material', [
    ('검정', '검정색', '가죽', '레더'), ('흰색', '화이트', '금속', '메탈'),
    ('파란색', '파랑', '도자기', '세라믹'), ('black', '검은색', 'plastic', '플라스틱'),
])
def test_common_color_and_material_words_match(anon_client, OWNER, CLAIMANT, payload,
                                              stored_color, answer_color, stored_material, answer_material):
    item = report(anon_client, OWNER, payload, color=stored_color, material=stored_material)
    result = submit(anon_client, CLAIMANT, item['id'],
        {'color': answer_color, 'material': answer_material, 'keywords': '직사각형화분, 받침대'})
    assert result.json()['kind'] == 'secondary', result.text


def test_color_search_is_public_while_proof_keywords_stay_private(anon_client, OWNER, CLAIMANT, payload):
    c = anon_client
    item = report(c, OWNER, payload, color='검정')
    for headers in ({'Cookie': ''}, CLAIMANT):
        public = c.get(f"/api/items/{item['id']}", headers=headers).json()
        assert public['color'] == '검정' and public['keywords'] == [] and public['material'] is None
        for parameter in ('keyword', 'color'):
            for color in ('검정', '검정색', '블랙', 'black'):
                result = c.get('/api/items', headers=headers, params={parameter: color})
                assert [row['id'] for row in result.json()] == [item['id']], result.text
        for word in ('직사각형화분', '도자기'):
            assert c.get('/api/items', headers=headers, params={'keyword': word}).json() == []


@pytest.mark.parametrize('current', ['resolved', 'open'])
def test_stale_edit_does_not_overwrite_status(anon_client, OWNER, payload, current):
    c = anon_client
    original = report(c, OWNER, payload, status='open' if current == 'resolved' else 'resolved')
    path = f"/api/items/{original['id']}"
    assert c.patch(path+'/status', headers=OWNER, json={'status': current}).status_code == 200
    edited = c.put(path, headers=OWNER, json={**original, 'title': '제목만 변경'})
    assert edited.status_code == 200, edited.text
    assert edited.json()['status'] == current
    assert edited.json()['title'] == '제목만 변경'


def test_shared_ip_keeps_independent_account_quotas_and_separate_abuse_limit(anon_client, OWNER, CLAIMANT, OTHER, payload, monkeypatch):
    c = anon_client
    monkeypatch.setattr(ownership_check, 'ADDRESS_ATTEMPT_LIMIT', 7)
    item = report(c, OWNER, payload)
    for _ in range(5):
        assert submit(c, CLAIMANT, item['id']).status_code == 201
    blocked = submit(c, CLAIMANT, item['id'])
    assert blocked.status_code == 429 and int(blocked.headers['Retry-After']) > 0
    assert submit(c, OTHER, item['id']).status_code == 201
    assert submit(c, OTHER, item['id']).status_code == 201
    assert submit(c, OTHER, item['id']).status_code == 429


def test_shared_ip_abuse_limit_cannot_be_bypassed_concurrently(anon_client, OWNER, CLAIMANT, OTHER, payload, monkeypatch):
    c = anon_client
    monkeypatch.setattr(ownership_check, 'ADDRESS_ATTEMPT_LIMIT', 3)
    item = report(c, OWNER, payload)
    actors = [CLAIMANT, OTHER]*3
    with ThreadPoolExecutor(max_workers=6) as pool:
        codes = list(pool.map(lambda actor: submit(c, actor, item['id']).status_code, actors))
    assert sorted(codes) == [201, 201, 201, 429, 429, 429]


def test_old_passes_are_revoked_when_feature_policy_upgrades(anon_client, OWNER, CLAIMANT, payload, tmp_path):
    c = anon_client
    item = report(c, OWNER, payload, color=None, material=None, keywords=['화분', '직사각형'])
    claimant_id = c.get('/api/auth/me', headers=CLAIMANT).json()['user']['id']
    with c.app.state.session_factory() as db:
        stored = db.get(Item, item['id'])
        stored.verification_profile.reference = {'keywords': '화분, 직사각형'}
        db.add(OwnershipAttempt(item_id=item['id'], user_id=claimant_id, revision=1,
            claimant_hash=token_hash('old'), address_hash=token_hash('old'), kind='secondary', match='exact'))
        db.commit()
    app = create_app(db_engine=c.app.state.session_factory.kw['bind'], static_dir=tmp_path/'restarted')
    with TestClient(app) as restarted:
        public = restarted.get(f"/api/items/{item['id']}", headers=CLAIMANT).json()
        assert public['characteristics_locked'] is True
        challenge = restarted.get(f"/api/items/{item['id']}/ownership/challenge", headers=CLAIMANT).json()
        assert challenge['revision'] == 2
        assert submit(restarted, CLAIMANT, item['id'], {'keywords': '화분'}, 2).json()['kind'] == 'mismatch'
        assert submit(restarted, CLAIMANT, item['id'], {'keywords': '직사각형'}, 2).json()['kind'] == 'secondary'
    with TestClient(app) as restarted:
        assert restarted.get(f"/api/items/{item['id']}/ownership/settings", headers=OWNER).json()['revision'] == 2
