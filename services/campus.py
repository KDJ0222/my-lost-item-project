"""Local point-in-polygon campus classification; no user coordinates leave the server."""
from functools import lru_cache
import json
from math import isfinite
from pathlib import Path

from fastapi import HTTPException


DATA_FILE = Path(__file__).resolve().parents[1] / "resources/soongsil-campus.geojson"
EPSILON = 1e-10


@lru_cache(maxsize=1)
def campus_data():
    data = json.loads(DATA_FILE.read_text(encoding="utf-8"))
    if data.get("type") != "FeatureCollection" or not any(f["properties"]["kind"] == "campus" for f in data["features"]):
        raise ValueError("Campus boundary data is unavailable")
    return data


def ring_position(point, ring):
    """Return -1 outside, 0 on boundary, 1 inside a closed ring."""
    x, y = point
    inside = False
    for (x1, y1), (x2, y2) in zip(ring, ring[1:]):
        dx, dy = x2 - x1, y2 - y1
        if (min(x1, x2) - EPSILON <= x <= max(x1, x2) + EPSILON
                and min(y1, y2) - EPSILON <= y <= max(y1, y2) + EPSILON
                and abs((x - x1) * dy - (y - y1) * dx) <= EPSILON * max(abs(dx), abs(dy), EPSILON)):
            return 0
        if (y1 > y) != (y2 > y) and x < dx * (y - y1) / dy + x1:
            inside = not inside
    return 1 if inside else -1


def contains(point, geometry):
    polygons = [geometry["coordinates"]] if geometry["type"] == "Polygon" else geometry["coordinates"]
    return any(ring_position(point, polygon[0]) >= 0
               and all(ring_position(point, hole) < 0 for hole in polygon[1:]) for polygon in polygons)


def classify_location(latitude, longitude):
    if any(not isinstance(value, (float, int)) or isinstance(value, bool) or not isfinite(value)
           for value in (latitude, longitude)) or abs(latitude) > 90 or abs(longitude) > 180:
        return None
    point = (longitude, latitude)  # GeoJSON uses longitude, latitude.
    features = campus_data()["features"]
    if not any(contains(point, f["geometry"]) for f in features if f["properties"]["kind"] == "campus"):
        return {"kind":"outside", "label":"캠퍼스 외부", "feature_id":None}
    # Named buildings, then special outdoor areas, then unnamed auxiliary buildings.
    priority = lambda f: 0 if f["properties"].get("named") else 1 if f["properties"]["kind"] in ("field", "square") else 2
    for feature in sorted((f for f in features if f["properties"]["kind"] != "campus"), key=priority):
        if contains(point, feature["geometry"]):
            return {"kind":feature["properties"]["kind"], "label":feature["properties"]["label"], "feature_id":feature["id"]}
    return {"kind":"road", "label":"길", "feature_id":None}


def require_campus_coordinates(latitude, longitude, *, required=True):
    if latitude is None and longitude is None and not required:
        return
    result = classify_location(latitude, longitude)
    if result is None:
        raise HTTPException(422, "신고할 캠퍼스 내 위치를 지도에서 선택해 주세요.")
    if result["kind"] == "outside":
        raise HTTPException(422, "캠퍼스 외부입니다. 숭실대 서울캠퍼스 내부 위치만 등록할 수 있습니다.")
