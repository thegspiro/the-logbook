"""Link shortener: requests and responses (snake_case on the wire)."""

from datetime import date, datetime
from typing import Optional

from pydantic import BaseModel, ConfigDict, Field

from app.schemas.base import UTCDateTime
from app.services.short_link_service import (
    MAX_CODE_LENGTH,
    MAX_DESTINATION_LENGTH,
    MAX_TITLE_LENGTH,
)


class ShortLinkCreate(BaseModel):
    destination_url: str = Field(min_length=1, max_length=MAX_DESTINATION_LENGTH)
    title: Optional[str] = Field(default=None, max_length=MAX_TITLE_LENGTH)
    # Omitted: the server generates one.
    code: Optional[str] = Field(default=None, max_length=MAX_CODE_LENGTH)
    expires_at: Optional[UTCDateTime] = None


class ShortLinkUpdate(BaseModel):
    """Every field optional: an omitted one is left alone, a null clears it.

    The code is not here. It is what is printed on the flyer, so a link's
    code is fixed once it exists.
    """

    destination_url: Optional[str] = Field(
        default=None, min_length=1, max_length=MAX_DESTINATION_LENGTH
    )
    title: Optional[str] = Field(default=None, max_length=MAX_TITLE_LENGTH)
    is_active: Optional[bool] = None
    expires_at: Optional[UTCDateTime] = None


class ShortLinkResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    code: str
    # "/go/<code>". The client joins it to the address it is being used on,
    # since the server does not know what name the department reaches it by.
    short_path: str
    destination_url: str
    title: Optional[str] = None
    is_active: bool
    expires_at: Optional[datetime] = None
    # Whether a visitor is redirected right now: active and not expired.
    is_live: bool
    click_count: int
    last_clicked_at: Optional[datetime] = None
    created_by: Optional[str] = None
    created_at: datetime
    updated_at: datetime


class ShortLinkListResponse(BaseModel):
    items: list[ShortLinkResponse]
    total: int


class DailyClicks(BaseModel):
    date: date
    clicks: int


class ClickBreakdownRow(BaseModel):
    label: str
    clicks: int


class ShortLinkStatsResponse(BaseModel):
    link: ShortLinkResponse
    # The window the figures below cover, in days ending today.
    days: int
    # How long click detail is kept; nothing older can be reported.
    retention_days: int
    # People only. Crawlers and link previews are counted in bot_hits.
    total_clicks: int
    unique_visitors: int
    bot_hits: int
    series: list[DailyClicks]
    referrers: list[ClickBreakdownRow]
    devices: list[ClickBreakdownRow]
    browsers: list[ClickBreakdownRow]
    operating_systems: list[ClickBreakdownRow]
