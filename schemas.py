from datetime import date, datetime, timezone
from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field, StrictStr, field_validator, model_validator


Keyword = Annotated[str, Field(min_length=1, max_length=50)]


class ImageAnalysis(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True, extra="forbid")

    title: str = Field(min_length=1, max_length=100)
    category: str = Field(min_length=1, max_length=50)
    color: str | None = Field(default=None, max_length=50)
    material: str | None = Field(default=None, max_length=100)
    brand: str | None = Field(default=None, max_length=80)
    description: str | None = Field(default=None, max_length=3000)
    keywords: list[Keyword] = Field(min_length=1, max_length=20)
    verification: "VerificationDraft | None" = None

    @field_validator("keywords")
    @classmethod
    def unique_keywords(cls, value):
        return list(dict.fromkeys(value))


class ItemCreate(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True, allow_inf_nan=False)

    title: str = Field(min_length=1, max_length=100)
    category: str = Field(min_length=1, max_length=50)
    color: str | None = Field(default=None, max_length=50)
    material: str | None = Field(default=None, max_length=100)

    description: str | None = Field(default=None, max_length=3000)
    image_path: str | None = Field(default=None, max_length=255)
    keywords: list[Keyword] = Field(default_factory=list, max_length=20)

    location: str = Field(min_length=1, max_length=200)
    latitude: float | None = Field(default=None, ge=-90, le=90)
    longitude: float | None = Field(default=None, ge=-180, le=180)

    author: str = Field(min_length=1, max_length=50)
    contact: str | None = Field(default=None, min_length=1, max_length=200)
    event_date: date | None = None
    report_type: Literal["lost", "found"] = "found"
    status: Literal["open", "resolved"] = "open"

    @field_validator("keywords")
    @classmethod
    def unique_keywords(cls, value):
        return list(dict.fromkeys(value))

    @model_validator(mode="after")
    def paired_coordinates(self):
        if (self.latitude is None) != (self.longitude is None):
            raise ValueError("위도와 경도는 함께 입력해야 합니다.")
        return self


class VerificationSetup(BaseModel):
    model_config = ConfigDict(extra="forbid")
    profile_id: Literal["universal", "earbuds", "wallet", "bag"]
    answers: dict[str, StrictStr] = Field(max_length=20)

    @field_validator('answers')
    @classmethod
    def normalize_known_brand(cls, answers, info):
        if info.data.get('profile_id') == 'universal' and 'brand' in answers:
            from services.ownership_check import canonical_brand
            answers = dict(answers)
            brand = canonical_brand(answers['brand'])
            if brand:
                answers['brand'] = brand
            else:
                del answers['brand']
        return answers


class VerificationDraft(VerificationSetup):
    """AI suggestions may omit features that cannot be seen in the photo."""

    @model_validator(mode="after")
    def valid_choices(self):
        from services.ownership_check import common_profile, profile_for
        if self.profile_id == 'universal':
            if 'brand' in self.answers and (not self.answers['brand'].strip() or len(self.answers['brand']) > 80):
                raise ValueError('확인된 브랜드 이름을 80자 이내로 입력해 주세요.')
            profile = common_profile(self.answers)
        else:
            profile = profile_for(self.profile_id)
        fields = {field['id']: field for field in profile['fields']}
        if any(key not in fields or value not in {option['value'] for option in fields[key]['options']}
               for key, value in self.answers.items()):
            raise ValueError('지원하는 문항과 선택지만 사용할 수 있습니다.')
        return self


class VerificationUpdate(VerificationSetup):
    expected_revision: int = Field(ge=0)


class OwnershipSubmission(BaseModel):
    model_config = ConfigDict(extra="forbid")
    revision: int = Field(ge=1)
    answers: dict[str, StrictStr] = Field(max_length=20)
    choice: bool = False


class ItemRegistration(ItemCreate):
    verification: VerificationSetup | None = None
    expected_verification_revision: int | None = Field(default=None, ge=0)


class CampusLocation(BaseModel):
    kind: Literal["building", "field", "square", "road", "outside"]
    label: str
    feature_id: str | None = None


class ItemRead(ItemCreate):
    model_config = ConfigDict(from_attributes=True)

    id: int
    created_at: datetime
    is_mine: bool = False
    has_image: bool = False
    image_locked: bool = False
    description_locked: bool = False
    characteristics_locked: bool = False
    building: str = "기타"
    location_locked: bool = False
    ownership_check_available: bool = False
    campus_location: CampusLocation | None = None

    @field_validator("created_at")
    @classmethod
    def utc_created_at(cls, value):
        # SQLite drops timezone metadata even with DateTime(timezone=True).
        if value.tzinfo is None:
            return value.replace(tzinfo=timezone.utc)
        return value.astimezone(timezone.utc)


class ImageUploadResponse(BaseModel):
    image_path: str


class ImageAnalysisResponse(ImageAnalysis):
    image_path: str


class ItemStatusUpdate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    status: Literal["open", "resolved"]
