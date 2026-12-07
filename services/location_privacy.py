"""Only known campus place labels are safe to publish before verification."""
from functools import lru_cache

from services.campus import campus_data, classify_location


@lru_cache
def public_places():
    labels = {feature['properties']['label'] for feature in campus_data()['features']
              if feature['properties']['kind'] != 'campus'}
    return tuple(sorted(labels | {'길', '기타', '레지던스홀'}, key=len, reverse=True))


def public_building(location, latitude=None, longitude=None):
    value = (location or '').strip()
    for label in public_places():
        if value.startswith(label):
            return label
    classified = classify_location(latitude, longitude)
    if classified and classified['kind'] != 'outside':
        return classified['label']
    return '기타'


def building_default(context):
    values = context.get_current_parameters()
    return public_building(values.get('location'), values.get('latitude'), values.get('longitude'))
