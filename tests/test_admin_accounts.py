import pytest
from sqlalchemy import func, select

from conftest import account_headers
from models import Item, ItemVerification, LoginSession, OwnershipAttempt, User
from services.auth import now


@pytest.fixture
def actors(anon_client):
    headers = {name: account_headers(anon_client, name, 'admin' if name == 'administrator' else 'user')
               for name in ('administrator', 'student_a', 'student_b')}
    with anon_client.app.state.session_factory() as db:
        ids = {user.username:user.id for user in db.scalars(select(User))}
        db.get(User, ids['student_a']).student_id = '01234567'
        db.get(User, ids['student_b']).student_id = '01234568'
        db.commit()
    return headers, ids


def test_admin_list_is_private_paginated_and_excludes_secrets(anon_client, actors):
    c = anon_client; headers, ids = actors
    path = '/api/admin/users'
    assert c.get(path).status_code == 401
    assert c.get(path, headers=headers['student_a']).status_code == 403
    response = c.get(path, headers=headers['administrator'])
    assert response.status_code == 200 and 'no-store' in response.headers['cache-control']
    assert {row['id'] for row in response.json()} == {ids['student_a'], ids['student_b']}
    assert response.json()[1]['student_id'] == '01234567'
    assert all(set(row) == {'id','username','display_name','role','student_id'} for row in response.json())
    assert len(c.get(path+'?limit=1', headers=headers['administrator']).json()) == 1
    assert c.get(path+'?offset=100', headers=headers['administrator']).json() == []


def test_account_edit_updates_identity_revokes_all_devices_and_preserves_ownership(anon_client, actors, payload):
    c = anon_client; headers, ids = actors
    device = account_headers(c, 'student_a')
    item = c.post('/api/items', headers=headers['student_a'], json=payload).json()
    with c.app.state.session_factory() as db:
        password_hash = db.get(User, ids['student_a']).password_hash
    response = c.put(f"/api/admin/users/{ids['student_a']}", headers=headers['administrator'],
                     json={'username':'RENAMED_STUDENT','display_name':'수정 이름','student_id':'00123456'})
    assert response.status_code == 200, response.text
    assert response.json()['username'] == 'renamed_student' and response.json()['student_id'] == '00123456'
    for old_device in (headers['student_a'], device):
        assert c.get('/api/auth/me', headers=old_device).json()['user'] is None
        assert c.delete(f"/api/items/{item['id']}", headers=old_device).status_code == 401
    with c.app.state.session_factory() as db:
        user = db.get(User, ids['student_a'])
        assert user.password_hash == password_hash and user.role == 'user'
        assert db.scalar(select(func.count()).select_from(LoginSession).where(LoginSession.user_id==user.id)) == 0
        assert db.get(Item, item['id']).author_user_id == user.id
    token = c.get('/api/auth/csrf').json()['csrf_token']
    assert c.post('/api/auth/login', headers={'X-CSRF-Token':token}, json={
        'username':'student_a','password':'test-password-123'}).status_code == 401
    assert c.post('/api/auth/login', headers={'X-CSRF-Token':token}, json={
        'username':'renamed_student','password':'test-password-123'}).status_code == 200
    assert c.get('/api/items?mine=true').json()[0]['id'] == item['id']


@pytest.mark.parametrize('change', [
    {'username':'a'}, {'username':'a'*33}, {'display_name':' '}, {'display_name':'가'*51},
    {'student_id':'1234'}, {'student_id':12345678}, {'student_id':'１２３４５６７８'},
    {'role':'admin'}, {'password':'do-not-leak-this-password'}, {'id':1},
])
def test_invalid_edits_and_role_or_password_injection_are_rejected(anon_client, actors, change):
    c = anon_client; headers, ids = actors
    response = c.put(f"/api/admin/users/{ids['student_a']}", headers=headers['administrator'],
                     json={'username':'student_a','display_name':'이름', **change})
    assert response.status_code == 422 and 'do-not-leak-this-password' not in response.text
    assert c.get('/api/auth/me', headers=headers['student_a']).json()['user']['role'] == 'user'


def test_duplicate_identity_conflicts_roll_back_without_revoking_sessions(anon_client, actors):
    c = anon_client; headers, ids = actors
    path = f"/api/admin/users/{ids['student_a']}"
    for change in ({'username':'student_b'}, {'student_id':'01234568'}):
        response = c.put(path, headers=headers['administrator'], json={
            'username':'student_a','display_name':'잘못된 변경', **change})
        assert response.status_code == 409
    assert c.get('/api/auth/me', headers=headers['student_a']).json()['user']['display_name'] == '테스트 사용자'


def test_accounts_cannot_be_changed_by_regular_users_or_without_csrf(anon_client, actors):
    c = anon_client; headers, ids = actors; path = f"/api/admin/users/{ids['student_b']}"
    body = {'username':'new_student','display_name':'사칭'}
    for actor in ('student_a','student_b'):
        assert c.put(path, headers=headers[actor], json=body).status_code == 403
        assert c.request('DELETE', path, headers=headers[actor], json={'confirm_username':'student_b'}).status_code == 403
    assert c.put(path, headers={**headers['administrator'],'X-CSRF-Token':''}, json=body).status_code == 403
    assert c.request('DELETE', path, headers={**headers['administrator'],'X-CSRF-Token':''},
                     json={'confirm_username':'student_b'}).status_code == 403


def test_admin_accounts_and_self_are_protected(anon_client, actors):
    c = anon_client; headers, ids = actors
    another_admin = account_headers(c, 'second_admin', 'admin')
    with c.app.state.session_factory() as db:
        other_id = db.scalar(select(User.id).where(User.username=='second_admin'))
    for target, username in ((ids['administrator'],'administrator'),(other_id,'second_admin')):
        path = f'/api/admin/users/{target}'
        assert c.put(path, headers=headers['administrator'], json={'username':'changed','display_name':'변경'}).status_code == 403
        assert c.request('DELETE', path, headers=headers['administrator'], json={'confirm_username':username}).status_code == 403
    assert c.get('/api/auth/me', headers=another_admin).json()['user']['role'] == 'admin'


def test_delete_preserves_reports_photos_verification_and_blocks_old_and_new_login(anon_client, actors, payload, png):
    c = anon_client; headers, ids = actors
    device = account_headers(c, 'student_a')
    upload = c.post('/api/images', headers=headers['student_a'], files={'file':('item.png',png,'image/png')}).json()['image_path']
    answers = {'color':'pink','brand':'apple','material':'silicone','scratch':'yes','sticker':'no','engraving':'no'}
    item = c.post('/api/items', headers=headers['student_a'], json={**payload,'image_path':upload,
        'verification':{'profile_id':'earbuds','answers':answers}}).json()
    with c.app.state.session_factory() as db:
        db.add(OwnershipAttempt(item_id=item['id'],user_id=ids['student_a'],claimant_hash='a'*64,address_hash='b'*64,
                                revision=1,kind='mismatch',match=None,created_at=now()))
        db.commit()
    path = f"/api/admin/users/{ids['student_a']}"
    assert c.request('DELETE',path,headers=headers['administrator'],json={'confirm_username':'wrong'}).status_code == 409
    assert c.get('/api/auth/me',headers=device).json()['user'] is not None
    response = c.request('DELETE',path,headers=headers['administrator'],json={'confirm_username':'student_a'})
    assert response.status_code == 204, response.text
    assert all(row['id'] != ids['student_a'] for row in c.get('/api/admin/users',headers=headers['administrator']).json())
    for old_device in (headers['student_a'],device):
        assert c.get('/api/auth/me',headers=old_device).json()['user'] is None
        assert c.get('/api/items?mine=true',headers=old_device).status_code == 401
    assert c.get(upload).status_code == 401
    assert c.get(upload,headers=headers['administrator']).content == png
    assert c.get(f"/api/items/{item['id']}").status_code == 200
    with c.app.state.session_factory() as db:
        assert db.get(User,ids['student_a']).deleted_at is not None
        assert db.get(Item,item['id']).author_user_id == ids['student_a']
        assert db.get(ItemVerification,item['id']).reference == answers
        assert db.scalar(select(OwnershipAttempt)).user_id == ids['student_a']
        assert db.scalar(select(func.count()).select_from(LoginSession).where(LoginSession.user_id==ids['student_a'])) == 0
    token = c.get('/api/auth/csrf').json()['csrf_token']
    assert c.post('/api/auth/login',headers={'X-CSRF-Token':token},json={'username':'student_a','password':'test-password-123'}).status_code == 401
    for username, student_id in (('student_a','11111111'),('replacement','01234567')):
        assert c.post('/api/auth/register',headers={'X-CSRF-Token':token},json={
            'username':username,'student_id':student_id,'display_name':'새 계정',
            'password':'test-password-123','password_confirm':'test-password-123'}).status_code == 409
    assert c.request('DELETE',path,headers=headers['administrator'],json={'confirm_username':'student_a'}).status_code == 404
    assert c.patch(f"/api/items/{item['id']}/status",headers=headers['administrator'],json={'status':'resolved'}).status_code == 200


def test_admin_can_edit_other_reports_without_changing_owner_or_private_answers(anon_client, actors, payload):
    c = anon_client; headers, ids = actors
    answers = {'color':'pink','brand':'apple','material':'silicone','scratch':'yes','sticker':'no','engraving':'no'}
    item = c.post('/api/items',headers=headers['student_a'],json={**payload,
        'verification':{'profile_id':'earbuds','answers':answers}}).json()
    path = f"/api/items/{item['id']}"
    response = c.put(path,headers=headers['administrator'],json={**payload,'title':'관리자가 수정한 제목','author':'관리자 사칭'})
    assert response.status_code == 200 and response.json()['is_mine'] is False
    assert response.json()['author'] == item['author']
    assert response.json()['title'] == '관리자가 수정한 제목'
    assert c.get(path+'/ownership/settings',headers=headers['administrator']).status_code == 403
    assert c.put(path+'/ownership/settings',headers=headers['administrator'],json={
        'profile_id':'earbuds','answers':answers,'expected_revision':1}).status_code == 403
    assert c.get(path+'/ownership/settings',headers=headers['student_a']).json()['answers'] == answers
    with c.app.state.session_factory() as db:
        assert db.get(Item,item['id']).author_user_id == ids['student_a']


def test_missing_account_returns_404(anon_client, actors):
    c = anon_client; headers, _ = actors
    assert c.put('/api/admin/users/99999',headers=headers['administrator'],json={'username':'missing','display_name':'없음'}).status_code == 404
    assert c.request('DELETE','/api/admin/users/99999',headers=headers['administrator'],json={'confirm_username':'missing'}).status_code == 404


def test_admin_reference_is_explicit_read_only_private_and_hidden_from_public(anon_client, actors, payload):
    c = anon_client; headers, _ = actors
    answers = {'color':'pink','brand':'apple','material':'silicone','scratch':'yes','sticker':'no','engraving':'no'}
    item = c.post('/api/items',headers=headers['student_a'],json={**payload,
        'verification':{'profile_id':'earbuds','answers':answers}}).json()
    path = f"/api/admin/items/{item['id']}/ownership/reference"
    assert c.get(path).status_code == 401
    for actor in ('student_a','student_b'):
        assert c.get(path,headers=headers[actor]).status_code == 403
    result = c.get(path,headers=headers['administrator'])
    assert result.status_code == 200 and result.json()['answers'] == answers
    assert 'no-store' in result.headers['cache-control']
    for public in ('/api/items',f"/api/items/{item['id']}"):
        assert '"answers"' not in c.get(public).text
        assert '"reference"' not in c.get(public,headers=headers['administrator']).text
    assert c.get('/api/admin/items/99999/ownership/reference',headers=headers['administrator']).status_code == 404
    assert c.put(f"/api/items/{item['id']}/ownership/settings",headers=headers['administrator'],json={
        'profile_id':'earbuds','answers':answers,'expected_revision':1}).status_code == 403
    c.patch(f"/api/items/{item['id']}/status",headers=headers['administrator'],json={'status':'resolved'})
    assert c.get(path,headers=headers['administrator']).json()['answers'] == answers


def test_reference_without_answers_is_empty(anon_client, actors, payload):
    c = anon_client; headers, _ = actors
    item = c.post('/api/items',headers=headers['student_a'],json={**payload,'keywords':[],'report_type':'lost'}).json()
    assert c.get(f"/api/admin/items/{item['id']}/ownership/reference",headers=headers['administrator']).json()['answers'] == {}


def test_password_reset_hashes_new_value_revokes_all_sessions_and_preserves_data(anon_client, actors, payload):
    from services.auth import password_hasher
    c = anon_client; headers, ids = actors
    device = account_headers(c,'student_a')
    item = c.post('/api/items',headers=headers['student_a'],json=payload).json()
    new_password = 'new-test-password-456'
    response = c.post(f"/api/admin/users/{ids['student_a']}/password",headers=headers['administrator'],json={
        'confirm_username':'student_a','password':new_password,'password_confirm':new_password})
    assert response.status_code == 204 and response.content == b''
    for actor in (headers['student_a'],device):
        assert c.get('/api/auth/me',headers=actor).json()['user'] is None
        assert c.get('/api/items?mine=true',headers=actor).status_code == 401
    with c.app.state.session_factory() as db:
        user = db.get(User,ids['student_a'])
        assert user.password_hash.startswith('$argon2id$') and new_password not in user.password_hash
        assert password_hasher.verify(user.password_hash,new_password)
        assert db.scalar(select(func.count()).select_from(LoginSession).where(LoginSession.user_id==user.id)) == 0
        assert db.get(Item,item['id']).author_user_id == user.id
    admin_list = c.get('/api/admin/users',headers=headers['administrator'])
    assert new_password not in admin_list.text and 'password' not in admin_list.text
    token = c.get('/api/auth/csrf').json()['csrf_token']
    assert c.post('/api/auth/login',headers={'X-CSRF-Token':token},json={'username':'student_a','password':'test-password-123'}).status_code == 401
    assert c.post('/api/auth/login',headers={'X-CSRF-Token':token},json={'username':'student_a','password':new_password}).status_code == 200
    assert c.get('/api/items?mine=true').json()[0]['id'] == item['id']


@pytest.mark.parametrize('change', [
    {'password':'short'}, {'password':'x'*129}, {'password_confirm':'different-password'},
    {'password':12345678901}, {'password_confirm':None}, {'role':'admin'},
])
def test_invalid_password_reset_never_echoes_password_or_revokes_sessions(anon_client, actors, change):
    c = anon_client; headers, ids = actors
    new_password = 'do-not-echo-this-password'
    response = c.post(f"/api/admin/users/{ids['student_a']}/password",headers=headers['administrator'],json={
        'confirm_username':'student_a','password':new_password,'password_confirm':new_password,**change})
    assert response.status_code == 422 and new_password not in response.text
    assert c.get('/api/auth/me',headers=headers['student_a']).json()['user'] is not None


def test_password_reset_is_admin_and_csrf_protected_with_target_confirmation(anon_client, actors):
    c = anon_client; headers, ids = actors
    body = {'confirm_username':'student_a','password':'new-test-password-123','password_confirm':'new-test-password-123'}
    path = f"/api/admin/users/{ids['student_a']}/password"
    assert c.post(path,json=body).status_code == 401
    for actor in ('student_a','student_b'):
        assert c.post(path,headers=headers[actor],json=body).status_code == 403
    assert c.post(path,headers={**headers['administrator'],'X-CSRF-Token':''},json=body).status_code == 403
    assert c.post(path,headers=headers['administrator'],json={**body,'confirm_username':'student_b'}).status_code == 409
    assert c.post(f"/api/admin/users/{ids['administrator']}/password",headers=headers['administrator'],json={**body,'confirm_username':'administrator'}).status_code == 403
    assert c.post('/api/admin/users/99999/password',headers=headers['administrator'],json=body).status_code == 404
    c.request('DELETE',f"/api/admin/users/{ids['student_a']}",headers=headers['administrator'],json={'confirm_username':'student_a'})
    assert c.post(path,headers=headers['administrator'],json=body).status_code == 404


def test_login_in_flight_during_password_reset_cannot_restore_old_access(anon_client, actors, monkeypatch):
    from routers import auth
    from services.auth import password_hasher
    from sqlalchemy import delete, update
    c = anon_client; _, ids = actors
    original_verify = auth.verify_password
    def verify_then_reset(encoded, password):
        verified = original_verify(encoded, password)
        with c.app.state.session_factory() as db:
            db.execute(update(User).where(User.id==ids['student_a']).values(
                password_hash=password_hasher.hash('replacement-password-456')))
            db.execute(delete(LoginSession).where(LoginSession.user_id==ids['student_a']))
            db.commit()
        return verified
    monkeypatch.setattr(auth,'verify_password',verify_then_reset)
    token = c.get('/api/auth/csrf').json()['csrf_token']
    response = c.post('/api/auth/login',headers={'X-CSRF-Token':token},json={
        'username':'student_a','password':'test-password-123'})
    assert response.status_code == 401
    with c.app.state.session_factory() as db:
        assert db.scalar(select(func.count()).select_from(LoginSession).where(LoginSession.user_id==ids['student_a'])) == 0
