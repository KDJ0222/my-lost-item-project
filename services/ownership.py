from hashlib import sha256
from typing import Annotated

from fastapi import Header, HTTPException

from models import Item, User
from schemas import CampusLocation, ItemRead
from services.campus import classify_location
from services.image_access import can_view_item_private_data
from services.location_privacy import public_building
from services.ownership_check import REGISTERED_PROFILE, ready


OwnerToken = Annotated[str | None, Header(alias="X-Owner-Token", min_length=32, max_length=128)]


def token_hash(token: str | None) -> str | None:
    return sha256(token.encode()).hexdigest() if token else None


def owns_item(item: Item, user: User | None) -> bool:
    return bool(user and item.author_user_id == user.id)


def require_owner(item: Item, user: User | None, *, allow_admin=False):
    if not owns_item(item, user) and not (allow_admin and user and user.role == "admin"):
        raise HTTPException(403, "자신의 계정에 연결된 신고만 변경하거나 조회할 수 있습니다.")


def item_response(item: Item, user: User | None, db) -> ItemRead:
    result = ItemRead.model_validate(item)
    location = classify_location(item.latitude, item.longitude)
    private = can_view_item_private_data(item, user, db)
    visible = bool(item.image_path) and private
    building = item.public_building or public_building(item.location, item.latitude, item.longitude)
    location_locked = not private and (item.location != building or item.latitude is not None or item.longitude is not None)
    characteristics_locked = bool(not private and item.verification_profile
                                  and item.verification_profile.profile_id == REGISTERED_PROFILE)
    return result.model_copy(update={"is_mine": owns_item(item, user),
                                    "image_path":item.image_path if visible else None,
                                    "has_image":bool(item.image_path),
                                    "image_locked":bool(item.image_path and not visible),
                                    "description":item.description if private else None,
                                    "description_locked":bool(item.description and not private),
                                    "color":item.color,
                                    "material":None if characteristics_locked else item.material,
                                    "keywords":[] if characteristics_locked else item.keywords,
                                    "characteristics_locked":characteristics_locked,
                                    "building":building,
                                    "location":item.location if private else building,
                                    "latitude":item.latitude if private else None,
                                    "longitude":item.longitude if private else None,
                                    "location_locked":location_locked,
                                    "ownership_check_available":ready(item),
                                    "campus_location":CampusLocation(**location) if private and location else None})
