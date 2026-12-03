"""PDF 文本层首页的启发式解析：标题、作者、单位、年份与期刊。"""

from __future__ import annotations

import re

from .meta_common import (
    YEAR_RE,
    _clean,
    _usable_title,
    _usable_venue,
    _valid_year,
    detect_identifiers,
    detect_patent,
)

LOCAL_TEXT_MAX_LINES = 80
LOCAL_META_STOP_RE = re.compile(
    r"^(?:corresponding author|this work|acknowledg|supported|funded|email|e-mail)\b",
    re.I,
)
LOCAL_ORG_RE = re.compile(
    r"\b(?:department|dept\.?|university|institute|institution|school|college|"
    r"laboratory|laboratories|lab\.?|center|centre|hospital|faculty|academy|"
    r"polytechnic|corporation|company|"
    r"inc\.?|ltd\.?|national|observatory|foundation|instituto|istituto|"
    r"universit(?:y|à|a)|politecnico|dipartimento|laboratoire|laboratorio|"
    r"école|ecole)\b"
    r"|(?:大学|学院|研究院|研究所|实验室|中心|医院|科学院|学校|公司|研究中心)",
    re.I,
)
LOCAL_VENUE_RE = re.compile(
    r"\b(?:IEEE|ACM|Springer|Elsevier|Transactions|Journal|Proceedings|"
    r"Conference|Workshop|Symposium|Letters|Review|Magazine)\b",
    re.I,
)
LOCAL_STOP_RE = re.compile(
    r"^(?:abst\w*|摘要|index\s+terms?|keywords?|key\s+words?|"
    r"i\.?\s*introduction|introduction|1\.?\s+introduction)\b",
    re.I,
)
LOCAL_ROLE_RE = re.compile(
    r"(?:IEEE\s+)?(?:student|senior|associate|fellow|life|graduate|"
    r"undergraduate)?\s*member\b|\bIEEE\b",
    re.I,
)
LOCAL_CREDENTIAL_RE = re.compile(
    r"\b(?:IEEE\s+)?(?:student|senior|associate|life|graduate|undergraduate)?"
    r"\s*(?:member|fellow)\b|\bIEEE\b",
    re.I,
)


AUTHOR_TITLE_WORDS = frozenset({
    "abstract", "algorithm", "algorithms", "amplifier", "amplifiers", "analysis", "approach",
    "artificial", "assisted", "automatic", "based", "boundary", "broadband", "circuit",
    "circuits", "constraint", "continuous", "data", "design", "doherty", "experimental",
    "field", "filter", "for", "frequency", "from", "geometrical", "intelligence", "inversion",
    "layer", "learning", "line", "matching", "metadata", "method", "mixed", "mode", "model",
    "modeling", "network", "neural", "optimization", "output", "overlap", "overview", "part",
    "passive", "passives", "performance", "power", "science", "structure", "structures",
    "study", "synthesis", "system", "technology", "test", "text", "theoretical", "transformer",
    "transformers", "tuning", "using", "validation", "with",
})


def _local_line(value: str) -> str:
    """清理文本层常见的连字、软连字符和多余空白。"""
    value = (value or "").translate(
        str.maketrans({"ﬁ": "fi", "ﬂ": "fl", "ﬀ": "ff", "ﬃ": "ffi", "ﬄ": "ffl"})
    )
    return _clean(value.replace("\u00ad", ""))


def _local_lines(text: str) -> list[str]:
    return [line for line in (_local_line(line) for line in (text or "").splitlines()) if line]


def _is_page_marker(line: str) -> bool:
    return bool(
        re.fullmatch(r"(?:\d{1,4}|[A-Z]?\s*-\s*\d{1,4}|[A-Z0-9]{1,8}-\d{1,4})", line)
    )


def _is_local_header(line: str) -> bool:
    if _is_page_marker(line):
        return True
    # 作者署名经常含有 “Fellow, IEEE” 或 “IEEE Member”；这不是期刊页眉。
    if re.search(r"\b(?:member|fellow)\b", line, re.I) and (
        "," in line or re.search(r"\s+(?:and|&)\s+", line, re.I)
    ):
        return False
    # 作者行常带有 “IEEE Member”；不能因为其中出现 IEEE 就把它当成期刊页眉。
    if (
        LOCAL_ROLE_RE.search(line)
        and re.search(r"\bmember\b", line, re.I)
        and not re.search(
            r"\b(?:transactions|journal|proceedings|conference|workshop|"
            r"symposium|letters|review|magazine)\b",
            line,
            re.I,
        )
    ):
        return False
    if LOCAL_ROLE_RE.search(line) and not LOCAL_VENUE_RE.search(line) and not re.search(
        r"\b(?:vol\.?|no\.?|issue|transactions?)\b", line, re.I
    ):
        return False
    # 期刊头部通常位于标题前；排除它，避免把刊名当成论文标题或作者单位。
    return bool(LOCAL_VENUE_RE.search(line)) and not bool(
        re.search(r"\b(?:department|university|institute|laboratory|college)\b", line, re.I)
    )


def _is_local_org(line: str) -> bool:
    if not line or len(line) < 4 or len(line) > 240:
        return False
    if LOCAL_STOP_RE.match(line) or _is_page_marker(line):
        return False
    if re.search(r"(?:https?://|www\.|\bdoi\b|@)", line, re.I):
        return False
    if re.fullmatch(r"[\d\s.,:/()\-]+", line):
        return False
    if re.search(
        r"^(?:via|viale|street|st\.?|road|rd\.?|avenue|ave\.?|"
        r"route|box|p\.?o\.?\s+box)\b",
        line,
        re.I,
    ):
        return False
    if re.match(
        r"^(?:this work|this paper|the authors|supported|corresponding author|"
        r"email|e-mail)\b",
        line,
        re.I,
    ):
        return False
    if re.search(r"\b(?:vol\.?|no\.?|issue|october|january|february|march|april|"
                 r"may|june|july|august|september|november|december)\b", line, re.I):
        return False
    return bool(LOCAL_ORG_RE.search(line))


def _clean_local_org(line: str) -> str:
    line = re.sub(r"^\s*[\d*†‡]+\s*[.)\-:]?\s*", "", line)
    line = re.sub(r"^\s*[a-z]\s*[.)\-:]\s*", "", line)
    line = re.sub(r"^\s*[a-z](?=[A-Z])", "", line)
    return line.strip(" ,.;:")


def _is_local_junk(line: str) -> bool:
    """首页标题前的 DOI、日期和版权信息，不属于论文题名。"""
    return bool(
        re.match(
            r"^(?:received\b|accepted\b|date of publication\b|date of current version\b|"
            r"digital object identifier\b|doi\s*[:.]?|copyright\b|issn\b|"
            r"published\b|available online\b|preprint\b|accepted manuscript\b|"
            r"author manuscript\b)",
            line,
            re.I,
        )
        or re.search(r"\bdoi\b|10\.\d{4,9}/", line, re.I)
    )


def _looks_like_local_author(line: str) -> bool:
    if (
        not line
        or LOCAL_STOP_RE.match(line)
        or _is_local_org(line)
        or _is_local_header(line)
        or _is_local_junk(line)
    ):
        return False
    if re.fullmatch(
        r"(?:ieee|member|fellow|student|senior|associate|graduate|"
        r"undergraduate|researcher)(?:\s+member)?",
        line,
        re.I,
    ):
        return False
    if re.search(
        r"^(?:via|viale|street|st\.?|road|rd\.?|avenue|ave\.?|"
        r"route|box|p\.?o\.?\s+box)\b|\b\d{4,6}\b",
        line,
        re.I,
    ):
        return False
    if re.search(r"\d", line) and not (
        LOCAL_ROLE_RE.search(line) or re.search(r"[*†‡△+]", line)
    ):
        return False
    if LOCAL_ROLE_RE.search(line):
        return True
    if re.search(r"\s+(?:and|&)\s+", line, re.I):
        parts = re.split(r"\s+(?:and|&)\s+", line, flags=re.I)
        if not len(parts) >= 2 or not all(2 <= len(part.strip()) <= 100 for part in parts):
            return False
        # 多行标题也会出现 “... and ...”；作者的每一段应更像姓名，
        # 而不是以小写介词开头或含有标题术语。
        for part in parts:
            words = re.findall(r"[A-Za-z][A-Za-z.'-]*|[\u4e00-\u9fff]+", part)
            if not words or words[0][:1].islower():
                return False
            if any(
                piece in AUTHOR_TITLE_WORDS
                for word in words
                for piece in re.findall(r"[a-z]+", word.lower())
            ):
                return False
        return True
    if "," in line and len(line) <= 220 and sum(ch.isalpha() for ch in line) >= 6:
        return True

    # 没有逗号的单作者行（例如 “Nicolaos G. Alexopoulos”）也很常见。
    # 用标题词排除 “A Neural Network ...” 这类多行标题，避免把标题当作者。
    words = re.findall(r"[A-Za-z][A-Za-z.'-]*|[\u4e00-\u9fff]+", line)
    if not 2 <= len(words) <= 5:
        return False
    if any(
        piece in AUTHOR_TITLE_WORDS
        for word in words
        for piece in re.findall(r"[a-z]+", word.lower())
    ):
        return False
    return all(
        word[:1].isupper() or (len(word) <= 3 and word.replace(".", "").isupper())
        for word in words
    )


def _split_local_authors(line: str) -> list[str]:
    cleaned = re.sub(r"\([^)]*(?:member|fellow|IEEE)[^)]*\)", " ", line, flags=re.I)
    cleaned = LOCAL_CREDENTIAL_RE.sub(" ", cleaned)
    cleaned = re.sub(r"^\s*[\d*†‡]+\s*(?:[,.;:)\-]\s*)?", "", cleaned)
    cleaned = re.sub(r"\s+", " ", cleaned)
    parts = re.split(r"\s*(?:;|,|\band\b|&)\s*", cleaned, flags=re.I)
    authors: list[str] = []
    for part in parts:
        name = part.strip(" .")
        name = re.sub(r"\s+[a-z*†‡]$", "", name).strip(" .")
        if not (2 <= len(name) <= 80):
            continue
        if _is_local_org(name) or re.search(
            r"\b(?:member|author|fellow|graduate|student|senior|associate)\b",
            name,
            re.I,
        ):
            continue
        words = re.findall(r"[A-Za-z][A-Za-z.'-]*|[\u4e00-\u9fff]+", name)
        if len(words) >= 2 or (len(words) == 1 and len(words[0]) >= 4):
            authors.append(name)
    return list(dict.fromkeys(authors))[:30]


def _local_title(lines: list[str]) -> tuple[str, int]:
    """找到首页标题及其结束位置，返回 (标题, 下一行索引)。"""
    author_index = _local_author_start(lines)
    if author_index is not None:
        # 标题位于首页最后一个页眉 / 页码之后、第一条作者行之前。
        start = 0
        for index, line in enumerate(lines[:author_index]):
            if _is_page_marker(line) or _is_local_header(line) or _is_local_junk(line):
                start = index + 1
        title_lines = [
            line for line in lines[start:author_index]
            if (
                len(line) >= 3
                and not _is_page_marker(line)
                and not _is_local_header(line)
                and not _is_local_junk(line)
            )
        ]
        title = _usable_title(" ".join(title_lines))
        if title:
            return title, author_index

    # 没有明确作者行时，保守地找一个不属于页眉、单位或正文分节的候选，
    # 同时吸收紧邻的续行，避免把多行标题截成半句。
    for index, line in enumerate(lines[:LOCAL_TEXT_MAX_LINES]):
        if (
            len(line) < 8
            or LOCAL_STOP_RE.match(line)
            or _is_page_marker(line)
            or _is_local_header(line)
            or _is_local_org(line)
            or _is_local_junk(line)
            or re.search(r"(?:https?://|www\.|\bdoi\b)", line, re.I)
        ):
            continue
        pieces = [line]
        next_index = index + 1
        while next_index < min(len(lines), index + 6):
            following = lines[next_index]
            if (
                LOCAL_STOP_RE.match(following)
                or _is_page_marker(following)
                or _is_local_header(following)
                or _is_local_org(following)
                or _looks_like_local_author(following)
                or _is_local_junk(following)
            ):
                break
            if len(following) < 3:
                break
            pieces.append(following)
            next_index += 1
        title = _usable_title(" ".join(pieces))
        if title:
            return title, next_index
    return "", 0


def _local_author_start(lines: list[str], limit: int = 24) -> int | None:
    for index, line in enumerate(lines[:limit]):
        if LOCAL_STOP_RE.match(line):
            break
        # 没有刊头时，首页第一行通常就是标题；不要把一个由首字母组成的
        # 标题误判成单作者名。真正的首作者行会出现在标题之后。
        if index == 0 and not LOCAL_ROLE_RE.search(line):
            continue
        if _looks_like_local_author(line):
            # 单独一行的姓名需要紧邻单位或署名角色；否则很可能是标题的
            # 一行续文（例如 “Fourier-Series-Based Continuous-Boundary”）。
            if (
                LOCAL_ROLE_RE.search(line)
                or re.search(r"\s+(?:and|&)\s+|,", line, re.I)
                or any(_is_local_org(next_line) for next_line in lines[index + 1 : index + 3])
                or any(
                    LOCAL_ROLE_RE.search(next_line)
                    for next_line in lines[index + 1 : index + 3]
                )
            ):
                return index
    return None


def _local_year(lines: list[str]) -> int | None:
    # 先取刊头日期，跳过 IEEE 页码（例如 “1914”）。
    for line in lines[:30]:
        if _is_page_marker(line) or _is_local_junk(line):
            continue
        if re.search(
            r"\b(?:january|february|march|april|may|june|july|august|"
            r"september|october|november|december)\b",
            line,
            re.I,
        ):
            match = YEAR_RE.search(line)
            if match:
                return _valid_year(match.group(1))
    for line in lines[:20]:
        if _is_page_marker(line) or _is_local_junk(line):
            continue
        match = YEAR_RE.search(line)
        if match:
            year = _valid_year(match.group(1))
            if year:
                return year
    return None


def _local_text_meta(text: str, filename: str = "", title_hint: str = "") -> dict:
    """从 PDF 文本层首页提取可直接使用的元数据，不访问网络。"""
    lines = _local_lines(text)
    if not lines:
        return {}

    title, title_end = _local_title(lines)
    author_start = _local_author_start(lines)
    if author_start is not None:
        title_end = author_start
    authors: list[str] = []
    author_scan_start = author_start if author_start is not None else title_end
    for line in lines[author_scan_start : min(len(lines), author_scan_start + 20)]:
        if LOCAL_STOP_RE.match(line) or LOCAL_META_STOP_RE.match(line):
            break
        if _is_local_org(line):
            continue
        if _looks_like_local_author(line):
            authors.extend(_split_local_authors(line))
        if authors and len(authors) >= 30:
            break

    orgs: list[str] = []
    if author_start is not None:
        org_start = author_start
        for line in lines[org_start : min(len(lines), org_start + 24)]:
            if LOCAL_STOP_RE.match(line) or LOCAL_META_STOP_RE.match(line):
                break
            for piece in re.split(r"\s*;\s*", line):
                name = _clean_local_org(piece)
                if _is_local_org(name):
                    if name and name.casefold() not in {org.casefold() for org in orgs}:
                        orgs.append(name)

    venue = ""
    for line in lines[: max(title_end, 12)]:
        if _is_local_header(line) and not _is_page_marker(line):
            candidate = _usable_venue(line)
            if candidate:
                venue = candidate
                break

    doi, arxiv_id = detect_identifiers(text)
    year = _local_year(lines)
    patent = detect_patent(text)

    meta = {
        "source": "PDF 文本层",
        "title": title,
        "authors": list(dict.fromkeys(authors))[:30],
        "orgs": orgs[:30],
        "year": year,
        "venue": venue,
        "doi": doi,
        "arxiv_id": arxiv_id,
        "url": "",
    }
    if patent:
        meta["patent"] = patent
    return {
        key: value
        for key, value in meta.items()
        if key == "source" or value not in (None, "", [])
    }
