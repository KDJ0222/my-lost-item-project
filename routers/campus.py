from fastapi import APIRouter
from fastapi.responses import FileResponse

from services.campus import DATA_FILE


router = APIRouter(prefix="/api/campus", tags=["campus"])


@router.get("")
def map_data():
    return FileResponse(DATA_FILE, media_type="application/geo+json")
