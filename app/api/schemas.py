from __future__ import annotations

from typing import Annotated, Literal

from pydantic import BaseModel, Field

from .. import sharing


class ItemPatch(BaseModel):
    starred: bool | None = None
    note_md: str | None = None


class TagEditIn(BaseModel):
    definition: str = Field(default="", max_length=120)


class TagRenameIn(BaseModel):
    name: str = Field(min_length=1, max_length=120)


class TagRenameConfirmIn(TagRenameIn):
    token: str = Field(pattern=r"^[0-9a-f]{64}$")


class TagIn(BaseModel):
    facet: Literal["topic", "author", "org", "year"]
    name: str = Field(min_length=1, max_length=120)
    # 只在 facet="topic" 时生效；都给或都不给都合法（都不给 = 未分组）
    group_id: str | None = None
    group_name: str | None = Field(default=None, max_length=120)
    # 阅读器使用明确的分组，检查已有同名标签的归属。
    require_group_match: bool = False


class GroupIn(BaseModel):
    name: str = Field(min_length=1, max_length=120)
    color: str | None = Field(default=None, max_length=32)


class GroupAssignIn(BaseModel):
    tag_id: str
    # 省略或 null = 移回未分组
    group_id: str | None = None
    group_name: str | None = Field(default=None, max_length=120)
    # 显式 null 校验未分组；省略则不校验来源组。
    expected_group_id: str | None = None


class MergeIn(BaseModel):
    facet: Literal["topic", "author", "org"]
    from_name: str = Field(min_length=1, max_length=120)
    to_name: str = Field(min_length=1, max_length=120)


class FieldsIn(BaseModel):
    title: str | None = None
    abstract: str | None = None
    year: int | None = None
    venue: str | None = None
    doi: str | None = None
    arxiv_id: str | None = None
    url: str | None = None
    authors: list[str] | None = None
    orgs: list[str] | None = None


class MetadataRefreshIn(BaseModel):
    candidate: FieldsIn
    token: str = Field(pattern=r"^[0-9a-f]{64}$")


class FetchQueueIn(BaseModel):
    limit: int = Field(default=10, ge=1, le=50)
    itemId: str | None = None


class ImportPathsIn(BaseModel):
    paths: list[str] = Field(default_factory=list, max_length=5000)
    folder: str | None = None


class ShareExportIn(BaseModel):
    item_ids: list[str] = Field(min_length=1, max_length=sharing.MAX_ITEMS)
    groups: bool = False
    notes: bool = False


class ShareImportIn(BaseModel):
    path: str
    token: str | None = Field(default=None, pattern=r"^[0-9a-f]{64}$")


class AISettingsIn(BaseModel):
    baseUrl: str | None = None
    model: str | None = None
    apiKey: str | None = None
    clearKey: bool = False
    contextTokens: Literal[0] | Annotated[int, Field(ge=2048, le=10_000_000)] | None = None
    pdfMode: Literal["auto", "pdf", "text"] | None = None


class AskIn(BaseModel):
    question: str = Field(min_length=1, max_length=4000)
    itemIds: list[str] = Field(default_factory=list)
    conversationId: str | None = None
    includeCitations: bool = True


class CleanOp(BaseModel):
    id: str
    action: Literal["rename", "drop"]
    value: str | None = None


class CleanApplyIn(BaseModel):
    authors: list[CleanOp] = Field(default_factory=list, max_length=2000)
    orgs: list[CleanOp] = Field(default_factory=list, max_length=2000)
