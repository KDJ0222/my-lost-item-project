from typing import Literal

from datetime import date, datetime, timezone

from fastapi import APIRouter, Depends, File, Form, HTTPException, Query, Request, Response, UploadFile
from pydantic import ValidationError
from sqlalchemy import case, func, or_, select, update
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.orm import Session

from database import get_db
from models import Item, ItemVerification, User, UploadedImage
from schemas import ItemCreate, ItemRead, ItemRegistration, ItemStatusUpdate
from services.gemini import analyze_image
from services.images import read_image, save_image, validate_image_path
from services.ownership import OwnerToken, item_response, require_owner, token_hash
from services.auth import optional_user, require_user, require_admin
from services.campus import require_campus_coordinates
from services.ownership_check import REGISTERED_PROFILE, configure_new, require_registered_features, sync_registered_features, validate_answers
from services.feature_values import equivalent_forms
from services.image_access import private_access_condition
from services.location_privacy import public_building


router = APIRouter(prefix="/api/items", tags=["items"])


@router.get("", response_model=list[ItemRead])
def list_items(
    keyword: str | None = Query(default=None, max_length=100),
    location: str | None = Query(default=None, max_length=200),
    category: str | None = Query(default=None, max_length=50),
    color: str | None = Query(default=None, max_length=50),
    report_type: Literal["lost", "found"] | None = None,
    status: Literal["open", "resolved"] | None = None,
    mine: bool = False,
    user: User | None = Depends(optional_user),
    offset: int = Query(default=0, ge=0),
    limit: int = Query(default=20, ge=1, le=100),
    db: Session = Depends(get_db),
):
    query = select(Item)
    private_access = private_access_condition(user)
    searchable_location = case((private_access, Item.location), else_=Item.public_building)
    searchable_description = case((private_access, Item.description), else_=None)
    features_access = or_(private_access, Item.report_type != 'found', ~Item.verification_profile.has())
    searchable_color = Item.color
    searchable_material = case((features_access, Item.material), else_=None)
    if mine:
        if not user:
            raise HTTPException(401, "내 정보를 보려면 로그인해 주세요.")
        query = query.where(Item.author_user_id == user.id)

    if keyword and keyword.strip():
        value = keyword.strip()
        keywords = func.json_each(Item.keywords).table_valued("key", "value")
        query = query.where(
            or_(
                Item.title.contains(value, autoescape=True),
                Item.category.contains(value, autoescape=True),
                searchable_color.contains(value, autoescape=True),
                or_(*(searchable_color.contains(alias, autoescape=True) for alias in equivalent_forms(value))),
                searchable_material.contains(value, autoescape=True),
                searchable_description.contains(value, autoescape=True),
                searchable_location.contains(value, autoescape=True),
                # SQLite json_each decodes Unicode keywords before matching.
                select(1).select_from(keywords).where(features_access,
                    keywords.c.value.contains(value, autoescape=True)
                ).exists(),
            )
        )

    if location and location.strip():
        query = query.where(
            searchable_location.contains(location.strip(), autoescape=True)
        )

    if category and category.strip():
        query = query.where(Item.category == category.strip())
    if color and color.strip():
        query = query.where(func.lower(func.trim(searchable_color)).in_(equivalent_forms(color)))
    if report_type is not None:
        query = query.where(Item.report_type == report_type)
    if status is not None:
        query = query.where(Item.status == status)

    query = (
        query.order_by(Item.created_at.desc(), Item.id.desc())
        .offset(offset)
        .limit(limit)
    )

    return [item_response(item, user, db) for item in db.scalars(query).all()]


@router.post("/import-legacy")
def import_legacy(owner_token: OwnerToken = None, user: User = Depends(require_user), db: Session = Depends(get_db)):
    if not owner_token:
        raise HTTPException(422, "이전 브라우저 토큰이 필요합니다.")
    changed = db.execute(update(Item).where(
        Item.author_user_id.is_(None), Item.owner_token_hash == token_hash(owner_token),
    ).values(author_user_id=user.id, owner_token_hash=None))
    db.commit()
    return {"imported_count": changed.rowcount}


@router.get("/admin/list", response_model=list[ItemRead])
def admin_list(user: User = Depends(require_admin), offset: int = Query(0, ge=0),
               limit: int = Query(20, ge=1, le=100), db: Session = Depends(get_db)):
    return [item_response(item, user, db) for item in db.scalars(
        select(Item).order_by(Item.id.desc()).offset(offset).limit(limit)).all()]


@router.post("/report", response_model=ItemRead, status_code=201)
def report_item(
    request: Request,
    file: UploadFile = File(...),
    location: str = Form(..., min_length=1, max_length=200),
    contact: str = Form(..., min_length=1, max_length=200),
    author: str = Form(..., min_length=1, max_length=50),
    report_type: Literal["lost", "found"] = Form("found"),
    title: str | None = Form(None, min_length=1, max_length=100),
    category: str | None = Form(None, min_length=1, max_length=50),
    description: str | None = Form(None, max_length=3000),
    latitude: float | None = Form(None, ge=-90, le=90),
    longitude: float | None = Form(None, ge=-180, le=180),
    event_date: date | None = Form(None),
    user: User = Depends(require_user),
    db: Session = Depends(get_db),
):
    # Validate whitespace and coordinate pairs before sending a paid AI request.
    try:
        fields = ItemCreate(
            title=title if title is not None else "분실물",
            category=category if category is not None else "기타",
            description=description, location=location, contact=contact,
            author=author, report_type=report_type, latitude=latitude, longitude=longitude,
            event_date=event_date,
        )
    except ValidationError as exc:
        raise HTTPException(422, exc.errors(include_context=False)) from exc

    require_campus_coordinates(fields.latitude, fields.longitude, required=fields.report_type != "lost")

    data, extension, mime_type = read_image(file)
    analysis = analyze_image(data, mime_type)
    payload = fields.model_dump()
    payload.update(analysis.model_dump(exclude={'verification', 'brand'}))
    # Explicit user input takes precedence over AI-generated suggestions.
    for name, value in (("title", title), ("category", category), ("description", description)):
        if value is not None:
            payload[name] = value.strip()
    payload["author"] = user.display_name
    item = Item(**payload, author_user_id=user.id)
    # The multipart endpoint has no confirmation form; retain its existing report
    # criteria until the author confirms the AI's draft in ownership settings.
    configure_new(item, None, user)
    image_path, saved_path = save_image(data, extension, request.app.state.upload_dir)
    item.image_path = image_path
    db.add(UploadedImage(image_path=image_path, uploader_user_id=user.id))
    db.add(item)
    try:
        db.commit()
    except SQLAlchemyError:
        db.rollback()
        saved_path.unlink(missing_ok=True)
        raise
    return item_response(item, user, db)


@router.get("/{item_id}", response_model=ItemRead)
def get_item(item_id: int, user: User | None = Depends(optional_user), db: Session = Depends(get_db)):
    item = db.get(Item, item_id)

    if item is None:
        raise HTTPException(status_code=404, detail="물품을 찾을 수 없습니다.")

    return item_response(item, user, db)


@router.post("", response_model=ItemRead, status_code=201)
def create_item(data: ItemRegistration, request: Request, user: User = Depends(require_user), db: Session = Depends(get_db)):
    require_campus_coordinates(data.latitude, data.longitude, required=data.report_type != "lost")
    validate_image_path(data.image_path, request.app.state.upload_dir, db, user)
    fields = data.model_dump(exclude={"verification", "expected_verification_revision"})
    fields["author"] = user.display_name
    item = Item(**fields, author_user_id=user.id)
    configure_new(item, data.verification, user)

    db.add(item)
    db.commit()
    db.refresh(item)

    return item_response(item, user, db)


@router.put("/{item_id}", response_model=ItemRead)
def update_item(
    item_id: int,
    data: ItemRegistration,
    request: Request,
    user: User = Depends(require_user),
    db: Session = Depends(get_db),
):
    item = db.get(Item, item_id)

    if item is None:
        raise HTTPException(status_code=404, detail="물품을 찾을 수 없습니다.")

    require_owner(item, user, allow_admin=True)
    # Lost reports may omit/remove coordinates. Preserve coordinate-less legacy
    # found reports, but require a point when changing a lost report to found.
    require_campus_coordinates(data.latitude, data.longitude, required=data.report_type != "lost" and (
        item.report_type == "lost" or item.latitude is not None or item.longitude is not None
    ))
    validate_image_path(data.image_path, request.app.state.upload_dir, db, user, existing_image_path=item.image_path)
    if data.verification:
        require_owner(item, user)
        if data.report_type != 'found':
            raise HTTPException(422, '습득 신고에만 확인용 특징을 설정할 수 있습니다.')
        validate_answers(data.verification.profile_id, data.verification.answers)
        current = item.verification_profile
        if data.expected_verification_revision is not None and data.expected_verification_revision != (current.revision if current else 0):
            raise HTTPException(409, '확인용 특징이 변경되었습니다. 수정 화면을 다시 불러와 주세요.')
        if current:
            if current.profile_id != data.verification.profile_id or current.reference != data.verification.answers:
                changed = db.execute(update(ItemVerification).where(
                    ItemVerification.item_id == item_id, ItemVerification.revision == current.revision,
                ).values(profile_id=data.verification.profile_id, reference=dict(data.verification.answers),
                         revision=ItemVerification.revision + 1, updated_at=datetime.now(timezone.utc)))
                if changed.rowcount != 1:
                    raise HTTPException(409, '확인용 특징이 변경되었습니다. 수정 화면을 다시 불러와 주세요.')
                db.expire(item, ['verification_profile'])
        else:
            item.verification_profile = ItemVerification(profile_id=data.verification.profile_id,
                reference=dict(data.verification.answers), revision=1)
    for name, value in data.model_dump(exclude={"author", "status", "verification", "expected_verification_revision"}).items():
        setattr(item, name, value)
    item.public_building = public_building(item.location, item.latitude, item.longitude)
    if not item.verification_profile or item.verification_profile.profile_id == REGISTERED_PROFILE:
        require_registered_features(item)
    sync_registered_features(item)

    db.commit()
    db.refresh(item)

    return item_response(item, user, db)


@router.patch("/{item_id}/status", response_model=ItemRead)
def update_status(
    item_id: int,
    data: ItemStatusUpdate,
    user: User = Depends(require_user),
    db: Session = Depends(get_db),
):
    item = db.get(Item, item_id)
    if item is None:
        raise HTTPException(404, "물품을 찾을 수 없습니다.")
    require_owner(item, user, allow_admin=True)
    # Change only status so a concurrent content edit is not overwritten.
    item.status = data.status
    db.commit()
    db.refresh(item)
    return item_response(item, user, db)


@router.delete("/{item_id}", status_code=204)
def delete_item(item_id: int, user: User = Depends(require_user), db: Session = Depends(get_db)):
    item = db.get(Item, item_id)
    if item is None:
        raise HTTPException(404, "물품을 찾을 수 없습니다.")
    require_owner(item, user, allow_admin=True)
    # Uploaded images can be shared by multiple reports; retain the original file.
    db.delete(item)
    db.commit()
    return Response(status_code=204)
