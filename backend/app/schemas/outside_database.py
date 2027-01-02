"""Schemas for looking inside another application's database."""

from typing import Dict, List, Literal, Optional

from pydantic import BaseModel, Field


class OutsideDatabaseStatus(BaseModel):
    """Whether a connection is set up, and to where. Never the password."""

    connected: bool
    host: Optional[str] = None
    port: Optional[int] = None
    database: Optional[str] = None
    username: Optional[str] = None
    tls_mode: Optional[Literal["verify", "verify_ca", "encrypt_only"]] = None


class OutsideColumnResponse(BaseModel):
    name: str
    column_type: str
    nullable: bool
    primary_key: bool
    comment: str
    # False for pictures and other binary contents, which are never read.
    readable: bool
    # True when the sample says only whether a value is there.
    sample_hidden: bool


class OutsideTableResponse(BaseModel):
    name: str
    is_view: bool
    # The other server's own estimate; absent for a view.
    estimated_rows: Optional[int] = None
    comment: str
    columns: List[OutsideColumnResponse]


class OutsideDatabaseOverview(BaseModel):
    server_version: str
    # The address the other server sees The Logbook connect from.
    seen_as: Optional[str] = None
    write_access: Literal["none", "can_write", "unknown"]
    tables: List[OutsideTableResponse]
    tables_truncated: bool


class OutsideTableSampleRequest(BaseModel):
    table: str = Field(min_length=1, max_length=64)


class OutsideTableSample(BaseModel):
    table: OutsideTableResponse
    row_count: int
    # True when there are more rows than were counted.
    row_count_capped: bool
    rows: List[Dict[str, Optional[str]]]
