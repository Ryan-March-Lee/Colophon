"""在线元数据源：arXiv、Crossref、OpenAlex。"""

from __future__ import annotations

import difflib
import json
import re
import urllib.parse
import xml.etree.ElementTree as ET

from .meta_common import (
    GENERIC_TITLES,
    TITLE_MATCH,
    _clean,
    _get,
    _norm_title,
)

# ---------------------------------------------------------------- 数据源

def fetch_arxiv(arxiv_id: str) -> dict | None:
    url = "https://export.arxiv.org/api/query?id_list=" + urllib.parse.quote(arxiv_id)
    xml = _get(url, accept="application/atom+xml")
    ns = {"a": "http://www.w3.org/2005/Atom", "x": "http://arxiv.org/schemas/atom"}
    root = ET.fromstring(xml)
    entry = root.find("a:entry", ns)
    if entry is None:
        return None

    title = _clean(entry.findtext("a:title", "", ns))
    if not title:
        return None
    abstract = _clean(entry.findtext("a:summary", "", ns))
    authors = [_clean(a.findtext("a:name", "", ns)) for a in entry.findall("a:author", ns)]
    published = entry.findtext("a:published", "", ns) or ""
    year = int(published[:4]) if published[:4].isdigit() else None
    doi = (entry.findtext("x:doi", "", ns) or "").strip() or f"10.48550/arXiv.{arxiv_id}"
    venue = _clean(entry.findtext("x:journal_ref", "", ns)) or "arXiv"

    return {
        "source": "arXiv",
        "title": title,
        "abstract": abstract,
        "authors": [a for a in authors if a],
        "orgs": [],
        "year": year,
        "venue": venue,
        "doi": doi,
        "arxiv_id": arxiv_id,
        "url": f"https://arxiv.org/abs/{arxiv_id}",
    }


def _crossref_orgs(msg: dict) -> list[str]:
    """从 Crossref 作者的 affiliation 中提取单位并去重。"""
    orgs: list[str] = []
    seen: set[str] = set()
    for person in msg.get("author") or []:
        affiliations = person.get("affiliation") or []
        if isinstance(affiliations, dict):
            affiliations = [affiliations]
        for affiliation in affiliations:
            if isinstance(affiliation, dict):
                name = affiliation.get("name") or ""
            else:
                name = affiliation
            name = _clean(str(name or ""))
            key = name.casefold()
            if name and key not in seen:
                seen.add(key)
                orgs.append(name)
    return orgs


def _crossref_meta(msg: dict, doi: str) -> dict | None:
    titles = msg.get("title") or []
    title = _clean(titles[0]) if titles else ""
    if not title:
        return None

    authors = []
    for person in msg.get("author") or []:
        name = _clean(" ".join(p for p in (person.get("given"), person.get("family")) if p))
        if name:
            authors.append(name)

    year = None
    for key in ("published-print", "published-online", "issued", "created"):
        parts = (msg.get(key) or {}).get("date-parts") or []
        if parts and parts[0] and parts[0][0]:
            year = int(parts[0][0])
            break

    venue = ""
    for key in ("container-title", "event", "publisher"):
        value = msg.get(key)
        if isinstance(value, list) and value:
            venue = _clean(str(value[0]))
            break
        if isinstance(value, str) and value:
            venue = _clean(value)
            break

    abstract = re.sub(r"<[^>]+>", " ", msg.get("abstract") or "")
    abstract = _clean(abstract)

    return {
        "source": "Crossref",
        "title": title,
        "abstract": abstract,
        "authors": authors,
        "orgs": _crossref_orgs(msg),
        "year": year,
        "venue": venue,
        "doi": (msg.get("DOI") or doi).lower(),
        "arxiv_id": "",
        "url": (msg.get("URL") or f"https://doi.org/{doi}"),
    }


def fetch_crossref(doi: str) -> dict | None:
    url = "https://api.crossref.org/works/" + urllib.parse.quote(doi, safe="/")
    data = json.loads(_get(url))
    return _crossref_meta(data.get("message") or {}, doi)


def search_crossref(title: str) -> dict | None:
    """按标题反查 Crossref；相似度不够高就当作没找到，避免抓到同主题的另一篇。"""
    query = _clean(re.sub(r"[_]+", " ", title or ""))
    key = _norm_title(query)
    if not key or (len(key) < 12 and not re.search(r"[\u4e00-\u9fff]", key)):
        return None
    if key in GENERIC_TITLES:
        return None

    url = (
        "https://api.crossref.org/works?rows=5"
        "&select=DOI,title,author,issued,container-title,abstract,URL"
        "&query.bibliographic=" + urllib.parse.quote(query)
    )
    data = json.loads(_get(url))
    best = None
    best_ratio = 0.0
    for item in (data.get("message") or {}).get("items") or []:
        titles = item.get("title") or []
        candidate = _clean(titles[0]) if titles else ""
        if not candidate:
            continue
        ratio = difflib.SequenceMatcher(None, _norm_title(candidate), key).ratio()
        if ratio > best_ratio:
            best, best_ratio = item, ratio
    if best is None or best_ratio < TITLE_MATCH:
        return None
    return _crossref_meta(best, (best.get("DOI") or "").strip())


def _openalex_abstract(index: dict | None) -> str:
    if not index:
        return ""
    positions: dict[int, str] = {}
    for word, places in index.items():
        for pos in places:
            positions[pos] = word
    return " ".join(positions[i] for i in sorted(positions))


def fetch_openalex(doi: str) -> dict | None:
    url = "https://api.openalex.org/works/doi:" + urllib.parse.quote(doi, safe="/")
    data = json.loads(_get(url))
    title = _clean(data.get("title") or "")
    if not title:
        return None

    authors = []
    orgs = []
    for authorship in data.get("authorships") or []:
        name = _clean((authorship.get("author") or {}).get("display_name") or "")
        if name:
            authors.append(name)
        for inst in authorship.get("institutions") or []:
            inst_name = _clean(inst.get("display_name") or "")
            if inst_name and inst_name not in orgs:
                orgs.append(inst_name)

    location = data.get("primary_location") or {}
    source = location.get("source") or {}
    venue = _clean(source.get("display_name") or "")
    raw_doi = (data.get("doi") or "").replace("https://doi.org/", "")

    return {
        "source": "OpenAlex",
        "title": title,
        "abstract": _openalex_abstract(data.get("abstract_inverted_index")),
        "authors": authors,
        "orgs": orgs,
        "year": data.get("publication_year"),
        "venue": venue,
        "doi": raw_doi.lower(),
        "arxiv_id": "",
        "url": raw_doi and f"https://doi.org/{raw_doi}" or "",
    }
