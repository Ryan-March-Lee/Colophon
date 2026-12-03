"""元数据识别的公共底座：常量、正则与字段校验。"""

from __future__ import annotations

import re
import urllib.parse
import urllib.request
from datetime import date
from pathlib import Path

UA = "Colophon/0.1 (local literature manager)"
TIMEOUT = 8

DOI_RE = re.compile(r"\b10\.\d{4,9}/[-._;()/:A-Za-z0-9]+\b")
ARXIV_RE = re.compile(r"(?:arxiv[:/\s]|abs/)(\d{4}\.\d{4,5})(?:v\d+)?", re.I)
ARXIV_BARE_RE = re.compile(r"\b(\d{4}\.\d{4,5})(?:v\d+)?\b")
PATENT_RE = re.compile(
    r"\b(WO\s?\d{4}/?\d{5,6}|EP\s?\d{7}|US\s?\d{7,8}|CN\s?\d{9})\s?[A-Z]\d?\b",
    re.I,
)
YEAR_RE = re.compile(r"\b(1[89]\d{2}|20\d{2})\b")

MIN_TEXT_CHARS = 200       # 少于这个长度基本就是没有文本层
MAX_PROMPT_CHARS = 7000    # 送模型的首页文本上限
MAX_IMAGE_WIDTH = 1600     # 首页渲染后的像素宽度上限，控制识图 token
VISION_DPI = 150
TITLE_MATCH = 0.9          # 标题反查 Crossref 的最低相似度，低于这个宁可不要
MIN_YEAR, MAX_YEAR = 1800, date.today().year + 1
MAX_ABSTRACT_CHARS = 6000
FIELD_LABELS = {
    "title": "标题", "authors": "作者", "year": "年份", "venue": "期刊 / 会议",
    "orgs": "单位", "abstract": "摘要",
}

ABSTRACT_HEADING_RE = re.compile(
    r"^[ \t]*(?:[（(]57[）)][ \t]*)?(?:a[ \t]*b[ \t]*s[ \t]*t[ \t]*r[ \t]*a[ \t]*c[ \t]*t"
    r"|abstmct|abstruct|摘[ \t]*要)"
    r"(?:[ \t]*[:：—–-][ \t]*|[ \t]*\.[ \t]+|(?=[ \t]*$)|[ \t]+(?=(?-i:[A-Z\u4e00-\u9fff])))",
    re.MULTILINE | re.IGNORECASE,
)
ABSTRACT_END_RE = re.compile(
    r"^[ \t]*(?:"
    r"(?:index[ \t]+terms|key[ \t]*words|kryuiordi|关键词|关键字)[ \t]*(?=[:：—–-]|$)"
    r"|(?:(?:\d+(?:\.\d+)*[.、]?|[IVX]+\.|[一二三四五六七八九十]+、)[ \t]*)?"
    r"(?:introduction|overview|nomenclature|article[ \t]+info(?:rmation)?|"
    r"references|绪论|引言|前言|技术领域|背景技术|权利要求书)[ \t]*(?=[.:：、]|$)"
    r"|received[ \t]+\d{1,2}[ \t]+[a-z]{3,}[ \t]+\d{4}\b"
    r"|manuscript[ \t]+received\b"
    r")",
    re.MULTILINE | re.IGNORECASE,
)

JUNK_VENUE_RE = re.compile(
    r"^(?:pdf|patent\s*pdf|unknown|untitled|none|n/?a|microsoft(\s+word)?|"
    r"adobe.*|scan(ned)?.*|document|paper)$",
    re.I,
)
JUNK_TITLE_RE = re.compile(
    r"^(?:untitled|no\s*title|document\d*|microsoft\s+word.*|.*\.(?:pdf|docx?|tex|dvi))$",
    re.I,
)
JUNK_AUTHOR_RE = re.compile(
    r"^(?:unknown|administrator|admin|user|owner|author|microsoft.*|adobe.*|.*patsnap.*)$",
    re.I,
)
GENERIC_TITLES = {
    "paper", "article", "document", "untitled", "download", "full text",
    "main", "manuscript", "preprint", "thesis", "report",
}


def _clean(text: str) -> str:
    return " ".join((text or "").split())


def _get(url: str, accept: str = "application/json") -> bytes:
    req = urllib.request.Request(url, headers={"User-Agent": UA, "Accept": accept})
    with urllib.request.urlopen(req, timeout=TIMEOUT) as resp:
        return resp.read()


def _norm_title(text: str) -> str:
    return " ".join(re.findall(r"[a-z0-9\u4e00-\u9fff]+", (text or "").lower()))


def _valid_year(value) -> int | None:
    try:
        year = int(str(value).strip()[:4])
    except (TypeError, ValueError):
        return None
    return year if MIN_YEAR <= year <= MAX_YEAR else None



# ---------------------------------------------------------------- 识别

def detect_identifiers(text: str) -> tuple[str, str]:
    """返回 (doi, arxiv_id)。先找 DOI，再找 arXiv 编号。"""
    text = text or ""
    doi = ""
    match = DOI_RE.search(text)
    if match:
        doi = match.group(0).rstrip(".,;)]}")

    arxiv = ""
    match = ARXIV_RE.search(text)
    if match:
        arxiv = match.group(1)
    elif not doi:
        match = ARXIV_BARE_RE.search(text)
        if match:
            arxiv = match.group(1)

    if not doi and arxiv:
        doi = f"10.48550/arXiv.{arxiv}"
    return doi, arxiv


def detect_patent(text: str) -> str:
    """从文本里找 WO / EP / US 专利公告号。"""
    match = PATENT_RE.search(text or "")
    if not match:
        return ""
    return re.sub(r"[^A-Z0-9]", "", match.group(1).upper())


def _patent_meta(number: str) -> dict | None:
    num = re.sub(r"[^A-Z0-9]", "", (number or "").upper())
    match = re.match(r"([A-Z]{2})(\d+)", num)
    if not match:
        return None
    office, digits = match.group(1), match.group(2)
    year = None
    if office == "WO" and len(digits) >= 8:
        # WO2009/081341：编号本身带公开年份
        year = _valid_year(digits[:4])
    venue = {"WO": "WIPO", "EP": "EPO", "US": "USPTO", "CN": "CNIPA"}.get(
        office, office
    )
    return {
        "source": "专利号",
        "title": "",
        "abstract": "",
        "authors": [],
        "orgs": [],
        "year": year,
        "venue": venue,
        "doi": "",
        "arxiv_id": "",
        "url": "https://patents.google.com/patent/" + num,
        "patent": num,
    }

def _usable_title(value: str) -> str:
    title = _clean(value).strip(" ._-")
    if len(title) < 8 or len(title) > 400:
        return ""
    if DOI_RE.search(title) or ARXIV_RE.search(title) or PATENT_RE.search(title):
        return ""
    if JUNK_TITLE_RE.match(title):
        return ""
    if title.casefold() in GENERIC_TITLES:
        return ""
    if sum(ch.isalpha() for ch in title) < 6:
        return ""
    return title


def _usable_venue(value: str) -> str:
    venue = _clean(value).strip(" .,;")
    if len(venue) < 3 or len(venue) > 200:
        return ""
    if JUNK_VENUE_RE.match(venue):
        return ""
    if DOI_RE.search(venue) or ARXIV_RE.search(venue) or PATENT_RE.search(venue):
        return ""
    if re.search(r"https?://|www\.|@", venue, re.I):
        return ""
    if sum(ch.isalpha() for ch in venue) < 3:
        return ""
    return venue


def _usable_authors(value: str) -> list[str]:
    raw = _clean(value)
    if not raw or re.search(r"https?://|www\.|@", raw, re.I):
        return []
    parts = re.split(r"\s*[;；]\s*", raw)
    if len(parts) == 1 and raw.count(",") >= 2:
        parts = [p.strip() for p in raw.split(",")]
    authors = []
    for name in parts:
        name = _clean(name)
        if not (2 <= len(name) <= 80):
            continue
        if JUNK_AUTHOR_RE.match(name):
            continue
        if sum(ch.isalpha() for ch in name) < 2:
            continue
        authors.append(name)
    return authors[:30]


def _filename_title(filename: str) -> str:
    stem = Path(filename or "").stem
    stem = re.sub(r"^[0-9a-f]{6,12}[_\-\s]+", "", stem, flags=re.I)
    return _clean(re.sub(r"[_]+", " ", stem))


def _title_key(value: str) -> str:
    return " ".join(re.findall(r"[a-z0-9\u4e00-\u9fff]+", (value or "").lower()))


def is_placeholder_title(title: str, filename: str) -> bool:
    """标题还是导入时从文件名生成的占位值，可以放心让新结果覆盖。"""
    key = _title_key(title)
    if not key:
        return True
    if key in GENERIC_TITLES:
        return True
    stem = Path(filename or "").stem
    candidates = {_title_key(stem), _title_key(_filename_title(filename))}
    candidates.discard("")
    return key in candidates

def missing_fields(meta: dict) -> list[str]:
    missing = []
    if not _clean(meta.get("title") or ""):
        missing.append("title")
    if not meta.get("authors"):
        missing.append("authors")
    if not meta.get("year"):
        missing.append("year")
    if not (meta.get("venue") or meta.get("doi") or meta.get("arxiv_id")):
        missing.append("venue")
    if not meta.get("orgs"):
        missing.append("orgs")
    if not _clean(meta.get("abstract") or ""):
        missing.append("abstract")
    return missing
