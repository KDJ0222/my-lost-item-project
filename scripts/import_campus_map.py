"""Build the checked-in campus GeoJSON from an OSM API XML snapshot (no network).

python -m scripts.import_campus_map tmp/soongsil-osm.xml
The source IDs and the central-square interpretation require review when updating.
"""
import argparse
from datetime import date
import json
from pathlib import Path
import xml.etree.ElementTree as ET


ROOT = Path(__file__).resolve().parents[1]
CAMPUS = ("1381098991", "1382013456", "1452649883")
BUILDINGS = {
    "224899179":"문화관", "1381653370":"교육관", "1381653371":"백마관",
    "1381653379":"글로벌브레인홀", "1381653380":"창신관", "1381653381":"연구관",
    "1381653386":"전산관", "1381653387":"미래관", "1381653388":"레지던스홀",
    "1381653405":"형남공학관", "1381653406":"베어드홀", "1381653408":"한국기독교박물관",
    "1381653409":"한경직기념관", "1381653431":"벤처중소기업센터", "1381653438":"중앙도서관",
    "1381653440":"신양관", "1381653452":"조만식기념관", "1381653453":"웨스트민스터홀",
    "1381653456":"진리관", "1381930900":"학생회관", "1382013423":"숭덕경상관",
    "1382013429":"창의관", "1382013431":"안익태기념관", "1382013457":"정보과학관",
}


def inside(point, ring):
    x, y = point
    result = False
    for (x1, y1), (x2, y2) in zip(ring, ring[1:]):
        if (y1 > y) != (y2 > y) and x < (x2 - x1) * (y - y1) / (y2 - y1) + x1:
            result = not result
    return result


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("snapshot", type=Path)
    parser.add_argument("--output", type=Path, default=ROOT / "resources/soongsil-campus.geojson")
    args = parser.parse_args()
    root = ET.parse(args.snapshot).getroot()
    nodes = {e.get("id"):[float(e.get("lon")), float(e.get("lat"))] for e in root.findall("node")}
    ways = {e.get("id"):e for e in root.findall("way")}

    def ring(ident):
        coordinates = [nodes[e.get("ref")] for e in ways[ident].findall("nd")]
        if len(coordinates) < 4 or coordinates[0] != coordinates[-1]:
            raise ValueError(f"Not a closed polygon: {ident}")
        return coordinates

    def feature(ident, label, kind, **extra):
        return {"type":"Feature", "id":f"osm-way-{ident}",
                "properties":{"kind":kind, "label":label, "osm_type":"way", "osm_id":int(ident),
                              "osm_version":int(ways[ident].get("version")), **extra},
                "geometry":{"type":"Polygon", "coordinates":[ring(ident)]}}

    boundary = [ring(ident) for ident in CAMPUS]
    features = [{"type":"Feature", "id":"soongsil-seoul", "properties":{
        "kind":"campus", "label":"숭실대학교 서울캠퍼스", "osm_type":"relation", "osm_id":19035920,
        "outer_way_ids":[int(ident) for ident in CAMPUS]},
        "geometry":{"type":"MultiPolygon", "coordinates":[[poly] for poly in boundary]}}]
    for ident, label in BUILDINGS.items():
        tags = {e.get("k"):e.get("v") for e in ways[ident].findall("tag")}
        if tags.get("name") != label:
            raise ValueError(f"Review building name: {ident}: {tags.get('name')} != {label}")
        features.append(feature(ident, label, "building", named=True))
    # The outer running-pitch polygon includes the field and surrounding running area.
    features.append(feature("1381099024", "운동장", "field"))
    # This closed footway outlines the central lawn/fountain square. The app's name
    # is user-specified; OSM does not name or tag it as a square. Do not invent a boundary.
    features.append(feature("1381653369", "중앙 광장", "square", interpretation="central lawn/fountain square; needs campus review"))
    for ident, way in ways.items():
        tags = {e.get("k"):e.get("v") for e in way.findall("tag")}
        if ident in BUILDINGS or not tags.get("building") or tags["building"] == "roof":
            continue
        try:
            poly = ring(ident)
        except ValueError:
            continue
        center = [sum(p[i] for p in poly[:-1]) / (len(poly) - 1) for i in (0, 1)]
        if any(inside(center, area) for area in boundary):
            features.append(feature(ident, tags.get("name") or "건물(이름 미확인)", "building", named=bool(tags.get("name"))))
    collection = {"type":"FeatureCollection", "version":"2026-11-22-1", "metadata":{
        "retrieved_on":date.today().isoformat(), "attribution":"© OpenStreetMap contributors",
        "license":"ODbL-1.0", "license_url":"https://opendatacommons.org/licenses/odbl/1-0/",
        "source_url":"https://api.openstreetmap.org/api/0.6/map?bbox=126.9505,37.4925,126.9620,37.5000",
        "campus_reference":"https://ssu.ac.kr/학교소개/캠퍼스안내/캠퍼스맵/",
        "review_status":"Public-map snapshot; building names cross-checked with university map; boundary and central square require campus review",
    }, "features":features}
    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_text(json.dumps(collection, ensure_ascii=False, separators=(",", ":")) + "\n", encoding="utf-8")
    print(f"Wrote {args.output}: {len(BUILDINGS)} named campus buildings, {len(features)} features")


if __name__ == "__main__":
    main()
