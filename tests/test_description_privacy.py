from datetime import timedelta

import pytest
from sqlalchemy import select

from conftest import account_headers
from models import Item, LoginSession, User
from services.auth import now
from services.ownership import token_hash


ANSWERS = {'color': 'pink', 'brand': 'apple', 'material': 'silicone',
           'scratch': 'yes', 'sticker': 'no', 'engraving': 'no'}
DESCRIPTION = '학생회관 3층 스낵코너 왼쪽에서 두 번째 키오스크 옆에서 발견했습니다. 설명비밀5827'


@pytest.fixture
def setup(anon_client, payload):
    actors = {name: account_headers(anon_client, name, 'admin' if name == 'administrator' else 'user')
              for name in ('reporter', 'claimant', 'stranger', 'administrator')}
    response = anon_client.post('/api/items', headers=actors['reporter'], json={
        **payload, 'description': DESCRIPTION,
        'verification': {'profile_id': 'earbuds', 'answers': ANSWERS}})
    assert response.status_code == 201, response.text
    return actors, response.json()


def verify(client, actor, item_id, revision=1, answers=None):
    response = client.post(f'/api/items/{item_id}/ownership/check', headers=actor,
                          json={'revision': revision, 'answers': answers or ANSWERS})
    assert response.status_code == 201, response.text
    return response.json()


def assert_hidden(client, actor, item_id):
    for path in ('/api/items', f'/api/items/{item_id}'):
        response = client.get(path, headers=actor)
        assert response.status_code == 200
        rows = response.json() if isinstance(response.json(), list) else [response.json()]
        row = next(row for row in rows if row['id'] == item_id)
        assert row['description'] is None and row['description_locked'] is True
        assert DESCRIPTION not in str(row) and '5827' not in str(row)
    assert item_id not in [row['id'] for row in client.get('/api/items?keyword=5827', headers=actor).json()]


def assert_visible(client, actor, item_id):
    for path in ('/api/items', f'/api/items/{item_id}'):
        response = client.get(path, headers=actor)
        rows = response.json() if isinstance(response.json(), list) else [response.json()]
        row = next(row for row in rows if row['id'] == item_id)
        assert row['description'] == DESCRIPTION and row['description_locked'] is False
    assert item_id in [row['id'] for row in client.get('/api/items?keyword=5827', headers=actor).json()]


def test_description_is_redacted_on_server_and_unsearchable_before_verification(anon_client, setup):
    c = anon_client
    actors, item = setup
    for actor in (None, actors['claimant'], actors['stranger']):
        assert_hidden(c, actor, item['id'])
    for name in ('reporter', 'administrator'):
        assert_visible(c, actors[name], item['id'])
    assert c.get('/api/items/admin/list', headers=actors['administrator']).json()[0]['description'] == DESCRIPTION
    challenge = c.get(f"/api/items/{item['id']}/ownership/challenge", headers=actors['claimant'])
    assert DESCRIPTION not in challenge.text and '5827' not in challenge.text
    with c.app.state.session_factory() as db:
        assert db.get(Item, item['id']).description == DESCRIPTION


@pytest.mark.parametrize('answers', [ANSWERS, {**ANSWERS, 'scratch': 'no'}])
def test_only_this_accounts_persisted_pass_unlocks_description_without_a_photo(anon_client, setup, payload, answers):
    c = anon_client
    actors, item = setup
    assert item['has_image'] is False
    assert verify(c, actors['claimant'], item['id'], answers=answers)['kind'] == 'secondary'
    assert_visible(c, actors['claimant'], item['id'])
    other_device = account_headers(c, 'claimant')
    assert_visible(c, other_device, item['id'])
    assert_hidden(c, actors['stranger'], item['id'])
    another = c.post('/api/items', headers=actors['reporter'], json={
        **payload, 'description': DESCRIPTION,
        'verification': {'profile_id': 'earbuds', 'answers': ANSWERS}}).json()
    assert_hidden(c, actors['claimant'], another['id'])
    assert c.post('/api/auth/logout', headers=other_device).status_code == 204
    assert_hidden(c, other_device, item['id'])


def test_revision_changes_latest_failure_and_expiration_relock_description_search(anon_client, setup):
    c = anon_client
    actors, item = setup
    verify(c, actors['claimant'], item['id'])
    response = c.put(f"/api/items/{item['id']}/ownership/settings", headers=actors['reporter'], json={
        'profile_id': 'earbuds', 'answers': ANSWERS, 'expected_revision': 1})
    assert response.status_code == 200
    assert_hidden(c, actors['claimant'], item['id'])
    verify(c, actors['claimant'], item['id'], revision=2)
    assert_visible(c, actors['claimant'], item['id'])
    verify(c, actors['claimant'], item['id'], revision=2, answers={**ANSWERS, 'brand': 'sony'})
    assert_hidden(c, actors['claimant'], item['id'])
    verify(c, actors['claimant'], item['id'], revision=2)
    with c.app.state.session_factory() as db:
        user_id = db.scalar(select(User.id).where(User.username == 'claimant'))
        for session in db.scalars(select(LoginSession).where(LoginSession.user_id == user_id)):
            session.expires_at = now() - timedelta(seconds=1)
        db.commit()
    assert_hidden(c, actors['claimant'], item['id'])


def test_lost_unconfigured_and_empty_descriptions_follow_photo_permissions(anon_client, setup, payload):
    c = anon_client
    actors, _ = setup
    for extra in ({}, {'report_type': 'lost'}):
        item = c.post('/api/items', headers=actors['reporter'], json={
            **payload, 'description': DESCRIPTION, **extra}).json()
        assert_hidden(c, actors['claimant'], item['id'])
        assert_visible(c, actors['reporter'], item['id'])
        assert_visible(c, actors['administrator'], item['id'])
    for description in (None, ''):
        item = c.post('/api/items', headers=actors['reporter'], json={
            **payload, 'description': description}).json()
        public = c.get(f"/api/items/{item['id']}").json()
        assert public['description'] is None and public['description_locked'] is False


def test_legacy_description_is_preserved_and_owner_can_import_and_edit(anon_client, setup, payload):
    c = anon_client
    actors, _ = setup
    with c.app.state.session_factory() as db:
        legacy = Item(**payload, description=DESCRIPTION, owner_token_hash=token_hash('a' * 64))
        db.add(legacy)
        db.commit()
        item_id = legacy.id
    assert_hidden(c, actors['reporter'], item_id)
    assert c.post('/api/items/import-legacy', headers={
        **actors['reporter'], 'X-Owner-Token': 'a' * 64}).json()['imported_count'] == 1
    assert_visible(c, actors['reporter'], item_id)
    updated = c.put(f'/api/items/{item_id}', headers=actors['reporter'], json={
        **payload, 'description': DESCRIPTION + ' 수정'}).json()
    assert updated['description'] == DESCRIPTION + ' 수정'
    assert c.get(f'/api/items/{item_id}').json()['description'] is None
    with c.app.state.session_factory() as db:
        assert db.get(Item, item_id).description == DESCRIPTION + ' 수정'
