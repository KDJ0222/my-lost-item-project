"""Photos, descriptions and precise locations share ownership/check permissions."""
from sqlalchemy import func, or_, select, false, true

from models import Item, ItemVerification, OwnershipAttempt


def can_view_item_private_data(item, user, db):
    if user is None:
        return False
    if user.role == "admin" or item.author_user_id == user.id:
        return True
    profile = item.verification_profile
    if item.report_type != "found" or profile is None:
        return False
    latest = db.scalar(select(OwnershipAttempt).where(
        OwnershipAttempt.item_id == item.id, OwnershipAttempt.user_id == user.id,
    ).order_by(OwnershipAttempt.id.desc()).limit(1))
    return bool(latest and latest.revision == profile.revision and latest.kind == "secondary"
                and latest.match in ("exact", "additional"))


def private_access_condition(user):
    """Same rule in SQL, so searching hidden details cannot act as an oracle."""
    if user is None:
        return false()
    if user.role == 'admin':
        return true()
    latest_id = select(func.max(OwnershipAttempt.id)).where(
        OwnershipAttempt.item_id == Item.id, OwnershipAttempt.user_id == user.id,
    ).correlate(Item).scalar_subquery()
    passed = select(1).select_from(OwnershipAttempt).join(
        ItemVerification, ItemVerification.item_id == OwnershipAttempt.item_id,
    ).where(OwnershipAttempt.id == latest_id, OwnershipAttempt.revision == ItemVerification.revision,
            OwnershipAttempt.kind == 'secondary', OwnershipAttempt.match.in_(('exact','additional')),
            Item.report_type == 'found').correlate(Item).exists()
    return or_(Item.author_user_id == user.id, passed)
