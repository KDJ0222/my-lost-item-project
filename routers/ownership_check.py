from datetime import datetime, timedelta, timezone
import math

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from sqlalchemy import or_, select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from database import get_db
from models import Item, ItemVerification, OwnershipAttempt, User
from services.auth import require_admin, require_user
from schemas import OwnershipSubmission, VerificationUpdate
from services.ownership import item_response, owns_item, require_owner, token_hash
from services.ownership_check import COMMON_PROFILE, catalog, common_check_ready, common_profile, compare, questions_for, ready, suggest_verification, utc, validate_answers
from services.gemini import analyze_image
from services.images import stored_image_file

router = APIRouter(tags=["ownership"])
ATTEMPT_LIMIT = 5
ADDRESS_ATTEMPT_LIMIT = 50
WINDOW = timedelta(minutes=15)


def item_or_404(db, item_id):
    item = db.get(Item, item_id)
    if item is None:
        raise HTTPException(404, "물품을 찾을 수 없습니다.")
    return item


def available(item):
    if not ready(item):
        raise HTTPException(409, "진행 중인 습득 물품에 확인용 특징이 등록되어 있어야 검증할 수 있습니다.")


def settings_response(item):
    profile = item.verification_profile
    return {"item_id": item.id, "revision": profile.revision if profile else 0,
            "profile_id": profile.profile_id if profile else "",
            "answers": {key: value for key, value in profile.reference.items() if not key.startswith('_')} if profile else {},
            "profile": questions_for(profile) if profile else None,
            "suggested_verification": suggest_verification(item) if not profile or profile.profile_id != COMMON_PROFILE else None}


def attempt_response(attempt):
    return {"attempt_id": attempt.id, "item_id": attempt.item_id, "revision": attempt.revision,
            "kind": attempt.kind, "match": attempt.match, "created_at": utc(attempt.created_at),
            "next_stage": "pending_implementation" if attempt.kind == "secondary" else None}


@router.get("/api/ownership/profiles")
def question_catalog():
    return catalog()


@router.get("/api/items/{item_id}/ownership/settings")
def get_settings(item_id: int, response: Response, user: User = Depends(require_user), db: Session = Depends(get_db)):
    item = item_or_404(db, item_id)
    require_owner(item, user)
    response.headers["Cache-Control"] = "no-store"
    return settings_response(item)


@router.get("/api/admin/items/{item_id}/ownership/reference")
def admin_reference(item_id: int, response: Response, user: User = Depends(require_admin), db: Session = Depends(get_db)):
    item = item_or_404(db, item_id)
    response.headers["Cache-Control"] = "no-store"
    return settings_response(item)


@router.put("/api/items/{item_id}/ownership/settings")
def save_settings(item_id: int, data: VerificationUpdate, response: Response, user: User = Depends(require_user), db: Session = Depends(get_db)):
    item = item_or_404(db, item_id)
    require_owner(item, user)
    if item.report_type != "found":
        raise HTTPException(422, "습득 신고에만 확인용 특징을 설정할 수 있습니다.")
    validate_answers(data.profile_id, data.answers)
    current = item.verification_profile
    if current:
        changed = db.execute(update(ItemVerification).where(
            ItemVerification.item_id == item_id, ItemVerification.revision == data.expected_revision,
        ).values(profile_id=data.profile_id, reference=dict(data.answers), revision=ItemVerification.revision + 1,
                 updated_at=datetime.now(timezone.utc)))
        if changed.rowcount != 1:
            raise HTTPException(409, "다른 화면에서 특징이 변경되었습니다. 다시 불러온 뒤 저장해 주세요.")
    else:
        if data.expected_revision != 0:
            raise HTTPException(409, "최신 확인용 특징을 다시 불러와 주세요.")
        item.verification_profile = ItemVerification(profile_id=data.profile_id, reference=dict(data.answers), revision=1)
    try:
        db.commit()
    except IntegrityError:
        db.rollback()
        raise HTTPException(409, "다른 화면에서 먼저 설정했습니다. 다시 불러와 주세요.") from None
    db.expire(item, ["verification_profile"])
    response.headers["Cache-Control"] = "no-store"
    return settings_response(item)


@router.post("/api/items/{item_id}/ownership/suggestion")
def suggest_from_photo(item_id: int, request: Request, user: User = Depends(require_user), db: Session = Depends(get_db)):
    item = item_or_404(db, item_id)
    require_owner(item, user)
    if item.report_type != 'found' or not item.image_path:
        raise HTTPException(422, '등록된 습득 물품 사진이 필요합니다.')
    path = stored_image_file(item.image_path, request.app.state.upload_dir)
    if not path.is_file():
        raise HTTPException(404, '등록된 사진을 찾을 수 없습니다.')
    mime = {'.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp'}[path.suffix.lower()]
    analysis = analyze_image(path.read_bytes(), mime)
    return suggest_verification(analysis)


@router.get("/api/items/{item_id}/ownership/challenge")
def challenge(item_id: int, response: Response, choice: bool = False, user: User = Depends(require_user), db: Session = Depends(get_db)):
    item = item_or_404(db, item_id)
    available(item)
    config = item.verification_profile
    profile = questions_for(config)
    if profile is None:
        raise HTTPException(409, "등록된 확인용 특징을 다시 설정해야 합니다.")
    requires_setup = config.profile_id == COMMON_PROFILE and not common_check_ready(config.reference)
    if choice and config.profile_id != COMMON_PROFILE:
        draft = suggest_verification(item)
        profile = common_profile(draft['answers'])
        requires_setup = True
        if draft:
            try:
                validate_answers(draft['profile_id'], draft['answers'])
                requires_setup = not common_check_ready(draft['answers'])
            except HTTPException:
                pass
        profile = profile or {'id': '', 'fields': []}
    response.headers["Cache-Control"] = "no-store"
    visible = item_response(item, user, db)
    return {"item_id": item.id, "title": item.title, "location": visible.location,
            "building": visible.building, "location_locked": visible.location_locked,
            "profile_id": profile['id'], "revision": config.revision, "fields": profile["fields"],
            "requires_setup": requires_setup,
            "max_attempts": ATTEMPT_LIMIT, "window_minutes": 15}


@router.post("/api/items/{item_id}/ownership/check", status_code=201)
def check(item_id: int, data: OwnershipSubmission, request: Request, response: Response,
          user: User = Depends(require_user), db: Session = Depends(get_db)):
    item = item_or_404(db, item_id)
    if owns_item(item, user):
        raise HTTPException(403, "자신이 등록한 물품은 소유 확인을 신청할 수 없습니다.")
    # Acquire a write lock before reading the quota. SQLite serializes concurrent
    # checks, including checks coming from different workers and browser tokens.
    db.execute(update(ItemVerification).where(ItemVerification.item_id == item_id).values(revision=ItemVerification.revision))
    db.refresh(item)
    db.expire(item, ["verification_profile"])
    available(item)
    config = item.verification_profile
    if data.revision != config.revision:
        raise HTTPException(409, "확인용 특징이 변경되었습니다. 질문을 다시 불러온 뒤 선택해 주세요.")
    if data.choice and config.profile_id != COMMON_PROFILE:
        draft = suggest_verification(item)
        try:
            if not draft:
                raise HTTPException(409)
            validate_answers(draft['profile_id'], draft['answers'])
        except HTTPException:
            raise HTTPException(409, '등록자가 선택형 확인용 특징을 확인한 뒤 검증할 수 있습니다.') from None
        verdict = compare(draft['profile_id'], draft['answers'], data.answers)
    else:
        verdict = compare(config.profile_id, config.reference, data.answers)
    now = datetime.now(timezone.utc)
    claimant = token_hash("account:" + str(user.id))
    address = token_hash(request.client.host if request.client else "unknown")
    recent = list(db.scalars(select(OwnershipAttempt).where(
        OwnershipAttempt.item_id == item_id, OwnershipAttempt.created_at >= now - WINDOW,
        or_(OwnershipAttempt.user_id == user.id, OwnershipAttempt.address_hash == address),
    ).order_by(OwnershipAttempt.created_at)).all())
    account_recent = [attempt for attempt in recent if attempt.user_id == user.id]
    address_recent = [attempt for attempt in recent if attempt.address_hash == address]
    blocked_until = [utc(attempts[-limit].created_at) + WINDOW
                     for attempts, limit in ((account_recent, ATTEMPT_LIMIT), (address_recent, ADDRESS_ATTEMPT_LIMIT))
                     if len(attempts) >= limit]
    if blocked_until:
        retry = max(1, math.ceil((max(blocked_until) - now).total_seconds()))
        raise HTTPException(429, "검증 시도 횟수를 초과했습니다. 잠시 후 다시 시도해 주세요.", headers={"Retry-After": str(retry)})
    attempt = OwnershipAttempt(item_id=item_id, user_id=user.id, claimant_hash=claimant, address_hash=address,
                               revision=config.revision, **verdict)
    db.add(attempt)
    db.commit()
    db.refresh(attempt)
    response.headers["Cache-Control"] = "no-store"
    return attempt_response(attempt)


@router.get("/api/items/{item_id}/ownership/latest")
def latest(item_id: int, response: Response, user: User = Depends(require_user), db: Session = Depends(get_db)):
    item_or_404(db, item_id)
    attempt = db.scalar(select(OwnershipAttempt).where(
        OwnershipAttempt.item_id == item_id, OwnershipAttempt.user_id == user.id,
    ).order_by(OwnershipAttempt.id.desc()).limit(1))
    response.headers["Cache-Control"] = "no-store"
    return attempt_response(attempt) if attempt else None
