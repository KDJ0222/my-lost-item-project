from datetime import timedelta

import pytest
from sqlalchemy import select

from conftest import account_headers
from models import Item, LoginSession, UploadedImage, User
from services.auth import now
from services.ownership import token_hash


ANSWERS = {'color':'pink','brand':'apple','material':'silicone','scratch':'yes','sticker':'no','engraving':'no'}


@pytest.fixture
def actors(anon_client):
    return {name:account_headers(anon_client,name,'admin' if name=='administrator' else 'user')
            for name in ('reporter','claimant','stranger','administrator')}


def report(c, actors, payload, png, **extra):
    image = c.post('/api/images',headers=actors['reporter'],files={'file':('photo.png',png,'image/png')}).json()['image_path']
    item = c.post('/api/items',headers=actors['reporter'],json={**payload,'image_path':image,
        'verification':{'profile_id':'earbuds','answers':ANSWERS}, **extra})
    assert item.status_code == 201, item.text
    return item.json(), image


def verify(c, actor, item_id, *, revision=1, answers=None):
    return c.post(f'/api/items/{item_id}/ownership/check',headers=actor,json={
        'revision':revision,'answers':answers or ANSWERS})


def test_public_list_detail_and_direct_urls_are_protected(anon_client, actors, payload, png):
    c=anon_client; item,image=report(c,actors,payload,png)
    for path in ('/api/items',f"/api/items/{item['id']}"):
        for actor in (None,actors['claimant'],actors['stranger']):
            response=c.get(path,headers=actor)
            row=response.json()[0] if isinstance(response.json(),list) else response.json()
            assert row['image_path'] is None and row['image_locked'] is True and row['has_image'] is True
            assert image not in response.text
    assert c.get(image).status_code == 401
    assert c.get(image,headers={'X-Owner-Token':'a'*64}).status_code == 401
    for actor in ('claimant','stranger'):
        assert c.get(image,headers=actors[actor]).status_code == 403
        assert c.head(image,headers=actors[actor]).status_code == 403
        assert c.get(image,headers={**actors[actor],'Range':'bytes=0-15'}).status_code == 403
        assert c.get(image+'?passed=true&role=admin',headers=actors[actor]).status_code == 403
    for actor in ('reporter','administrator'):
        response=c.get(image,headers=actors[actor])
        assert response.content == png and 'no-store' in response.headers['cache-control']
        assert c.get(f"/api/items/{item['id']}",headers=actors[actor]).json()['image_path'] == image
    assert c.get('/assets/uploads/'+image.rsplit('/',1)[-1],headers=actors['claimant']).status_code == 404


@pytest.mark.parametrize('answers,match',[(ANSWERS,'exact'),({**ANSWERS,'scratch':'no'},'additional')])
def test_only_persisted_first_stage_pass_unlocks_photo(anon_client, actors, payload, png, answers, match):
    c=anon_client; item,image=report(c,actors,payload,png)
    mismatch=verify(c,actors['claimant'],item['id'],answers={**ANSWERS,'color':'red'})
    assert mismatch.json()['kind']=='mismatch'
    assert c.get(image,headers=actors['claimant']).status_code == 403
    result=verify(c,actors['claimant'],item['id'],answers=answers)
    assert result.status_code == 201 and result.json()['kind']=='secondary' and result.json()['match']==match
    assert c.get(image,headers=actors['claimant']).content == png
    assert c.get(f"/api/items/{item['id']}",headers=actors['claimant']).json()['image_locked'] is False
    assert c.get(image,headers=actors['stranger']).status_code == 403
    assert c.get('/api/items',headers=actors['stranger']).json()[0]['image_path'] is None
    # Reading from a second device uses the account's persisted pass record.
    other_device=account_headers(c,'claimant')
    assert c.get(image,headers=other_device).content == png
    assert c.post('/api/auth/logout',headers=other_device).status_code == 204
    assert c.get(image,headers=other_device).status_code == 401


def test_new_reference_revision_or_latest_failure_revokes_image_access(anon_client, actors, payload, png):
    c=anon_client; item,image=report(c,actors,payload,png)
    assert verify(c,actors['claimant'],item['id']).status_code == 201
    path=f"/api/items/{item['id']}/ownership/settings"
    assert c.put(path,headers=actors['reporter'],json={'profile_id':'earbuds','answers':ANSWERS,'expected_revision':1}).status_code == 200
    assert c.get(image,headers=actors['claimant']).status_code == 403
    assert c.get(f"/api/items/{item['id']}",headers=actors['claimant']).json()['image_path'] is None
    assert verify(c,actors['claimant'],item['id'],revision=2).status_code == 201
    assert c.get(image,headers=actors['claimant']).content == png
    assert verify(c,actors['claimant'],item['id'],revision=2,answers={**ANSWERS,'brand':'sony'}).status_code == 201
    assert c.get(image,headers=actors['claimant']).status_code == 403


def test_passing_another_item_does_not_unlock_photo(anon_client, actors, payload, png):
    c=anon_client; first,_=report(c,actors,payload,png); second,image=report(c,actors,payload,png)
    assert verify(c,actors['claimant'],first['id']).status_code == 201
    assert c.get(image,headers=actors['claimant']).status_code == 403
    assert c.get(f"/api/items/{second['id']}",headers=actors['claimant']).json()['image_locked'] is True


def test_image_cannot_be_copied_to_own_report_to_bypass_verification(anon_client, actors, payload, png):
    c=anon_client; item,image=report(c,actors,payload,png)
    for actor in ('stranger','claimant'):
        response=c.post('/api/items',headers=actors[actor],json={**payload,'image_path':image})
        assert response.status_code == 403
    own=c.post('/api/items',headers=actors['stranger'],json=payload).json()
    assert c.put(f"/api/items/{own['id']}",headers=actors['stranger'],json={**payload,'image_path':image}).status_code == 403
    assert verify(c,actors['claimant'],item['id']).status_code == 201
    assert c.post('/api/items',headers=actors['claimant'],json={**payload,'image_path':image}).status_code == 403


def test_unregistered_upload_preview_is_uploader_only(anon_client, actors, png):
    c=anon_client
    image=c.post('/api/images',headers=actors['reporter'],files={'file':('photo.png',png,'image/png')}).json()['image_path']
    assert c.get(image).status_code == 401
    assert c.get(image,headers=actors['stranger']).status_code == 403
    assert c.get(image,headers=actors['reporter']).content == png
    with c.app.state.session_factory() as db:
        assert db.get(UploadedImage,image).uploader_user_id == db.scalar(select(User.id).where(User.username=='reporter'))


def test_legacy_photo_preserved_and_unlocked_only_by_explicit_import(anon_client, actors, payload, png):
    c=anon_client; path='/static/uploads/legacy.png'; file=c.app.state.upload_dir/'legacy.png'; file.write_bytes(png)
    with c.app.state.session_factory() as db:
        legacy=Item(**payload,image_path=path,owner_token_hash=token_hash('a'*64))
        db.add(legacy);db.commit();item_id=legacy.id
    assert c.get(path).status_code == 401
    assert c.get(path,headers={**actors['reporter'],'X-Owner-Token':'a'*64}).status_code == 403
    assert c.get(path,headers=actors['administrator']).content == png
    assert c.post('/api/items/import-legacy',headers={**actors['reporter'],'X-Owner-Token':'a'*64}).json()['imported_count']==1
    assert c.get(path,headers=actors['reporter']).content == png
    # An existing legacy filename can still be preserved in a content edit.
    assert c.put(f'/api/items/{item_id}',headers=actors['reporter'],json={**payload,'image_path':path}).status_code == 200
    assert file.read_bytes()==png


def test_lost_or_unconfigured_reports_do_not_leak_photos(anon_client, actors, payload, png):
    c=anon_client
    for extra in ({'verification':None},{'verification':None,'report_type':'lost'}):
        item,image=report(c,actors,payload,png,**extra)
        assert c.get(image,headers=actors['claimant']).status_code == 403
        assert c.get(f"/api/items/{item['id']}").json()['image_locked'] is True
        assert c.get(image,headers=actors['reporter']).content == png


def test_expired_session_is_denied_even_after_passing(anon_client, actors, payload, png):
    c=anon_client;item,image=report(c,actors,payload,png)
    verify(c,actors['claimant'],item['id'])
    with c.app.state.session_factory() as db:
        claimant_id=db.scalar(select(User.id).where(User.username=='claimant'))
        for session in db.scalars(select(LoginSession).where(LoginSession.user_id==claimant_id)):
            session.expires_at=now()-timedelta(seconds=1)
        db.commit()
    assert c.get(image,headers=actors['claimant']).status_code == 401
