"""Deterministic vocabulary shared by feature matching and public color search."""
import re
import unicodedata


ALIASES = {
    '검정': ('검정', '검정색', '검은색', '블랙', 'black'),
    '흰색': ('흰색', '하얀색', '하양', '화이트', 'white'),
    '갈색': ('갈색', '브라운', 'brown'),
    '파랑': ('파랑', '파란색', '청색', '블루', 'blue'),
    '빨강': ('빨강', '빨간색', '적색', '레드', 'red'),
    '노랑': ('노랑', '노란색', '황색', '옐로', '옐로우', 'yellow'),
    '초록': ('초록', '초록색', '녹색', '그린', 'green'),
    '회색': ('회색', '그레이', 'gray', 'grey'),
    '분홍': ('분홍', '분홍색', '핑크', 'pink'),
    '보라': ('보라', '보라색', '퍼플', 'purple'),
    '주황': ('주황', '주황색', '오렌지', 'orange'),
    '남색': ('남색', '네이비', 'navy'),
    '가죽': ('가죽', '가죽재질', '레더', 'leather'),
    '플라스틱': ('플라스틱', '플라스틱재질', 'plastic'),
    '금속': ('금속', '금속재질', '메탈', 'metal'),
    '도자기': ('도자기', '도자기재질', '세라믹', 'ceramic'),
    '실리콘': ('실리콘', '실리콘재질', 'silicone'),
    '고무': ('고무', '고무재질', 'rubber'),
    '나무': ('나무', '나무재질', '목재', 'wood'),
    '천': ('천', '천재질', '패브릭', 'fabric'),
}
_LOOKUP = {alias: canonical for canonical, aliases in ALIASES.items() for alias in aliases}
_PATTERN = re.compile('|'.join(re.escape(alias) for alias in sorted(_LOOKUP, key=len, reverse=True)))


def normalized(value):
    return re.sub(r'\s+', '', unicodedata.normalize('NFKC', value).casefold())


def canonical_feature(value):
    return _PATTERN.sub(lambda match: _LOOKUP[match.group()], normalized(value))


def equivalent_forms(value):
    return ALIASES.get(canonical_feature(value), (value.strip().casefold(),))
