from concurrent.futures import ThreadPoolExecutor
from datetime import timedelta

import pytest
from sqlalchemy import func, select

from conftest import account_headers
from models import Item, LoginSession, OwnershipAttempt, User
from services.auth import digest, now, password_hasher
from services.ownership import token_hash


SIGNUP = {"username": "student1", "display_name": "학생", "student_id": "01234567", "password": "a-safe-password-123",
          "password_confirm": "a-safe-password-123"}


def csrf(client):
    token = client.get('/api/auth/csrf').json()['csrf_token']
    client.headers['X-CSRF-Token'] = token
    return token


def register(client, **extra):
    csrf(client)
    response = client.post('/api/auth/register', json={**SIGNUP, **extra})
    csrf(client)
    return response


def test_signup_duplicate_login_logout_and_no_secrets(anon_client):
    c = anon_client
    assert c.get('/api/auth/me').json() == {'user': None}
    response = register(c)
    assert response.status_code == 201
    assert response.json()['user']['role'] == 'user'
    assert c.get('/api/auth/me').json()['user']['username'] == 'student1'
    raw_token = c.cookies.get('campus-session')
    assert 'HttpOnly' in response.headers['set-cookie'] and 'SameSite=lax' in response.headers['set-cookie']
    assert 'password' not in response.text and raw_token not in response.text
    with c.app.state.session_factory() as db:
        user = db.scalar(select(User))
        assert user.password_hash.startswith('$argon2id$')
        assert password_hasher.verify(user.password_hash, SIGNUP['password'])
        assert user.student_id == '01234567'
        assert db.get(LoginSession, digest(raw_token)).user_id == user.id
    assert register(c, username='STUDENT1').status_code == 409
    assert c.post('/api/auth/logout').status_code == 204
    assert c.get('/api/auth/me').json()['user'] is None
    assert c.get('/api/items?mine=true', headers={'Cookie': 'campus-session=' + raw_token}).status_code == 401
    csrf(c)
    bad = c.post('/api/auth/login', json={'username': 'student1', 'password': 'wrong-password'})
    assert bad.status_code == 401 and 'wrong-password' not in bad.text
    success = c.post('/api/auth/login', json={'username': 'student1', 'password': SIGNUP['password']})
    assert success.status_code == 200 and c.cookies.get('campus-session') != raw_token


@pytest.mark.parametrize('extra', [
    {'username': 'a'}, {'username': 'a' * 33}, {'username': '한글아이디'},
    {'display_name': ''}, {'display_name': ' '}, {'display_name': '가' * 51},
    {'password': 'short'}, {'password': 'x' * 129}, {'password_confirm': 'different-password'},
    {'role': 'admin'}, {'id': 1},
    {'student_id': ''}, {'student_id': '1234567'}, {'student_id': '123456789'},
    {'student_id': '1234abcd'}, {'student_id': '１２３４５６７８'},
    {'student_id': '1234567\n'}, {'student_id': 12345678}, {'student_id': None},
])
def test_input_validation_and_public_role_injection(anon_client, extra):
    response = register(anon_client, **extra)
    assert response.status_code == 422
    assert SIGNUP['password'] not in response.text
    assert anon_client.get('/api/auth/me').json()['user'] is None
    with anon_client.app.state.session_factory() as db:
        assert db.scalar(select(func.count()).select_from(User)) == 0


def test_expiry_csrf_and_rotation(anon_client, payload):
    c = anon_client
    assert c.post('/api/auth/register', json=SIGNUP).status_code == 401
    old_csrf = csrf(c)
    assert c.post('/api/auth/register', json=SIGNUP, headers={'X-CSRF-Token': 'forged'}).status_code == 403
    assert c.post('/api/auth/register', json=SIGNUP, headers={'Origin': 'https://evil.example'}).status_code == 403
    assert c.post('/api/auth/register', json=SIGNUP, headers={'Sec-Fetch-Site': 'cross-site'}).status_code == 403
    assert c.post('/api/auth/register', json=SIGNUP).status_code == 201
    assert c.post('/api/items', json=payload, headers={'X-CSRF-Token': old_csrf}).status_code == 403
    csrf(c)
    assert c.post('/api/items', json=payload).status_code == 201
    with c.app.state.session_factory() as db:
        session = db.get(LoginSession, digest(c.cookies.get('campus-session')))
        session.expires_at = now() - timedelta(seconds=1)
        db.commit()
    assert c.get('/api/auth/me').json()['user'] is None
    assert c.get('/api/items?mine=true').status_code == 401
    assert c.post('/api/items', json=payload).status_code == 401
    assert c.get('/api/items').status_code == 200


def test_auth_limits_survive_new_sessions(anon_client):
    c = anon_client
    for _ in range(5):
        assert register(c).status_code in (201, 409)
    assert register(c).status_code == 429
    c.cookies.clear()
    csrf(c)
    for _ in range(10):
        assert c.post('/api/auth/login', json={'username': 'student1', 'password': 'wrong-password'}).status_code == 401
    assert c.post('/api/auth/login', json={'username': 'student1', 'password': SIGNUP['password']}).status_code == 429


def test_invalid_signup_attempts_are_rate_limited(anon_client):
    c = anon_client
    csrf(c)
    for _ in range(5):
        assert c.post('/api/auth/register', json={**SIGNUP, 'role':'admin'}).status_code == 422
    assert c.post('/api/auth/register', json=SIGNUP).status_code == 429


def test_missing_and_duplicate_student_id(anon_client):
    c = anon_client
    csrf(c)
    missing = {key:value for key,value in SIGNUP.items() if key != 'student_id'}
    response = c.post('/api/auth/register', json=missing)
    assert response.status_code == 422 and '학번' in response.json()['detail']
    assert register(c).status_code == 201
    duplicate = register(c, username='student2')
    assert duplicate.status_code == 409 and duplicate.json()['detail'] == '이미 가입된 학번입니다.'
    assert register(c, username='student2', student_id='01234568').status_code == 201
    # Student IDs are never added to public user summaries or item responses.
    assert 'student_id' not in c.get('/api/auth/me').text
    assert '01234568' not in c.get('/api/items').text


def test_concurrent_student_id_registration_allows_only_one_account(anon_client):
    from fastapi.testclient import TestClient
    actors = [TestClient(anon_client.app) for _ in range(2)]
    for actor in actors:
        csrf(actor)
    def signup(index):
        return actors[index].post('/api/auth/register', json={**SIGNUP, 'username':f'student{index}'}).status_code
    with ThreadPoolExecutor(max_workers=2) as pool:
        assert sorted(pool.map(signup, range(2))) == [201,409]
    with anon_client.app.state.session_factory() as db:
        assert db.scalar(select(func.count()).select_from(User)) == 1


def test_csrf_tokens_cannot_be_reused_between_sessions(anon_client, payload):
    c = anon_client
    a, b = account_headers(c, 'first'), account_headers(c, 'second')
    assert c.post('/api/items', headers={**a, 'X-CSRF-Token':b['X-CSRF-Token']}, json=payload).status_code == 403


def test_two_accounts_cross_device_private_permissions_and_admin(anon_client, payload):
    c = anon_client
    a, b, admin = [account_headers(c, name, role) for name, role in
                   [('first', 'user'), ('second', 'user'), ('administrator', 'admin')]]
    answers = {'color':'pink','brand':'apple','material':'silicone','scratch':'yes','sticker':'no','engraving':'no'}
    body = {**payload, 'author': '사칭', 'author_user_id': 99999,
            'verification': {'profile_id':'earbuds', 'answers':answers}}
    saved = c.post('/api/items', headers=a, json=body).json()
    item_id = saved['id']; path = f'/api/items/{item_id}'
    assert saved['author'] == '테스트 사용자'
    for actor in (b, admin):
        assert c.get(path + '/ownership/settings', headers=actor).status_code == 403
        assert c.put(path + '/ownership/settings', headers=actor, json={
            'profile_id':'earbuds','answers':answers,'expected_revision':1}).status_code == 403
    assert c.put(path, headers=b, json=payload).status_code == 403
    assert c.put(path, headers=admin, json=payload).status_code == 200
    assert c.delete(path, headers=b).status_code == 403
    assert c.patch(path+'/status', headers=b, json={'status':'resolved'}).status_code == 403
    assert c.get('/api/items/admin/list', headers=b).status_code == 403
    assert c.get('/api/items/admin/list').status_code == 401
    assert 'answers' not in c.get('/api/items/admin/list', headers=admin).text
    assert c.get('/api/items?mine=true', headers=b).json() == []
    device = account_headers(c, 'first')
    assert c.get('/api/items?mine=true', headers=device).json()[0]['id'] == item_id
    assert c.get(path+'/ownership/settings', headers=device).json()['answers'] == answers
    for _ in range(5):
        assert c.post(path+'/ownership/check', headers=b, json={'revision':1,'answers':answers}).status_code == 201
    again = account_headers(c, 'second')
    assert c.post(path+'/ownership/check', headers=again, json={'revision':1,'answers':answers}).status_code == 429
    assert c.get(path+'/ownership/latest', headers=a).json() is None
    with c.app.state.session_factory() as db:
        assert all(attempt.user_id for attempt in db.scalars(select(OwnershipAttempt)))
    assert c.patch(path+'/status', headers=admin, json={'status':'resolved'}).status_code == 200
    assert c.delete(path, headers=admin).status_code == 204


def test_explicit_legacy_import_is_atomic_and_preserves_data(anon_client, payload, png):
    c = anon_client
    a, b = account_headers(c, 'first'), account_headers(c, 'second')
    image = c.app.state.upload_dir / 'legacy.png'; image.write_bytes(png)
    with c.app.state.session_factory() as db:
        legacy = Item(**payload, owner_token_hash=token_hash('a'*64), image_path='/static/uploads/legacy.png')
        no_token = Item(**payload)
        db.add_all([legacy, no_token]); db.commit(); item_id = legacy.id; other_id = no_token.id
    assert c.get('/api/items?mine=true', headers=a).json() == []
    token_headers = {**a, 'X-Owner-Token':'a'*64}
    assert c.put(f'/api/items/{item_id}', headers=token_headers, json=payload).status_code == 403
    assert c.post('/api/items/import-legacy', headers={**a, 'X-Owner-Token':'b'*64}).json()['imported_count'] == 0
    def claim(actor):
        return c.post('/api/items/import-legacy', headers={**actor, 'X-Owner-Token':'a'*64}).json()['imported_count']
    with ThreadPoolExecutor(max_workers=2) as pool:
        assert sorted(pool.map(claim, (a,b))) == [0,1]
    with c.app.state.session_factory() as db:
        row = db.get(Item, item_id)
        winner = a if c.get(f'/api/items/{item_id}', headers=a).json()['is_mine'] else b
        assert row.author_user_id is not None and row.owner_token_hash is None
        assert db.get(Item, other_id).author_user_id is None
        assert db.scalar(select(func.count()).select_from(Item)) == 2
    assert claim(winner) == 0
    assert c.get('/static/uploads/legacy.png').status_code == 401
    assert c.get('/static/uploads/legacy.png', headers=winner).content == png
    assert image.read_bytes() == png
    assert c.delete(f'/api/items/{item_id}', headers={'X-Owner-Token':'a'*64}).status_code == 401


def test_admin_command_does_not_promote_existing_user(anon_client):
    from scripts.create_admin import create_admin
    with anon_client.app.state.session_factory() as db:
        admin = create_admin(db, 'campus_admin', '관리자', 'test-admin-password', 'test-admin-password')
        assert admin.role == 'admin'
        with pytest.raises(ValueError):
            create_admin(db, 'campus_admin', '관리자', 'test-admin-password', 'test-admin-password')


def test_anonymous_public_and_protected_endpoints(anon_client, payload, png):
    c = anon_client
    for path in ('/', '/login', '/signup', '/api/items', '/api/ownership/profiles'):
        assert c.get(path).status_code == 200
    csrf(c)
    assert c.post('/api/items', json=payload).status_code == 401
    for path in ('/api/images', '/api/images/analyze'):
        assert c.post(path, files={'file':('test.png',png,'image/png')}).status_code == 401
    assert c.get('/api/items?mine=true').status_code == 401
    assert c.get('/api/items/1/ownership/challenge').status_code == 401
