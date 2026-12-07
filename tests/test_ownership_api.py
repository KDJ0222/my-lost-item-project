from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone

import pytest
from sqlalchemy import func, select

from models import Item, ItemVerification, OwnershipAttempt
from services.ownership_check import catalog

ANSWERS = {"color": "pink", "brand": "apple", "material": "silicone", "scratch": "yes", "sticker": "no", "engraving": "no"}


@pytest.fixture(autouse=True)
def claimant_session(client, CLAIMANT):
    client.claimant_headers = CLAIMANT


def create(client, payload, OWNER, **extra):
    response = client.post('/api/items', headers=OWNER, json={**payload,
        'verification': {'profile_id': 'earbuds', 'answers': ANSWERS}, **extra})
    assert response.status_code == 201, response.text
    return response.json()['id']


def submit(client, item_id, answers=None, revision=1, headers=None):
    return client.post(f'/api/items/{item_id}/ownership/check', headers=headers or client.claimant_headers,
                       json={'answers': ANSWERS if answers is None else answers, 'revision': revision})


def test_private_reference_permissions_and_public_responses(client, payload, OWNER, CLAIMANT, OTHER):
    item_id = create(client, payload, OWNER)
    for path in ('/api/items', f'/api/items/{item_id}', '/api/ownership/profiles', f'/api/items/{item_id}/ownership/challenge'):
        response = client.get(path)
        assert response.status_code == 200
        assert 'reference' not in response.text and '"answers"' not in response.text
    path = f'/api/items/{item_id}/ownership/settings'
    assert client.get(path, headers=OTHER).status_code == 403
    assert client.get(path, headers=CLAIMANT).status_code == 403
    private = client.get(path, headers=OWNER)
    assert private.json()['answers'] == ANSWERS
    assert 'no-store' in private.headers['cache-control']
    assert client.get(f'/api/items/{item_id}').json()['ownership_check_available'] is True
    assert client.put(path, headers=CLAIMANT, json={'profile_id':'earbuds', 'answers':ANSWERS, 'expected_revision':1}).status_code == 403


def test_exact_and_additional_only_match_persist_without_resolving(client, payload, OWNER, CLAIMANT, OTHER):
    item_id = create(client, payload, OWNER)
    exact = submit(client, item_id)
    assert exact.status_code == 201, exact.text
    assert exact.json()['kind'] == 'secondary' and exact.json()['match'] == 'exact'
    changed = {**ANSWERS, 'scratch':'no', 'sticker':'yes', 'engraving':'yes'}
    additional = submit(client, item_id, changed)
    assert additional.json()['kind'] == 'secondary' and additional.json()['match'] == 'additional'
    assert additional.json()['next_stage'] == 'pending_implementation'
    assert client.get(f'/api/items/{item_id}/ownership/latest', headers=CLAIMANT).json() == additional.json()
    assert client.get(f'/api/items/{item_id}/ownership/latest', headers=OTHER).json() is None
    assert client.get(f'/api/items/{item_id}').json()['status'] == 'open'
    assert 'answers' not in exact.text and 'claimant_hash' not in exact.text and 'address_hash' not in exact.text
    with client.app.state.session_factory() as db:
        assert db.scalar(select(func.count()).select_from(OwnershipAttempt)) == 2


@pytest.mark.parametrize('field,value', [('color','red'),('brand','sony'),('material','metal')])
def test_any_core_difference_fails_without_disclosing_wrong_fields(client, payload, field, value, OWNER, CLAIMANT, OTHER):
    item_id = create(client, payload, OWNER)
    response = submit(client, item_id, {**ANSWERS, field:value})
    assert response.status_code == 201
    assert response.json()['kind'] == 'mismatch' and response.json()['match'] is None
    assert response.json()['next_stage'] is None
    assert field not in response.json() and 'answers' not in response.json()


@pytest.mark.parametrize('answers', [{}, {**ANSWERS, 'color':'invalid'}, {**ANSWERS,'scratch':False}, {**ANSWERS,'injected':'yes'}])
def test_incomplete_or_forged_answers_are_not_recorded(client, payload, answers, OWNER, CLAIMANT, OTHER):
    item_id = create(client, payload, OWNER)
    assert submit(client, item_id, answers).status_code == 422
    assert client.get(f'/api/items/{item_id}/ownership/latest', headers=CLAIMANT).json() is None
    assert submit(client, item_id).status_code == 201


def test_legacy_setup_revision_and_stale_checks(client, payload, OWNER, CLAIMANT, OTHER):
    item_id = client.post('/api/items', headers=OWNER, json=payload).json()['id']
    assert client.get(f'/api/items/{item_id}').json()['ownership_check_available'] is True
    assert client.get(f'/api/items/{item_id}/ownership/challenge').status_code == 200
    path = f'/api/items/{item_id}/ownership/settings'
    body = {'profile_id':'earbuds','answers':ANSWERS,'expected_revision':1}
    assert client.put(path, headers=OWNER, json=body).json()['revision'] == 2
    assert client.put(path, headers=OWNER, json=body).status_code == 409
    body['expected_revision'] = 2
    body['answers'] = {**ANSWERS, 'color':'red'}
    assert client.put(path, headers=OWNER, json=body).json()['revision'] == 3
    assert submit(client, item_id).status_code == 409
    assert submit(client, item_id, body['answers'], revision=3).json()['kind'] == 'secondary'
    # Ordinary content edits preserve the separately stored secret reference.
    assert client.put(f'/api/items/{item_id}', headers=OWNER, json={**payload,'title':'수정'}).status_code == 200
    assert client.get(path, headers=OWNER).json()['revision'] == 3


def test_auth_missing_items_resolved_and_lost_are_not_claimable(client, payload, OWNER, CLAIMANT, OTHER):
    item_id = create(client, payload, OWNER)
    assert client.post(f'/api/items/{item_id}/ownership/check', headers={'Cookie':''}, json={'revision':1,'answers':ANSWERS}).status_code == 401
    assert submit(client, item_id, headers=OWNER).status_code == 403
    assert submit(client, 99999).status_code == 404
    assert client.get(f'/api/items/{item_id}/ownership/latest', headers={'Cookie':''}).status_code == 401
    client.patch(f'/api/items/{item_id}/status', headers=OWNER, json={'status':'resolved'})
    assert submit(client, item_id).status_code == 409
    assert client.get(f'/api/items/{item_id}').json()['ownership_check_available'] is False
    lost = client.post('/api/items', headers=OWNER, json={**payload,'report_type':'lost'}).json()['id']
    assert client.put(f'/api/items/{lost}/ownership/settings', headers=OWNER,
                      json={'profile_id':'earbuds','answers':ANSWERS,'expected_revision':0}).status_code == 422


def test_atomic_registration_rejects_invalid_reference_without_saving_item(client, payload, OWNER, CLAIMANT, OTHER):
    for body in ({'profile_id':'earbuds','answers':{}}, {'profile_id':'earbuds','answers':ANSWERS}):
        response = client.post('/api/items', headers=OWNER, json={**payload, 'report_type':'lost','verification':body})
        assert response.status_code == 422
    assert client.get('/api/items').json() == []
    response = client.post('/api/items', headers={'Cookie':''}, json={**payload,'verification':{'profile_id':'earbuds','answers':ANSWERS}})
    assert response.status_code == 401


def test_quota_is_persisted_shared_across_rotated_tokens_and_expires(client, payload, OWNER, CLAIMANT, OTHER):
    item_id = create(client, payload, OWNER)
    for _ in range(5):
        assert submit(client, item_id).status_code == 201
    response = submit(client, item_id)
    assert response.status_code == 429 and int(response.headers['retry-after']) > 0
    assert submit(client, item_id, headers=OTHER).status_code == 201
    with client.app.state.session_factory() as db:
        for attempt in db.scalars(select(OwnershipAttempt)).all():
            attempt.created_at = datetime.now(timezone.utc) - timedelta(minutes=16)
        db.commit()
    assert submit(client, item_id).status_code == 201


def test_simultaneous_submissions_do_not_bypass_quota(client, payload, OWNER, CLAIMANT, OTHER):
    item_id = create(client, payload, OWNER)
    with ThreadPoolExecutor(max_workers=6) as pool:
        codes = list(pool.map(lambda _: submit(client, item_id).status_code, range(6)))
    assert sorted(codes) == [201,201,201,201,201,429]


def test_delete_removes_private_reference_and_attempts(client, payload, OWNER, CLAIMANT, OTHER):
    item_id = create(client, payload, OWNER)
    submit(client, item_id)
    assert client.delete(f'/api/items/{item_id}', headers=OWNER).status_code == 204
    with client.app.state.session_factory() as db:
        assert db.get(ItemVerification,item_id) is None
        assert db.scalar(select(func.count()).select_from(OwnershipAttempt)) == 0


@pytest.mark.parametrize('profile', catalog()['profiles'], ids=lambda profile: profile['id'])
def test_each_profile_uses_its_own_schema(client, payload, profile, OWNER, CLAIMANT, OTHER):
    answers = {field['id']:field['options'][0]['value'] for field in profile['fields']}
    item_id = create(client,payload,OWNER,verification={'profile_id':profile['id'],'answers':answers})
    challenge = client.get(f'/api/items/{item_id}/ownership/challenge').json()
    assert challenge['fields'] == profile['fields']
    assert submit(client,item_id,answers).json()['kind'] == 'secondary'


def test_live_assets_do_not_load_demo_answers(client, OWNER, CLAIMANT, OTHER):
    page = client.get('/ownership-check?item_id=1')
    assert page.status_code == 200
    assert 'ownership-demo.js' not in page.text and '/assets/js/ownership-check.js' not in page.text
    for asset in ('js/ownership-ui.js','js/ownership-live.js','css/ownership-live.css'):
        response = client.get('/assets/'+asset)
        assert response.status_code == 200
        assert 'reference:{' not in response.text


def test_reference_and_result_survive_application_restart(client, payload, tmp_path, OWNER, CLAIMANT, OTHER):
    from fastapi.testclient import TestClient
    from main import create_app
    item_id = create(client, payload, OWNER)
    original = submit(client,item_id).json()
    engine = client.app.state.session_factory.kw['bind']
    app = create_app(db_engine=engine,static_dir=tmp_path/'restarted-static')
    with TestClient(app) as restarted:
        assert restarted.get(f'/api/items/{item_id}/ownership/settings',headers=OWNER).json()['answers'] == ANSWERS
        assert restarted.get(f'/api/items/{item_id}/ownership/latest',headers=CLAIMANT).json() == original
