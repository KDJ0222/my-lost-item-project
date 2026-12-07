from fastapi import APIRouter, Depends, File, HTTPException, Request, UploadFile
from fastapi.responses import FileResponse
from sqlalchemy import select
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.orm import Session
from database import get_db
from models import Item, UploadedImage, User
from services.auth import require_user

from schemas import ImageAnalysisResponse, ImageUploadResponse
from services.gemini import analyze_image
from services.images import read_image, save_image, stored_image_file
from services.image_access import can_view_item_private_data


router = APIRouter(prefix="/api/images", tags=["images"], dependencies=[Depends(require_user)])
media_router = APIRouter(tags=["images"])


def save_owned_image(data, extension, request, user, db):
    image_path, saved_path = save_image(data, extension, request.app.state.upload_dir)
    db.add(UploadedImage(image_path=image_path, uploader_user_id=user.id))
    try:
        db.commit()
    except SQLAlchemyError:
        db.rollback()
        saved_path.unlink(missing_ok=True)
        raise
    return image_path


@media_router.api_route("/static/uploads/{filename}", methods=["GET", "HEAD"], include_in_schema=False)
def protected_image(filename: str, request: Request, user: User = Depends(require_user), db: Session = Depends(get_db)):
    image_path = "/static/uploads/" + filename
    try:
        path = stored_image_file(image_path, request.app.state.upload_dir)
    except HTTPException:
        raise HTTPException(404, "사진을 찾을 수 없습니다.") from None
    linked = db.scalars(select(Item).where(Item.image_path == image_path)).all()
    allowed = user.role == "admin" or any(can_view_item_private_data(item, user, db) for item in linked)
    if not linked:
        upload = db.get(UploadedImage, image_path)
        allowed = allowed or bool(upload and upload.uploader_user_id == user.id)
    if not allowed:
        raise HTTPException(403, "사진은 해당 물품의 1차 검증을 통과한 뒤 볼 수 있습니다.")
    if not path.is_file():
        raise HTTPException(404, "사진을 찾을 수 없습니다.")
    return FileResponse(path, headers={"Cache-Control":"private, no-store"})


@router.post("", response_model=ImageUploadResponse, status_code=201)
def upload_image(request: Request, file: UploadFile = File(...), user: User = Depends(require_user), db: Session = Depends(get_db)):
    data, extension, _ = read_image(file)
    image_path = save_owned_image(data, extension, request, user, db)
    return ImageUploadResponse(image_path=image_path)


@router.post("/analyze", response_model=ImageAnalysisResponse, status_code=201)
def upload_and_analyze(request: Request, file: UploadFile = File(...), user: User = Depends(require_user), db: Session = Depends(get_db)):
    data, extension, mime_type = read_image(file)
    analysis = analyze_image(data, mime_type)
    # Save after a successful analysis so failures leave no orphan file.
    image_path = save_owned_image(data, extension, request, user, db)
    return ImageAnalysisResponse(image_path=image_path, **analysis.model_dump())
