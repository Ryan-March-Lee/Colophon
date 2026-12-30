"""HTTP JSON 契约模型。

请求模型统一使用 ``*In``，响应模型统一使用 ``*Out``；阶段 2 的模型集中
放在本模块，路由模块只负责导入和使用。JSON 字段名是对外兼容契约，现有
snake_case / camelCase 字段保持原样，不引入全局别名生成器。确需让 Python
属性名与 JSON 字段名不同时，只使用显式别名，并同步更新读取、序列化与契约
测试。
"""

from __future__ import annotations

from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field

from .. import sharing


# 文献响应保留 repo 可能追加的扩展字段，避免响应模型静默丢弃数据。
# 标签树结构固定，额外字段直接报错，强制同步维护契约。
# 响应严格校验类型，避免把服务端的字符串数值等错误静默转换成合法 JSON。
_ITEM_RESPONSE_CONFIG = ConfigDict(extra="allow", strict=True)
_DYNAMIC_RESPONSE_CONFIG = ConfigDict(extra="allow", strict=True)
_TAG_RESPONSE_CONFIG = ConfigDict(extra="forbid", strict=True)


class ItemTagsOut(BaseModel):
    model_config = _TAG_RESPONSE_CONFIG

    year: list[str] = Field(default_factory=list)
    author: list[str] = Field(default_factory=list)
    org: list[str] = Field(default_factory=list)
    topic: list[str] = Field(default_factory=list)


class ItemOut(BaseModel):
    model_config = _ITEM_RESPONSE_CONFIG

    id: str
    title: str
    authors: list[str] = Field(default_factory=list)
    venue: str = ""
    doi: str = ""
    arxivId: str = ""
    url: str = ""
    abstract: str | None = None
    note: str = ""
    year: int | None = None
    starred: bool = False
    addedAt: str
    needsReview: bool = False
    hasFile: bool = False
    fileName: str = ""
    missing: list[str] = Field(default_factory=list)
    tags: ItemTagsOut = Field(default_factory=ItemTagsOut)
    topicIds: list[str] = Field(default_factory=list)
    # 未分组标签在 topicGroups 中对应 null，位置与 tags.topic 对齐。
    topicGroups: list[str | None] = Field(default_factory=list)


class ItemListOut(BaseModel):
    model_config = _TAG_RESPONSE_CONFIG

    items: list[ItemOut] = Field(default_factory=list)
    total: int = Field(ge=0)


class TagOut(BaseModel):
    """组内标签；未分组标签额外携带显式的 group_id=null。"""

    model_config = _TAG_RESPONSE_CONFIG

    id: str
    name: str
    color: str = ""
    definition: str = ""
    count: int = Field(ge=0)


class UnfiledTagOut(TagOut):
    group_id: None = None


class TagGroupOut(BaseModel):
    model_config = _TAG_RESPONSE_CONFIG

    id: str
    name: str
    color: str = ""
    position: int
    tags: list[TagOut] = Field(default_factory=list)
    count: int = Field(ge=0)


class TagTreeOut(BaseModel):
    model_config = _TAG_RESPONSE_CONFIG

    groups: list[TagGroupOut] = Field(default_factory=list)
    unfiled: list[UnfiledTagOut] = Field(default_factory=list)
    total: int = Field(ge=0)
    unfiledCount: int = Field(ge=0)


class MetadataCandidateOut(BaseModel):
    model_config = _TAG_RESPONSE_CONFIG

    title: str | None = None
    abstract: str | None = None
    year: int | None = None
    venue: str | None = None
    doi: str | None = None
    arxiv_id: str | None = None
    url: str | None = None
    authors: list[str] | None = None
    orgs: list[str] | None = None


class MetadataMetaOut(BaseModel):
    model_config = _DYNAMIC_RESPONSE_CONFIG

    source: str
    doi: str
    arxiv_id: str
    authors: list[str]
    orgs: list[str]
    title: str | None = None
    year: int | None = None
    venue: str | None = None
    url: str | None = None
    abstract: str | None = None
    # 本地文本层可追加专利标识，冲突时追加目标 item id。
    patent: str | None = None
    conflict: str | None = None


class MetadataAIInfoOut(BaseModel):
    model_config = _DYNAMIC_RESPONSE_CONFIG

    used: bool
    mode: str
    model: str
    error: str


class MetadataNoIdAIInfoOut(BaseModel):
    model_config = _DYNAMIC_RESPONSE_CONFIG

    used: bool
    error: str


class MetadataNoIdReportOut(BaseModel):
    model_config = _DYNAMIC_RESPONSE_CONFIG

    status: Literal["no-id"]
    doi: str
    arxiv_id: str
    patent: str
    message: str
    missing: list[str]
    ai: MetadataNoIdAIInfoOut


class MetadataReportOut(BaseModel):
    model_config = _DYNAMIC_RESPONSE_CONFIG

    status: Literal["ok", "not-found"]
    source: str
    meta: MetadataMetaOut
    missing: list[str]
    patent: str
    message: str
    needsCheck: bool
    ai: MetadataAIInfoOut


class FetchMetadataOut(BaseModel):
    model_config = _TAG_RESPONSE_CONFIG

    ok: bool
    report: MetadataNoIdReportOut | MetadataReportOut
    item: ItemOut | None = None


MetadataValue = str | int | list[str] | None
MetadataField = Literal[
    "title", "authors", "orgs", "year", "venue", "doi", "arxiv_id", "url", "abstract",
]


class MetadataChangeOut(BaseModel):
    model_config = _TAG_RESPONSE_CONFIG

    field: MetadataField
    before: MetadataValue
    after: str | int | list[str]


class MetadataRefreshPreviewOut(BaseModel):
    model_config = _TAG_RESPONSE_CONFIG

    changes: list[MetadataChangeOut]
    conflicts: list[str]
    token: str
    candidate: MetadataCandidateOut
    source: str
    found: bool


class MetadataRefreshOut(BaseModel):
    model_config = _TAG_RESPONSE_CONFIG

    updated: int = Field(ge=0)


class MetadataQueueResultOut(BaseModel):
    model_config = _TAG_RESPONSE_CONFIG

    id: str
    title: str
    status: str
    complete: bool
    message: str


class MetadataQueueFetchOut(BaseModel):
    model_config = _TAG_RESPONSE_CONFIG

    total: int = Field(ge=0)
    ok: int = Field(ge=0)
    completed: int = Field(ge=0)
    results: list[MetadataQueueResultOut]


class TagListOut(BaseModel):
    model_config = _TAG_RESPONSE_CONFIG

    tags: list[TagOut]
    total: int = Field(ge=0)


class GroupOut(BaseModel):
    model_config = _TAG_RESPONSE_CONFIG

    id: str
    name: str


class GroupDeleteOut(BaseModel):
    model_config = _TAG_RESPONSE_CONFIG

    ok: bool
    movedToUnfiled: int = Field(ge=0)


class TagGroupAssignmentOut(BaseModel):
    model_config = _TAG_RESPONSE_CONFIG

    tag_id: str
    group_id: str | None


class TagDefinitionOut(BaseModel):
    model_config = _TAG_RESPONSE_CONFIG

    tag_id: str
    definition: str


class TagRenameSourceOut(BaseModel):
    model_config = _TAG_RESPONSE_CONFIG

    id: str
    name: str
    definition: str
    group_id: str | None
    group_name: str | None


class TagRenameOut(BaseModel):
    model_config = _TAG_RESPONSE_CONFIG

    action: Literal["rename", "merge", "unchanged"]
    source: TagRenameSourceOut
    target: TagRenameSourceOut | None
    name: str
    item_count: int = Field(ge=0)
    token: str


class TagDeleteOut(BaseModel):
    model_config = _TAG_RESPONSE_CONFIG

    ok: bool
    affectedItems: int = Field(ge=0)


class OkOut(BaseModel):
    model_config = _TAG_RESPONSE_CONFIG

    ok: bool


class DeleteItemOut(BaseModel):
    model_config = _TAG_RESPONSE_CONFIG

    ok: bool
    filesDeleted: int = Field(ge=0)


class HealthOut(BaseModel):
    model_config = _TAG_RESPONSE_CONFIG

    ok: bool
    app: str
    version: str
    apiRevision: int
    startupId: str


class ItemPatchIn(BaseModel):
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


class ImportedResultOut(BaseModel):
    model_config = _TAG_RESPONSE_CONFIG

    status: Literal["imported"]
    item_id: str
    title: str
    filename: str


class AttachedResultOut(BaseModel):
    model_config = _TAG_RESPONSE_CONFIG

    status: Literal["attached"]
    item_id: str
    filename: str


class DuplicateResultOut(BaseModel):
    model_config = _TAG_RESPONSE_CONFIG

    status: Literal["duplicate"]
    item_id: str
    filename: str


class ImportErrorResultOut(BaseModel):
    model_config = _TAG_RESPONSE_CONFIG

    status: Literal["error"]
    reason: str
    filename: str


ImportResultOut = ImportedResultOut | AttachedResultOut | DuplicateResultOut | ImportErrorResultOut


class ImportResultsOut(BaseModel):
    model_config = _TAG_RESPONSE_CONFIG

    total: int = Field(ge=0)
    imported: int = Field(ge=0)
    attached: int = Field(ge=0)
    duplicates: int = Field(ge=0)
    errors: list[ImportErrorResultOut]
    results: list[ImportResultOut]


class AttachPdfExistsOut(BaseModel):
    model_config = _TAG_RESPONSE_CONFIG

    status: Literal["exists"]
    item_id: str


AttachPdfOut = AttachedResultOut | AttachPdfExistsOut | DuplicateResultOut


class ShareConflictOut(BaseModel):
    model_config = _TAG_RESPONSE_CONFIG

    title: str
    reason: str


class ShareImportOut(BaseModel):
    model_config = _TAG_RESPONSE_CONFIG

    token: str
    added: int = Field(ge=0)
    merged: int = Field(ge=0)
    conflicts: list[ShareConflictOut]
    hasNotes: bool
    # 含原文件的压缩包：pdfs 为清单里的原文件数，pdfsAttached 为确认导入后实际挂载数。
    pdfs: int = Field(default=0, ge=0)
    pdfsAttached: int = Field(default=0, ge=0)


class FSEntryOut(BaseModel):
    model_config = _TAG_RESPONSE_CONFIG

    name: str
    path: str


class FSRootOut(FSEntryOut):
    kind: Literal["desktop", "downloads", "documents", "home", "drive"]


class FSListOut(BaseModel):
    model_config = _TAG_RESPONSE_CONFIG

    path: str
    parent: str | None
    roots: list[FSRootOut]
    dirs: list[FSEntryOut]
    files: list[FSEntryOut]
    truncated: bool


class ImportPathsIn(BaseModel):
    paths: list[str] = Field(default_factory=list, max_length=5000)
    folder: str | None = None


class ShareExportIn(BaseModel):
    item_ids: list[str] = Field(min_length=1, max_length=sharing.MAX_ITEMS)
    groups: bool = False
    notes: bool = False
    files: bool = False


class ShareImportIn(BaseModel):
    path: str
    token: str | None = Field(default=None, pattern=r"^[0-9a-f]{64}$")


class AISettingsOut(BaseModel):
    model_config = _TAG_RESPONSE_CONFIG

    baseUrl: str
    model: str
    hasKey: bool
    keyHint: str
    contextTokens: int | None
    pdfMode: Literal["auto", "pdf", "text"]


class AICitationOut(BaseModel):
    model_config = _TAG_RESPONSE_CONFIG

    itemId: str
    title: str
    page: int = Field(ge=0)
    kind: Literal["page", "abstract"]


class AICoverageOut(BaseModel):
    model_config = _DYNAMIC_RESPONSE_CONFIG

    mode: Literal["direct", "retrieved", "batched"]
    readCount: int = Field(ge=0)
    pdf: int = Field(ge=0)
    text: int = Field(ge=0)
    partial: int = Field(ge=0)
    abstract: int = Field(ge=0)
    unavailable: int = Field(ge=0)
    batchCount: int | None = Field(default=None, ge=0)
    pdfFallback: bool | None = None


class StoredAICoverageOut(BaseModel):
    """历史 coverage 可能来自旧版本；保留原形，不强制补齐当前字段。"""

    model_config = _DYNAMIC_RESPONSE_CONFIG

    mode: str | None = None
    readCount: int | None = Field(default=None, ge=0)
    pdf: int | None = Field(default=None, ge=0)
    text: int | None = Field(default=None, ge=0)
    partial: int | None = Field(default=None, ge=0)
    abstract: int | None = Field(default=None, ge=0)
    unavailable: int | None = Field(default=None, ge=0)
    batchCount: int | None = Field(default=None, ge=0)
    pdfFallback: bool | None = None
    scopeCount: int | None = Field(default=None, ge=0)


class AIAskOut(BaseModel):
    model_config = _TAG_RESPONSE_CONFIG

    conversationId: str
    answer: str
    citations: list[AICitationOut]
    scopeCount: int = Field(ge=0)
    coverage: AICoverageOut
    model: str


class ConversationScopeOut(BaseModel):
    model_config = _DYNAMIC_RESPONSE_CONFIG

    itemIds: list[str] | None = None
    count: int | None = Field(default=None, ge=0)


class ConversationCitationOut(BaseModel):
    """旧会话引用可能缺少当前字段，或带有历史扩展字段。"""

    model_config = _DYNAMIC_RESPONSE_CONFIG

    itemId: str | None = None
    title: str | None = None
    page: int | None = Field(default=None, ge=0)
    kind: str | None = None


class ConversationMessageOut(BaseModel):
    model_config = _TAG_RESPONSE_CONFIG

    role: Literal["user", "assistant", "system"]
    content: str
    citations: list[ConversationCitationOut]
    model: str | None
    coverage: StoredAICoverageOut | None
    createdAt: str


class ConversationOut(BaseModel):
    model_config = _TAG_RESPONSE_CONFIG

    id: str
    title: str
    scope: ConversationScopeOut
    createdAt: str
    messages: list[ConversationMessageOut]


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


class CleanCandidateOut(BaseModel):
    model_config = _TAG_RESPONSE_CONFIG

    id: str
    name: str
    action: Literal["auto", "review", "drop"]
    suggest: str
    reason: str
    count: int = Field(ge=0)


class CleanTotalsOut(BaseModel):
    model_config = _TAG_RESPONSE_CONFIG

    authors: int = Field(ge=0)
    orgs: int = Field(ge=0)
    authorCandidates: int = Field(ge=0)
    orgCandidates: int = Field(ge=0)


class CleanScanOut(BaseModel):
    model_config = _TAG_RESPONSE_CONFIG

    authors: list[CleanCandidateOut]
    orgs: list[CleanCandidateOut]
    totals: CleanTotalsOut


class CleanApplyOut(BaseModel):
    model_config = _TAG_RESPONSE_CONFIG

    authorsRenamed: int = Field(ge=0)
    authorsDropped: int = Field(ge=0)
    orgsRenamed: int = Field(ge=0)
    orgsDropped: int = Field(ge=0)
    itemsTouched: int = Field(ge=0)


class CleanOpIn(BaseModel):
    id: str
    action: Literal["rename", "drop"]
    value: str | None = None


class CleanApplyIn(BaseModel):
    authors: list[CleanOpIn] = Field(default_factory=list, max_length=2000)
    orgs: list[CleanOpIn] = Field(default_factory=list, max_length=2000)
