"""Server-side first-stage rules. The catalog contains questions, never answers."""
from datetime import datetime, timezone
from functools import lru_cache
import json

from fastapi import HTTPException

from config import BASE_DIR
from models import ItemVerification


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
    return bool(item.report_type == "found" and item.status == "open" and item.verification_profile)


def configure_new(item, setup, owner_token):
    if setup is None:
        return
    if not owner_token:
        raise HTTPException(401, "확인용 특징을 저장하려면 브라우저 식별 정보가 필요합니다.")
    if item.report_type != "found":
        raise HTTPException(422, "습득 신고에만 확인용 특징을 설정할 수 있습니다.")
    validate_answers(setup.profile_id, setup.answers)
    item.verification_profile = ItemVerification(profile_id=setup.profile_id, reference=dict(setup.answers), revision=1)


def compare(profile_id, reference, answers):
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
