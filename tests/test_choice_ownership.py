"""Photo suggestions, author corrections and the real button-based challenge."""
import json
from types import SimpleNamespace

import pytest

from schemas import ImageAnalysis, VerificationDraft
from services.ownership_check import common_profile, profile_for, suggest_verification
from test_gemini import provider


ANSWERS = dict(color='white', material='plastic', scratch='yes', sticker='no', engraving='no')


def test_ai_analyzes_a_bottle_with_common_choices_and_leaves_unseen_answers_blank(provider, png):
    from services import gemini
    provider.return_value = SimpleNamespace(text=json.dumps(dict(
        title='하얀색 플라스틱 병', category='병', color='흰색', keywords=['플라스틱'],
        verification=dict(profile_id='universal', answers={'color': 'white', 'material': 'plastic'}))))
    result = gemini.analyze_image(png, 'image/png')
    assert result.verification.profile_id == 'universal'
    assert result.verification.answers == {'color': 'white', 'material': 'plastic'}
    prompt = provider.call_args.kwargs['contents'][0]
    assert '종류를 제한하지 마세요' in prompt
    for field in profile_for('universal')['fields']:
        assert field['id'] in prompt


def test_unknown_ai_choice_is_rejected(provider, png):
    from fastapi import HTTPException
    from services import gemini
    provider.return_value = SimpleNamespace(text=json.dumps(dict(title='지갑', category='지갑',
        keywords=['가죽'], verification=dict(profile_id='universal', answers={'material': 'invented'}))))
    with pytest.raises(HTTPException) as error:
        gemini.analyze_image(png, 'image/png')
    assert error.value.status_code == 502


def test_existing_ai_features_offer_draft_without_guessing_absent_details():
    draft = suggest_verification(SimpleNamespace(title='검정 반지갑', category='지갑',
        color='블랙', material='레더', keywords=['반지갑', '스티커 없음'], description=None))
    assert draft == {'profile_id': 'universal', 'answers': {
        'color': 'black', 'material': 'leather', 'sticker': 'no'}}


def test_author_can_replace_legacy_text_with_choices_and_revoke_old_pass(anon_client, OWNER, CLAIMANT, payload):
    c = anon_client
    item = c.post('/api/items', headers=OWNER, json=payload).json()
    path = f"/api/items/{item['id']}/ownership"
    waiting = c.get(path+'/challenge?choice=true', headers=CLAIMANT).json()
    assert waiting['requires_setup'] is True
    assert waiting['fields'] == profile_for('universal')['fields']
    assert all('options' in field and field.get('input') != 'text' for field in waiting['fields'])
    assert 'suggested_verification' not in waiting and 'answers' not in waiting
    assert c.post(path+'/check', headers=CLAIMANT,
        json={'revision': 1, 'answers': ANSWERS, 'choice': True}).status_code == 409
    settings = c.get(path+'/settings', headers=OWNER).json()
    assert settings['suggested_verification']['profile_id'] == 'universal'
    assert c.get(path+'/settings', headers=CLAIMANT).status_code == 403
    saved = c.put(path+'/settings', headers=OWNER, json={
        'profile_id': 'universal', 'answers': ANSWERS, 'expected_revision': 1})
    assert saved.status_code == 200
    challenge = c.get(path+'/challenge?choice=true', headers=CLAIMANT).json()
    assert challenge['requires_setup'] is False
    assert challenge['fields'] == profile_for('universal')['fields']
    result = c.post(path+'/check', headers=CLAIMANT,
        json={'revision': 2, 'answers': ANSWERS, 'choice': True})
    assert result.status_code == 201 and result.json()['kind'] == 'secondary'
    assert c.get(f"/api/items/{item['id']}", headers=CLAIMANT).json()['characteristics_locked'] is False
    edit = c.put(f"/api/items/{item['id']}", headers=OWNER, json={**payload,
        'verification': {'profile_id': 'universal', 'answers': {**ANSWERS, 'color': 'red'}},
        'expected_verification_revision': 2})
    assert edit.status_code == 200, edit.text
    assert c.get(f"/api/items/{item['id']}", headers=CLAIMANT).json()['characteristics_locked'] is True
    assert c.post(path+'/check', headers=CLAIMANT,
        json={'revision': 2, 'answers': ANSWERS, 'choice': True}).status_code == 409
    assert c.put(f"/api/items/{item['id']}", headers=OWNER, json={**payload,
        'verification': {'profile_id': 'universal', 'answers': ANSWERS},
        'expected_verification_revision': 2}).status_code == 409
    assert c.get(path+'/settings', headers=OWNER).json()['answers']['color'] == 'red'


def test_photo_draft_is_editable_before_registration_and_not_exposed(anon_client, OWNER, CLAIMANT, payload, png, monkeypatch):
    from routers import ai_vision
    analysis = ImageAnalysis(title='플라스틱 병', category='병', color='흰색', keywords=['원통형'],
        verification=VerificationDraft(profile_id='universal', answers={**ANSWERS, 'brand': '락앤락'}))
    monkeypatch.setattr(ai_vision, 'analyze_image', lambda *_: analysis)
    c = anon_client
    response = c.post('/api/images/analyze', headers=OWNER, files={'file': ('photo.png', png, 'image/png')})
    assert response.status_code == 201, response.text
    draft = response.json()['verification']
    assert draft['answers'] == {**ANSWERS, 'brand': '락앤락'}
    draft['answers']['brand'] = '스탠리'
    item = c.post('/api/items', headers=OWNER, json={**payload, 'title': '플라스틱 병', 'category': '병',
        'image_path': response.json()['image_path'], 'verification': draft}).json()
    path = f"/api/items/{item['id']}/ownership"
    assert c.get(path+'/settings', headers=OWNER).json()['answers']['brand'] == '스탠리'
    public = c.get(f"/api/items/{item['id']}", headers=CLAIMANT).json()
    assert public['keywords'] == [] and public['material'] is None
    challenge = c.get(path+'/challenge?choice=true', headers=CLAIMANT).json()
    assert challenge['fields'] == common_profile(draft['answers'])['fields']
    assert 'answers' not in challenge
    result = c.post(path+'/check', headers=CLAIMANT, json={
        'revision': 1, 'answers': draft['answers'], 'choice': True}).json()
    assert result['kind'] == 'secondary'


def test_reanalyzing_registered_photo_requires_owner_and_does_not_save(anon_client, OWNER, CLAIMANT, payload, png, monkeypatch):
    from routers import ownership_check
    c = anon_client
    photo = c.post('/api/images', headers=OWNER, files={'file': ('photo.png', png, 'image/png')}).json()
    item = c.post('/api/items', headers=OWNER, json={**payload, **photo,
        'verification': {'profile_id': 'universal', 'answers': ANSWERS}}).json()
    calls = []
    def analyze(data, mime):
        calls.append((data, mime))
        return ImageAnalysis(title='병', category='병', keywords=['스티커'],
            verification=VerificationDraft(profile_id='universal', answers={'sticker': 'yes'}))
    monkeypatch.setattr(ownership_check, 'analyze_image', analyze)
    path = f"/api/items/{item['id']}/ownership"
    assert c.post(path+'/suggestion', headers=CLAIMANT).status_code == 403
    assert calls == []
    assert c.post(path+'/suggestion', headers=OWNER).json()['answers'] == {'sticker': 'yes'}
    assert calls == [(png, 'image/png')]
    saved = c.get(path+'/settings', headers=OWNER).json()
    assert saved['answers'] == ANSWERS and saved['revision'] == 1


@pytest.mark.parametrize('category', ['병', '우산', '책', '문구', '휴대전화', '화분', '기타'])
def test_all_item_categories_use_common_questions_without_brand_when_unidentified(anon_client, OWNER, CLAIMANT, payload, category):
    c = anon_client
    response = c.post('/api/items', headers=OWNER, json={**payload, 'title': category, 'category': category,
        'verification': {'profile_id': 'universal', 'answers': ANSWERS}})
    assert response.status_code == 201, response.text
    item = response.json()
    challenge = c.get(f"/api/items/{item['id']}/ownership/challenge?choice=true", headers=CLAIMANT).json()
    assert [field['id'] for field in challenge['fields']] == ['color', 'material', 'scratch', 'sticker', 'engraving']
    assert challenge['requires_setup'] is False
    result = c.post(f"/api/items/{item['id']}/ownership/check", headers=CLAIMANT, json={
        'revision': 1, 'choice': True, 'answers': ANSWERS})
    assert result.status_code == 201 and result.json()['kind'] == 'secondary'


def test_identified_brand_is_optional_supports_arbitrary_names_and_is_core(anon_client, OWNER, CLAIMANT, payload):
    c = anon_client
    answers = {**ANSWERS, 'brand': '새로운브랜드'}
    response = c.post('/api/items', headers=OWNER, json={**payload, 'category': '텀블러',
        'verification': {'profile_id': 'universal', 'answers': answers}})
    assert response.status_code == 201, response.text
    path = f"/api/items/{response.json()['id']}/ownership"
    challenge = c.get(path+'/challenge?choice=true', headers=CLAIMANT).json()
    assert [field['id'] for field in challenge['fields']] == ['color', 'brand', 'material', 'scratch', 'sticker', 'engraving']
    brand = challenge['fields'][1]
    assert '새로운브랜드' in [option['value'] for option in brand['options']]
    wrong = next(option['value'] for option in brand['options'] if option['value'] != answers['brand'])
    result = c.post(path+'/check', headers=CLAIMANT, json={'revision': 1, 'choice': True,
        'answers': {**answers, 'brand': wrong}})
    assert result.status_code == 201 and result.json()['kind'] == 'mismatch'
    result = c.post(path+'/check', headers=CLAIMANT, json={'revision': 1, 'choice': True,
        'answers': {**answers, 'sticker': 'yes'}})
    assert result.json()['kind'] == 'secondary' and result.json()['match'] == 'additional'
    saved = c.put(path+'/settings', headers=OWNER, json={'profile_id': 'universal', 'answers': ANSWERS,
        'expected_revision': 1})
    assert saved.status_code == 200
    assert 'brand' not in [field['id'] for field in c.get(path+'/challenge?choice=true', headers=CLAIMANT).json()['fields']]


def test_ai_identified_brand_is_used_for_any_kind_of_item(provider, png):
    from services import gemini
    provider.return_value = SimpleNamespace(text=json.dumps(dict(title='흰색 병', category='병',
        color='흰색', material='플라스틱', brand='락앤락', keywords=['원통형'])))
    result = gemini.analyze_image(png, 'image/png')
    assert result.verification.answers == {'color': 'white', 'material': 'plastic', 'brand': '락앤락'}


def test_unknown_options_and_direct_brand_input_never_create_false_matches(anon_client, OWNER, CLAIMANT, payload):
    c = anon_client
    answers = {**ANSWERS, 'brand': '락앤락', 'scratch': 'unknown', 'engraving': 'unknown'}
    item = c.post('/api/items', headers=OWNER, json={**payload,
        'verification': {'profile_id': 'universal', 'answers': answers}}).json()
    path = f"/api/items/{item['id']}/ownership"
    challenge = c.get(path+'/challenge?choice=true', headers=CLAIMANT).json()
    assert all(any(option['value'] == 'unknown' for option in field['options']) for field in challenge['fields'])
    assert challenge['fields'][1]['allow_custom'] is True
    for changes, kind in [({'brand': '락 앤 락'}, 'secondary'), ({'brand': 'unknown'}, 'mismatch'),
                          ({'material': 'unknown'}, 'mismatch'), ({'brand': '목록 밖 브랜드'}, 'mismatch')]:
        result = c.post(path+'/check', headers=CLAIMANT, json={'revision': 1, 'choice': True,
            'answers': {**answers, **changes}})
        assert result.status_code == 201, result.text
        assert result.json()['kind'] == kind
    assert c.post(path+'/check', headers=CLAIMANT, json={'revision': 1, 'choice': True,
        'answers': {**answers, 'brand': ''}}).status_code == 422


def test_unidentified_core_features_require_confirmation_and_unknown_brand_is_omitted(anon_client, OWNER, CLAIMANT, payload):
    c = anon_client
    answers = {**ANSWERS, 'material': 'unknown', 'brand': 'unknown'}
    item = c.post('/api/items', headers=OWNER, json={**payload,
        'verification': {'profile_id': 'universal', 'answers': answers}}).json()
    path = f"/api/items/{item['id']}/ownership"
    saved = c.get(path+'/settings', headers=OWNER).json()
    assert 'brand' not in saved['answers']
    challenge = c.get(path+'/challenge?choice=true', headers=CLAIMANT).json()
    assert challenge['requires_setup'] is True
    assert 'brand' not in [field['id'] for field in challenge['fields']]
    assert c.post(path+'/check', headers=CLAIMANT, json={'revision': 1, 'choice': True,
        'answers': saved['answers']}).status_code == 409
