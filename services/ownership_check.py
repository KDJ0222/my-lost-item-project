"""Server-side first-stage rules. The catalog contains questions, never answers."""
from datetime import datetime, timezone
from functools import lru_cache
import json
import re

from fastapi import HTTPException

from config import BASE_DIR
from models import ItemVerification
from services.feature_values import canonical_feature, normalized

REGISTERED_PROFILE = "registered_features"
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


def validate_answers(profile_id, answers):
    profile = profile_for(profile_id)
    if not profile:
        raise HTTPException(422, "지원하지 않는 검증용 물품 종류입니다.")
    fields = profile["fields"]
    expected = {field["id"] for field in fields}
    if set(answers) != expected or any(
        answers.get(field["id"]) not in {option["value"] for option in field["options"]}
        for field in fields
    ):
        raise HTTPException(422, "모든 문항에서 유효한 답변을 하나씩 선택해 주세요.")
    return profile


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
    profile = validate_answers(profile_id, answers)
    # Incomplete stored data must never silently pass the first stage.
    try:
        validate_answers(profile_id, reference)
    except HTTPException:
        raise HTTPException(409, "등록된 확인용 특징을 다시 설정해야 합니다.") from None
    differs = lambda field: answers[field["id"]] != reference[field["id"]]
    if any(field["kind"] == "core" and differs(field) for field in profile["fields"]):
        return {"kind": "mismatch", "match": None}
    match = "additional" if any(field["kind"] == "additional" and differs(field) for field in profile["fields"]) else "exact"
    return {"kind": "secondary", "match": match}


def utc(value):
    return value.replace(tzinfo=timezone.utc) if value.tzinfo is None else value.astimezone(timezone.utc)
