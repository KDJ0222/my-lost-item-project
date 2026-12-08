"""Server-side first-stage rules. The catalog contains questions, never answers."""
from datetime import datetime, timezone
from functools import lru_cache
from copy import deepcopy
import json
import re

from fastapi import HTTPException

from config import BASE_DIR
from models import ItemVerification
from services.feature_values import canonical_feature, normalized

REGISTERED_PROFILE = "registered_features"
COMMON_PROFILE = "universal"
FEATURE_POLICY = "2"
REGISTERED_FIELDS = {
    "color": ("물품의 색상은 무엇인가요?", 50),
    "material": ("물품의 재질은 무엇인가요?", 100),
    "keywords": ("물품을 구별할 수 있는 특징은 무엇인가요?", 1100),
    "description": ("물품의 특징을 설명해 주세요.", 3000),
}


def registered_reference(item):
    private_keywords = [part.strip() for value in item.keywords or []
                        for part in re.split(r'[,，\n]+', value) if private_feature(part, item)]
    reference = {}
    if private_keywords:
        reference['keywords'] = ', '.join(private_keywords)
    elif item.description and private_feature(item.description, item):
        reference['description'] = item.description.strip()
    # A public color or item name alone cannot grant access to private data.
    if not reference:
        return {}
    reference['_policy'] = FEATURE_POLICY
    reference.update({key: getattr(item, key).strip() for key in ("color", "material")
                      if getattr(item, key, None) and getattr(item, key).strip()})
    return reference


def public_terms(item):
    terms = {'물건', '물품', '분실물', '습득물', '기타', '없음', '미상', '모름',
             '입니다', '이에요', '예요', '이다', '있어요', '있음', '없어요', '없습니다', '없다'}
    for value in (item.title, item.category, item.color):
        if value:
            terms.add(canonical_feature(value))
            terms.update(canonical_feature(part) for part in re.split(r'[\s,/·|()\-]+', value) if part)
    return sorted((term for term in terms if len(term) >= 2), key=len, reverse=True)


def private_feature(value, item):
    remaining = canonical_feature(value)
    for term in public_terms(item):
        remaining = remaining.replace(term, '')
    remaining = re.sub(r'[^\w가-힣]', '', remaining)
    return remaining if len(remaining) >= 2 else ''


def require_registered_features(item):
    if item.report_type == 'found' and not registered_reference(item):
        raise HTTPException(422, '소유 확인을 위해 공개되는 이름·종류·색상 이외의 구별되는 키워드나 기타 설명을 하나 이상 입력해 주세요.')


def keyword_count(config):
    return min(2, len(keyword_tokens(config.reference.get('keywords', ''))))


def sync_registered_features(item):
    """Use existing report fields; preserve manually configured legacy checks."""
    current = item.verification_profile
    if current and current.profile_id != REGISTERED_PROFILE:
        return
    reference = registered_reference(item) if item.report_type == "found" else {}
    if current:
        if current.reference != reference:
            current.reference = reference
            current.revision += 1
            current.updated_at = datetime.now(timezone.utc)
    elif reference:
        item.verification_profile = ItemVerification(
            profile_id=REGISTERED_PROFILE, reference=reference, revision=1)


def questions_for(config):
    if config.profile_id == COMMON_PROFILE:
        return common_profile(config.reference)
    if config.profile_id != REGISTERED_PROFILE:
        return profile_for(config.profile_id)
    fields = []
    for key, (label, limit) in REGISTERED_FIELDS.items():
        if config.reference.get(key):
            if key == 'keywords':
                hint = f'공개된 이름·종류·색상 이외의 특징을 {keyword_count(config)}개, 쉼표로 구분해 입력해 주세요. 추측한 특징을 추가하면 불일치로 처리됩니다.'
            else:
                hint = ('등록된 설명과 같은 내용으로 입력해 주세요. 띄어쓰기 차이는 무시합니다.'
                        if key == 'description' else '기억나는 특징을 입력해 주세요. 일반적인 색상·재질의 같은 표현과 띄어쓰기 차이를 보정합니다.')
            fields.append({'id': key, 'label': label, 'kind': 'core', 'input': 'text',
                           'max_length': limit, 'hint': hint})
    return {'id': REGISTERED_PROFILE, 'label': '등록된 물품 특징', 'fields': fields}


def keyword_tokens(value):
    return {canonical_feature(part) for part in re.split(r'[,，\n]+', value) if normalized(part)}


def compare_registered(reference, answers):
    expected = {key: value for key, value in reference.items() if key != '_policy'}
    if (reference.get('_policy') != FEATURE_POLICY or not (expected.get('keywords') or expected.get('description'))
            or not set(expected) <= REGISTERED_FIELDS.keys()):
        raise HTTPException(409, '등록된 물품 특징을 다시 확인해 주세요.')
    if set(answers) != set(expected) or any(
        not normalized(value) or len(value) > REGISTERED_FIELDS[key][1]
        for key, value in answers.items()
    ):
        raise HTTPException(422, '모든 문항에 물품의 특징을 입력해 주세요.')

    def matches(key, value):
        if key == 'keywords':
            registered = keyword_tokens(value)
            submitted = keyword_tokens(answers[key])
            return len(submitted) == min(2, len(registered)) and submitted <= registered
        normalize = normalized if key == 'description' else canonical_feature
        return normalize(value) == normalize(answers[key])

    matched = all(matches(key, value) for key, value in expected.items())
    return {'kind': 'secondary' if matched else 'mismatch', 'match': 'exact' if matched else None}


@lru_cache
def catalog():
    return json.loads((BASE_DIR / "resources/ownership-questions.json").read_text(encoding="utf-8"))


def profile_for(profile_id):
    return next((entry for entry in catalog()["profiles"] if entry["id"] == profile_id), None)


def canonical_brand(value):
    brand = value.strip()
    key = normalized(brand)
    if key in {'', '모름', '미상', '없음', '기타', '브랜드없음', '확인불가', 'unknown', 'other', 'none'}:
        return None
    for profile in catalog()['profiles']:
        for field in profile['fields']:
            if field['id'] == 'brand':
                for option in field['options']:
                    if key in {normalized(option['value']), normalized(option['label'])}:
                        return option['label'] if option['value'] != 'other' else None
    return next((name for group in catalog()['brand_groups'] for name in group if normalized(name) == key), brand)


def common_profile(answers=None):
    """Every category shares five questions; an identified brand adds a sixth."""
    profile = deepcopy(profile_for(COMMON_PROFILE))
    brand = (answers or {}).get('brand', '').strip()
    if brand:
        groups = catalog()['brand_groups']
        group = next((group for group in groups if any(normalized(name) == normalized(brand) for name in group)),
                     ['삼성', '애플', '나이키', '아디다스', '락앤락'])
        choices = sorted(set([*group, brand]))
        profile['fields'].insert(1, {'id': 'brand', 'label': '어느 브랜드의 제품인가요?', 'kind': 'core',
            'hint': '목록에 없으면 직접 입력하거나 확인 불가를 선택해 주세요.', 'allow_custom': True,
            'options': [{'value': name, 'label': name} for name in choices] + [{'value': 'unknown', 'label': '확인 불가'}]})
    return profile


def common_answers(profile_id, answers):
    """Preserve known answers from the former category templates without guessing missing ones."""
    if profile_id == COMMON_PROFILE:
        return dict(answers)
    result = {key: value for key, value in answers.items()
              if key in {'color', 'material', 'scratch', 'sticker', 'engraving'}}
    profile = profile_for(profile_id)
    if profile and answers.get('brand') not in (None, '', 'other'):
        field = next((field for field in profile['fields'] if field['id'] == 'brand'), None)
        option = next((option for option in field['options'] if option['value'] == answers['brand']), None) if field else None
        if option:
            result['brand'] = option['label']
    return result


def suggest_verification(source):
    """Use AI/report evidence for the common questions, regardless of item category."""
    def value(key):
        return getattr(source, key, None)

    answers = {}
    config = value('verification_profile')
    if config and config.profile_id != REGISTERED_PROFILE:
        answers.update(common_answers(config.profile_id, config.reference))
    draft = value('verification')
    if draft:
        answers.update(common_answers(draft.profile_id, draft.answers))
    brand = value('brand')
    if brand and canonical_brand(brand):
        answers.setdefault('brand', canonical_brand(brand))
    text = canonical_feature(' '.join([value('title') or '', value('description') or '', *(value('keywords') or [])]))
    extra = {'synthetic': ('인조가죽',), 'fabric': ('천',), 'metal': ('스테인리스', '스테인레스', '철제', '알루미늄'),
             'transparent': ('투명색',), 'mixed': ('다색', '혼합색')}
    for field in profile_for(COMMON_PROFILE)['fields']:
        key = field['id']
        if key in answers:
            continue
        if key in ('scratch', 'sticker', 'engraving'):
            terms = {'scratch': ('스크래치', '흠집'), 'sticker': ('스티커',),
                     'engraving': ('각인',)}[key]
            if any(canonical_feature(term) in text for term in terms):
                # Negation is checked before positive presence; unmentioned is unknown.
                absent = any(re.search(re.escape(canonical_feature(term)) + r'(?:가|이|은|는)?없', text) for term in terms)
                present = any(re.search(re.escape(canonical_feature(term)) + r'(?:가|이|은|는)?있', text) for term in terms)
                bare = any(canonical_feature(keyword) in {canonical_feature(term) for term in terms}
                           for keyword in value('keywords') or [])
                if absent:
                    answers[key] = 'no'
                elif present or bare:
                    answers[key] = 'yes'
            continue
        candidate = canonical_feature(value(key) or '') if key in ('color', 'material') else text
        matches = []
        for option in field['options']:
            terms = [option['value'], *option['label'].split('·'), *extra.get(option['value'], ())]
            if any((canonical_feature(term) == candidate if key in ('color', 'material')
                    else canonical_feature(term) in candidate) for term in terms):
                matches.append(option['value'])
        if len(matches) == 1:
            answers[key] = matches[0]
    return {'profile_id': COMMON_PROFILE, 'answers': answers}


def validate_answers(profile_id, answers):
    profile = common_profile(answers) if profile_id == COMMON_PROFILE else profile_for(profile_id)
    if not profile:
        raise HTTPException(422, "지원하지 않는 검증용 물품 종류입니다.")
    fields = profile["fields"]
    expected = {field["id"] for field in fields}
    if (profile_id == COMMON_PROFILE and 'brand' in answers and
            (not answers['brand'].strip() or len(answers['brand']) > 80)):
        raise HTTPException(422, '확인된 브랜드 이름을 80자 이내로 입력해 주세요.')
    if set(answers) != expected or any(
        answers.get(field["id"]) not in {option["value"] for option in field["options"]}
        for field in fields
    ):
        raise HTTPException(422, "모든 문항에서 유효한 답변을 하나씩 선택해 주세요.")
    return profile


def common_check_ready(answers):
    try:
        validate_answers(COMMON_PROFILE, answers)
    except HTTPException:
        return False
    # Public color alone cannot identify an owner. Unknown values never prove a match.
    return answers.get('material') != 'unknown' or bool(canonical_brand(answers.get('brand', '')))


def ready(item):
    config = item.verification_profile
    return bool(item.report_type == "found" and item.status == "open" and config
                and (config.profile_id != REGISTERED_PROFILE or
                     (config.reference.get('_policy') == FEATURE_POLICY and
                      (config.reference.get('keywords') or config.reference.get('description')))))


def configure_new(item, setup, user):
    if setup is None:
        require_registered_features(item)
        sync_registered_features(item)
        return
    if not user:
        raise HTTPException(401, "확인용 특징을 저장하려면 로그인해 주세요.")
    if item.report_type != "found":
        raise HTTPException(422, "습득 신고에만 확인용 특징을 설정할 수 있습니다.")
    validate_answers(setup.profile_id, setup.answers)
    item.verification_profile = ItemVerification(profile_id=setup.profile_id, reference=dict(setup.answers), revision=1)


def compare(profile_id, reference, answers):
    if profile_id == REGISTERED_PROFILE:
        return compare_registered(reference, answers)
    # Incomplete stored data must never silently pass the first stage.
    try:
        profile = validate_answers(profile_id, reference)
    except HTTPException:
        raise HTTPException(409, "등록된 확인용 특징을 다시 설정해야 합니다.") from None
    if profile_id == COMMON_PROFILE and not common_check_ready(reference):
        raise HTTPException(409, '등록자가 외형 재질이나 브랜드를 확인한 뒤 검증할 수 있습니다.')
    def valid_submission(field):
        value = answers.get(field['id'], '')
        if field.get('allow_custom'):
            return bool(value.strip()) and len(value) <= 80 and value != '__custom__'
        return value in {option['value'] for option in field['options']}
    if set(answers) != {field['id'] for field in profile['fields']} or any(
        not valid_submission(field) for field in profile['fields']
    ):
        raise HTTPException(422, '모든 문항에서 유효한 답변을 하나씩 선택해 주세요.')
    def differs(field):
        key = field['id']
        if profile_id == COMMON_PROFILE:
            if reference[key] == 'unknown':
                return False
            if key == 'brand':
                return canonical_brand(answers[key]) != canonical_brand(reference[key])
        return answers[key] != reference[key]
    if any(field["kind"] == "core" and differs(field) for field in profile["fields"]):
        return {"kind": "mismatch", "match": None}
    match = "additional" if any(field["kind"] == "additional" and differs(field) for field in profile["fields"]) else "exact"
    return {"kind": "secondary", "match": match}


def utc(value):
    return value.replace(tzinfo=timezone.utc) if value.tzinfo is None else value.astimezone(timezone.utc)
