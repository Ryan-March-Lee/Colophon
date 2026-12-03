"""PDF 读取：内嵌信息、文本层、摘要提取与首页渲染。"""

from __future__ import annotations

import io
import re
from pathlib import Path

from .meta_common import (
    ABSTRACT_END_RE,
    ABSTRACT_HEADING_RE,
    MAX_ABSTRACT_CHARS,
    MAX_IMAGE_WIDTH,
    VISION_DPI,
    _clean,
    _usable_authors,
    _usable_title,
    _usable_venue,
    _valid_year,
)

# ---------------------------------------------------------------- PDF

def _open_pymupdf(path: Path | bytes):
    try:
        import pymupdf
    except ImportError:
        return None
    try:
        if isinstance(path, bytes):
            return pymupdf.open(stream=path, filetype="pdf")
        return pymupdf.open(str(path))
    except Exception:
        return None


def read_pdf_info(path: Path | bytes | None) -> dict:
    """读 PDF 内嵌的 DocInfo 字段，键统一成小写。

    论文和专利的 PDF 往往自带标题、期刊、DOI、专利号；先读这里比先跑模型便宜得多。
    """
    if path is None or (isinstance(path, Path) and not path.exists()):
        return {}

    info: dict[str, str] = {}
    try:
        from pypdf import PdfReader
        source = io.BytesIO(path) if isinstance(path, bytes) else str(path)
        for key, value in (PdfReader(source).metadata or {}).items():
            text = _clean(str(value or ""))
            if text:
                info[str(key).lstrip("/").lower()] = text
    except Exception:
        pass

    doc = _open_pymupdf(path)
    if doc is not None:
        try:
            for key, value in (doc.metadata or {}).items():
                text = _clean(str(value or ""))
                if text:
                    info[str(key).lower()] = text
        finally:
            doc.close()
    return info


def pdf_text(path: Path | bytes, max_pages: int = 2) -> str:
    """抽前几页文本。优先 PyMuPDF（双栏排版更准），退回 pypdf。"""
    doc = _open_pymupdf(path)
    if doc is not None:
        try:
            chunks = []
            for page in doc[:max_pages]:
                chunks.append(page.get_text() or "")
            text = "\n".join(chunks)
            if text.strip():
                return text
        except Exception:
            pass
        finally:
            doc.close()

    try:
        from pypdf import PdfReader
    except ImportError:
        return ""
    try:
        reader = PdfReader(io.BytesIO(path) if isinstance(path, bytes) else str(path))
        return "\n".join((page.extract_text() or "") for page in reader.pages[:max_pages])
    except Exception:
        return ""


def extract_abstract(text: str) -> str:
    """提取文本层中明确标记的摘要，避免包含关键词或正文。"""
    text = text.replace("\r\n", "\n").replace("\r", "\n")
    for heading in ABSTRACT_HEADING_RE.finditer(text):
        start = heading.end()
        boundary = ABSTRACT_END_RE.search(text, start)
        if boundary:
            body = text[start : boundary.start()]
        else:
            # 没有后续标题时只接受第一个完整段落。
            body = re.split(r"\n[ \t]*\n", text[start:].lstrip(), maxsplit=1)[0]
        # PDF 的文本层有时把不可见软连字符留在换行处。
        body = re.sub(r"\u00ad[ \t]*\n[ \t]*", "", body).replace("\u00ad", "")
        abstract = _clean(body)
        if len(abstract) > MAX_ABSTRACT_CHARS or sum(ch.isalpha() for ch in abstract) < 12:
            continue
        if boundary or abstract.endswith((".", "!", "?", "。", "！", "？")):
            return abstract
    return ""


def render_page(path: Path, page_index: int = 0, dpi: int = VISION_DPI) -> bytes:
    """把某一页渲染成 PNG，给识图模型用。没有 PyMuPDF 就返回空。"""
    try:
        import pymupdf
    except ImportError:
        return b""
    doc = _open_pymupdf(path)
    if doc is None:
        return b""
    try:
        if page_index < 0 or page_index >= doc.page_count:
            return b""
        page = doc[page_index]
        width = page.rect.width or 595.0
        zoom = min(dpi / 72.0, MAX_IMAGE_WIDTH / width)
        pix = page.get_pixmap(matrix=pymupdf.Matrix(zoom, zoom), alpha=False)
        return pix.tobytes("png")
    except Exception:
        return b""
    finally:
        doc.close()

def _hints_from_info(info: dict, filename: str) -> dict:
    hints: dict = {"authors": [], "orgs": []}
    title = _usable_title(info.get("title") or "")
    if title:
        hints["title"] = title

    subject = info.get("subject") or ""
    for piece in (_clean(p) for p in re.split(r"[;；]", subject)):
        if not piece:
            continue
        if not hints.get("year"):
            year = _valid_year(piece) if re.fullmatch(r"\d{4}", piece) else None
            if year:
                hints["year"] = year
        if not hints.get("venue"):
            venue = _usable_venue(piece)
            if venue:
                hints["venue"] = venue

    authors = _usable_authors(info.get("author") or "")
    if authors:
        hints["authors"] = authors
    return hints
