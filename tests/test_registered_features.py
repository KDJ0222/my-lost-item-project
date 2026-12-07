"""Automatic challenges use report features for arbitrary item categories."""
import pytest
from fastapi.testclient import TestClient

from main import create_app
from models import Item


def report(client, owner, payload, **changes):
    response = client.post('/api/items', headers=owner, json={**payload,
        'title': '화분', 'category': '식물/원예', 'color': '갈색', 'material': '도자기',
        'keywords': ['직사각형화분', '받침대'], **changes})
    assert response.status_code == 201, response.text
    return response.json()


def submit(client, claimant, item_id, answers=None, revision=1):
    return client.post(f'/api/items/{item_id}/ownership/check', headers=claimant,
                       json={'revision': revision, 'answers': answers if answers is not None else
                             {'color': '갈색', 'material': '도자기', 'keywords': '직사각형화분, 받침대'}})


@pytest.mark.parametrize('category', ['식물/원예', '우산', '휴대전화', '기타'])
def test_any_category_gets_questions_without_separate_setup(anon_client, OWNER, CLAIMANT, payload, category):
    c = anon_client
    item = report(c, OWNER, payload, category=category)
    assert item['ownership_check_available'] is True
    challenge = c.get(f"/api/items/{item['id']}/ownership/challenge", headers=CLAIMANT).json()
    assert challenge['profile_id'] == 'registered_features'
    assert [field['id'] for field in challenge['fields']] == ['color', 'material', 'keywords']
    assert all(field['input'] == 'text' and 'options' not in field for field in challenge['fields'])
    assert '도자기' not in str(challenge) and '직사각형화분' not in str(challenge)
    assert submit(c, CLAIMANT, item['id']).json()['kind'] == 'secondary'


def test_report_features_and_search_do_not_reveal_answers_before_pass(anon_client, OWNER, CLAIMANT, payload):
    c = anon_client
    item = report(c, OWNER, payload, description='바닥에 작은 점이 있음')
    path = f"/api/items/{item['id']}"
    for headers in ({'Cookie': ''}, CLAIMANT):
        public = c.get(path, headers=headers).json()
        assert public['characteristics_locked'] is True
        assert public['color'] == '갈색' and public['material'] is None and public['keywords'] == []
        for keyword in ('도자기', '직사각형화분', '작은 점'):
            assert c.get('/api/items', params={'keyword': keyword}, headers=headers).json() == []
        assert [row['id'] for row in c.get('/api/items', params={'color': '갈색'}, headers=headers).json()] == [item['id']]
    assert c.get(path, headers=OWNER).json()['keywords'] == item['keywords']
    assert submit(c, CLAIMANT, item['id']).json()['kind'] == 'secondary'
    verified = c.get(path, headers=CLAIMANT).json()
    assert verified['characteristics_locked'] is False and verified['color'] == '갈색'
    assert verified['description'] == '바닥에 작은 점이 있음'
    assert len(c.get('/api/items', params={'keyword': '직사각형화분'}, headers=CLAIMANT).json()) == 1


def test_normalized_text_keyword_overlap_and_mismatch(anon_client, OWNER, CLAIMANT, payload):
    c = anon_client
    item = report(c, OWNER, payload, color='Dark Brown', material='도 자 기')
    answers = {'color': ' DARKbrown ', 'material': '도자기', 'keywords': '직사각형화분, 받 침 대'}
    assert submit(c, CLAIMANT, item['id'], answers).json()['kind'] == 'secondary'
    result = submit(c, CLAIMANT, item['id'], {**answers, 'keywords': '원형'}).json()
    assert result['kind'] == 'mismatch' and 'answers' not in result
    assert c.get(f"/api/items/{item['id']}", headers=CLAIMANT).json()['characteristics_locked'] is True
    for bad in ({}, {**answers, 'color': '   '}, {**answers, 'extra': 'value'}):
        assert submit(c, CLAIMANT, item['id'], bad).status_code == 422


def test_edit_syncs_features_revokes_previous_pass_and_rejects_old_revision(anon_client, OWNER, CLAIMANT, payload):
    c = anon_client
    item = report(c, OWNER, payload)
    path = f"/api/items/{item['id']}"
    assert submit(c, CLAIMANT, item['id']).status_code == 201
    edited = {**payload, 'title': '화분', 'category': '식물/원예', 'color': '흰색',
              'material': '도자기', 'keywords': ['원형']}
    assert c.put(path, headers=OWNER, json=edited).status_code == 200
    assert c.get(path, headers=CLAIMANT).json()['characteristics_locked'] is True
    assert submit(c, CLAIMANT, item['id']).status_code == 409
    settings = c.get(path+'/ownership/settings', headers=OWNER).json()
    assert settings['revision'] == 2 and settings['answers']['color'] == '흰색'
    assert c.get(path+'/ownership/settings', headers=CLAIMANT).status_code == 403
    assert submit(c, CLAIMANT, item['id'], {'color': '흰색', 'material': '도자기', 'keywords': '원형'}, 2).json()['kind'] == 'secondary'
    assert c.put(path, headers=OWNER, json={**edited, 'color': None, 'material': None, 'keywords': []}).status_code == 422
    assert c.get(path+'/ownership/settings', headers=OWNER).json()['revision'] == 2


def test_only_recorded_features_are_asked_and_description_is_fallback(anon_client, OWNER, CLAIMANT, payload):
    c = anon_client
    item = report(c, OWNER, payload, color=None, material=None, keywords=[], description='하얀 리본')
    challenge = c.get(f"/api/items/{item['id']}/ownership/challenge", headers=CLAIMANT).json()
    assert [field['id'] for field in challenge['fields']] == ['description']
    assert submit(c, CLAIMANT, item['id'], {'description': '하얀리본'}).json()['kind'] == 'secondary'


def test_startup_backfills_existing_reports_without_reregistration(anon_client, OWNER, CLAIMANT, payload, tmp_path):
    c = anon_client
    item = report(c, OWNER, payload)
    with c.app.state.session_factory() as db:
        stored = db.get(Item, item['id'])
        stored.verification_profile = None
        db.commit()
    app = create_app(db_engine=c.app.state.session_factory.kw['bind'], static_dir=tmp_path/'restart')
    with TestClient(app) as restarted:
        challenge = restarted.get(f"/api/items/{item['id']}/ownership/challenge", headers=CLAIMANT)
        assert challenge.status_code == 200, challenge.text
        assert submit(restarted, CLAIMANT, item['id']).json()['kind'] == 'secondary'


def test_automatic_checks_preserve_login_owner_and_quota_rules(anon_client, OWNER, CLAIMANT, payload):
    c = anon_client
    item = report(c, OWNER, payload)
    assert submit(c, OWNER, item['id']).status_code == 403
    assert submit(c, {'Cookie': ''}, item['id']).status_code == 401
    for _ in range(5):
        assert submit(c, CLAIMANT, item['id']).status_code == 201
    assert submit(c, CLAIMANT, item['id']).status_code == 429
