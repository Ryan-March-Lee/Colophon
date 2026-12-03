"""元数据补全编排：合并本地、在线与模型结果，并判定补全状态。

底层能力按层次拆到 meta_common / meta_pdf / meta_local / meta_sources；
这里保留 resolve、字段合并与回源核对。
"""

from __future__ import annotations

import re
from pathlib import Path

from .meta_common import (
    FIELD_LABELS,
    MAX_ABSTRACT_CHARS,
    MIN_TEXT_CHARS,
    MAX_PROMPT_CHARS,
    YEAR_RE,
    _clean,
    _filename_title,
    _patent_meta,
    _usable_title,
    _usable_venue,
    detect_identifiers,
    detect_patent,
    is_placeholder_title,
    missing_fields,
)
from .meta_local import _local_text_meta
from .meta_pdf import (
    _hints_from_info,
    extract_abstract,
    pdf_text,
    read_pdf_info,
    render_page,
)
from .meta_sources import (
    _crossref_meta,
    fetch_arxiv,
    fetch_crossref,
    fetch_openalex,
    search_crossref,
)

def _lookup_online(
    doi: str, arxiv: str, patent: str, queried: set[tuple[str, str]]
) -> tuple[dict | None, list[str]]:
    meta = None
    errors: list[str] = []
    if arxiv:
        try:
            meta = fetch_arxiv(arxiv)
        except Exception as exc:
            errors.append(f"arXiv: {exc}")
    if meta is None and doi:
        queried.add(("Crossref", doi.casefold()))
        try:
            meta = fetch_crossref(doi)
        except Exception as exc:
            errors.append(f"Crossref: {exc}")
    if meta is None and doi:
        queried.add(("OpenAlex", doi.casefold()))
        try:
            meta = fetch_openalex(doi)
        except Exception as exc:
            errors.append(f"OpenAlex: {exc}")
    if meta is None and patent:
        meta = _patent_meta(patent)
    return meta, errors

# ---------------------------------------------------------------- 汇总

def _protected(current: dict, filename: str) -> dict:
    """AI 不许覆盖用户已经确认过的字段；标题是文件名占位值时除外。"""
    current = current or {}
    title = current.get("title") or ""
    return {
        "title": bool(_clean(title)) and not is_placeholder_title(title, filename),
        "year": bool(current.get("year")),
        "venue": bool(_clean(current.get("venue") or "")),
        "doi": bool(_clean(current.get("doi") or "")),
        "arxiv_id": bool(_clean(current.get("arxiv_id") or "")),
        "authors": bool(current.get("authors")),
        "orgs": bool(current.get("orgs")),
    }


def _merge_meta(base: dict, extra: dict, protected: dict) -> list[str]:
    """只补空字段，返回补进来的字段名。"""
    added: list[str] = []
    for key in ("title", "year", "venue", "url"):
        if base.get(key) in (None, ""):
            value = extra.get(key)
            if value not in (None, "") and not protected.get(key):
                base[key] = value
                added.append(key)
    for key in ("doi", "arxiv_id"):
        if not base.get(key) and not protected.get(key):
            value = _clean(extra.get(key) or "")
            if value:
                base[key] = value
                added.append(key)
    if not base.get("authors") and not protected.get("authors"):
        authors = [a for a in (extra.get("authors") or []) if _clean(a)]
        if authors:
            base["authors"] = authors
            added.append("authors")
    if not base.get("orgs") and not protected.get("orgs"):
        orgs = [o for o in (extra.get("orgs") or []) if _clean(o)]
        if orgs:
            base["orgs"] = orgs
            added.append("orgs")
    if not _clean(base.get("abstract") or ""):
        abstract = _clean(extra.get("abstract") or "")
        if abstract:
            base["abstract"] = abstract[:MAX_ABSTRACT_CHARS]
            added.append("abstract")
    return added


def _has_source(meta: dict, source: str) -> bool:
    return source in {
        part.strip() for part in (meta.get("source") or "").split("+") if part.strip()
    }


def _enrich_online(
    meta: dict,
    current: dict,
    filename: str,
    errors: list[str],
    queried: set[tuple[str, str]],
) -> None:
    """用其他 DOI 数据源补第一来源没有提供的摘要或作者单位。"""
    doi = _clean(meta.get("doi") or "")
    if not doi:
        return

    protected = _protected(current, filename)
    for source, fetch in (("OpenAlex", fetch_openalex), ("Crossref", fetch_crossref)):
        if meta.get("orgs") and _clean(meta.get("abstract") or ""):
            break
        key = (source, doi.casefold())
        if key in queried or _has_source(meta, source):
            continue
        queried.add(key)
        try:
            extra = fetch(doi)
        except Exception as exc:
            errors.append(f"{source} 补摘要或单位: {exc}")
            continue
        if extra and _merge_meta(meta, extra, protected):
            meta["source"] = _join_source(meta.get("source", ""), source)


def _join_source(current: str, extra: str) -> str:
    parts = [p.strip() for p in (current or "").split("+") if p.strip()]
    if extra and extra not in parts:
        parts.append(extra)
    return " + ".join(parts)


def _needs_ai(
    meta: dict,
    current: dict,
    filename: str,
    path: Path | None = None,
) -> bool:
    if not meta:
        return True
    if not meta.get("year"):
        return True
    if not meta.get("authors") and not (current or {}).get("authors"):
        return True
    if not _clean(meta.get("abstract") or "") and path is not None and path.exists():
        return True
    if not meta.get("venue") and not (meta.get("doi") or meta.get("arxiv_id")):
        return True
    title = (current or {}).get("title") or ""
    if is_placeholder_title(title, filename) and not meta.get("title"):
        return True
    # 单篇抓取时，可让模型读取本地和在线源都没有提供的单位。
    if not meta.get("orgs") and path is not None and path.exists():
        return True
    return False


def _ai_extract(
    conn,
    path: Path | None,
    text: str,
    filename: str,
    title_hint: str,
    hints: dict,
    known: dict,
) -> tuple[dict, str, str]:
    """让已配置的模型读首页。有文本层给文本，扫描件才渲染图片。"""
    if path is None:
        raise RuntimeError("没有可读的 PDF 文件")
    from . import ai as ai_src

    if len(text) >= MIN_TEXT_CHARS:
        meta, model = ai_src.extract_metadata(
            conn,
            text=text[:MAX_PROMPT_CHARS],
            filename=filename,
            title_hint=title_hint,
            hints={**hints, **known},
        )
        return meta, model, "text"

    image = render_page(path)
    if not image:
        raise ai_src.NoContent("这个 PDF 抽不出文字，也渲染不了首页")
    meta, model = ai_src.extract_metadata(
        conn,
        image_png=image,
        filename=filename,
        title_hint=title_hint,
        hints={**hints, **known},
    )
    return meta, model, "image"


def resolve(
    filename: str,
    path: Path | None,
    title_hint: str = "",
    known_doi: str = "",
    known_arxiv: str = "",
    current: dict | None = None,
    conn=None,
    use_ai: bool = True,
    *,
    refresh: bool = False,
) -> dict:
    """常规补全优先读 PDF；重抓时始终查在线源并生成新的候选值。"""
    current = {} if refresh else (current or {})
    info = read_pdf_info(path)
    hints = _hints_from_info(info, filename)
    text = pdf_text(path) if path is not None and path.exists() else ""

    # 论文首页通常直接包含标题、作者和单位。
    meta: dict = {"source": ""}
    local_meta = _local_text_meta(text, filename, title_hint) if text else {}
    if local_meta:
        meta.update(local_meta)
        meta["source"] = local_meta.get("source") or "PDF 文本层"
    if _clean(current.get("abstract") or ""):
        meta["abstract"] = current["abstract"]
    else:
        abstract = extract_abstract(text)
        if abstract:
            meta["abstract"] = abstract
            meta["source"] = _join_source(meta["source"], "PDF 文本层")

    # 已确认的数据库字段优先于本次自动识别；导入时的文件名占位标题不
    # 在 _protected 中，因此仍允许本地文本或在线源替换它。
    protected = _protected(current, filename)
    for key in ("title", "year", "venue", "doi", "arxiv_id", "authors", "orgs"):
        if protected.get(key) and current.get(key) not in (None, "", []):
            value = current[key]
            meta[key] = list(value) if key in ("authors", "orgs") else value

    hay = "\n".join(
        [filename or "", title_hint or "", " ".join(info.values()), text]
    )
    doi, arxiv = detect_identifiers(hay)
    stored_doi = _clean(current.get("doi") or known_doi)
    stored_arxiv = _clean(current.get("arxiv_id") or known_arxiv)
    if refresh:
        # 重抓允许修正旧编号，但不能把正文或参考文献里的编号当成本文编号。
        head = re.split(r"(?im)^\s*(?:abstract\b|摘\s*要|references\b)", text, maxsplit=1)[0]
        header = "\n".join(head.splitlines()[:30])
        doi, arxiv = detect_identifiers("\n".join([" ".join(info.values()), header, filename]))
        if not (doi or arxiv):
            doi, arxiv = stored_doi, stored_arxiv
    elif stored_doi or stored_arxiv:
        # 已知编号优先，避免把首页中引用的其他论文当成摘要来源。
        doi, arxiv = stored_doi, stored_arxiv
    if not doi and arxiv:
        doi = f"10.48550/arXiv.{arxiv}"
    patent = detect_patent(hay)

    errors: list[str] = []
    queried: set[tuple[str, str]] = set()

    # 让后续的合并与补源逻辑可以安全地处理所有返回路径（包括没有命中
    # 在线记录、但后来由模型读出 DOI 的路径）。
    meta["doi"] = doi
    meta["arxiv_id"] = arxiv
    meta.setdefault("authors", [])
    meta.setdefault("orgs", [])

    # DocInfo 是本地文件的第二种来源，同样只补文本层没有读到的字段。
    added = _merge_meta(meta, hints, protected)
    if added:
        meta["source"] = _join_source(meta.get("source", ""), "PDF 信息")

    # 常规补全仅在缺字段时回源；重抓始终回源，并用同一套查询判断是否命中。
    needs_online = refresh or bool(missing_fields(meta))
    if needs_online:
        online_meta: dict | None = None
        if doi or arxiv or patent:
            online_meta, lookup_errors = _lookup_online(doi, arxiv, patent, queried)
            errors.extend(lookup_errors)
        if not (doi or arxiv or patent) or (refresh and online_meta is None):
            saved_title = title_hint if not is_placeholder_title(title_hint, filename) else ""
            local_title = _clean(meta.get("title") or "")
            search_title = (local_title or _clean(saved_title)) if refresh else (_clean(saved_title) or local_title)
            search_title = search_title or _filename_title(filename)
            if search_title:
                try:
                    online_meta = search_crossref(search_title)
                except Exception as exc:
                    errors.append(f"Crossref 标题: {exc}")

        if online_meta and refresh:
            # 回源结果优先，在线源缺少的字段仍可从 PDF 或后续数据源补齐。
            candidate = {"source": online_meta.get("source", "")}
            _merge_meta(candidate, online_meta, {})
            if _merge_meta(candidate, meta, {}):
                candidate["source"] = _join_source(candidate["source"], meta.get("source", ""))
            meta = candidate
        elif online_meta:
            # ``meta`` 里只有本地已读到的值；空位应允许在线结果填入。
            # current 只代表数据库旧值，不能阻止本次对空位的补全。
            added = _merge_meta(meta, online_meta, {})
            meta["source"] = _join_source(
                meta.get("source", ""), online_meta.get("source", "")
            )
            if added:
                meta["source"] = _join_source(meta.get("source", ""), "在线补全")

        _enrich_online(meta, current, filename, errors, queried)

    ai_used = False
    ai_mode = ""
    ai_model = ""
    ai_error = ""
    verified = False
    if use_ai and conn is not None and _needs_ai(meta, current, filename, path):
        ai_meta: dict = {}
        try:
            ai_meta, ai_model, ai_mode = _ai_extract(
                conn,
                path,
                text,
                filename,
                title_hint,
                hints,
                {"doi": doi, "arxiv_id": arxiv, "patent": patent},
            )
            ai_used = True
        except Exception as exc:
            ai_error = str(exc)

        if ai_meta:
            # 模型给的空话和垃圾字段先清掉，再谈合并
            ai_meta["title"] = _usable_title(ai_meta.get("title") or "")
            ai_meta["venue"] = _usable_venue(ai_meta.get("venue") or "")

            # 只认规则校验后仍然可信的编号；模型读错一位 DOI 比留空更糟
            model_doi, model_arxiv = detect_identifiers(
                " ".join(
                    [ai_meta.get("doi") or "", ai_meta.get("arxiv_id") or ""]
                )
            )
            model_patent = detect_patent(ai_meta.get("patent") or "")
            authoritative = None
            if model_arxiv and not arxiv:
                try:
                    authoritative = fetch_arxiv(model_arxiv)
                except Exception:
                    authoritative = None
            if authoritative is None and model_doi and not doi and not _protected(current, filename)["doi"]:
                queried.add(("Crossref", model_doi.casefold()))
                try:
                    authoritative = fetch_crossref(model_doi)
                except Exception:
                    authoritative = None
            if authoritative is None and model_patent and not patent:
                authoritative = _patent_meta(model_patent)

            if authoritative:
                verified = True
                _merge_meta(meta, authoritative, _protected(current, filename))
                meta["source"] = _join_source(
                    meta.get("source", ""), authoritative.get("source", "")
                )
                meta["source"] = _join_source(meta["source"], "回源核对")
            else:
                ai_meta.pop("doi", None)
                ai_meta.pop("arxiv_id", None)
                ai_meta.pop("patent", None)

            # 文本阶段才校验年份有没有在首页文本里出现过，识图阶段只能信模型 + 范围检查
            if ai_mode == "text" and ai_meta.get("year"):
                years = {int(y) for y in YEAR_RE.findall(text)}
                if years and ai_meta["year"] not in years:
                    ai_meta["year"] = None

            added = _merge_meta(meta, ai_meta, _protected(current, filename))
            if added:
                meta["source"] = _join_source(
                    meta.get("source", ""),
                    "模型读首页",
                )

            # 模型新识别出的 DOI 也要走同一条单位补全链路；否则这类文献
            # 只会得到标题 / 作者 / 年份，单位仍然是空的。
            _enrich_online(meta, current, filename, errors, queried)

    missing = missing_fields(meta)
    missing_labels = "、".join(FIELD_LABELS[field] for field in missing)
    needs_check = ai_used and bool(
        meta.get("source") and "模型读首页" in meta.get("source", "")
    )

    if not any(meta.get(key) for key in ("title", "authors", "year", "abstract")):
        status = "no-id"
        if not (doi or arxiv or patent):
            if path is None or not path.exists():
                message = "这条还没有 PDF，只能手动补"
            elif len(text) < MIN_TEXT_CHARS:
                message = "首页是扫描图，没能识别出编号"
                if ai_error:
                    message += "；模型也没读成功：" + ai_error
                elif not ai_used:
                    message += "；配置模型后可让它读首页"
            else:
                message = "文件里没找到 DOI / arXiv / 专利号"
                if ai_error:
                    message += "；模型也没读成功：" + ai_error
            return {
                "status": status,
                "doi": doi,
                "arxiv_id": arxiv,
                "patent": patent,
                "message": message,
                "missing": missing,
                "ai": {"used": ai_used, "error": ai_error},
            }
        status = "not-found"
        message = "在线源里没有这条记录" + ("（" + errors[-1] + "）" if errors else "")
    else:
        status = "ok"
        label = "模型读了首页图片" if ai_mode == "image" else "模型读了首页文本"
        if ai_used:
            if missing:
                message = f"{label}，仍缺：{missing_labels}"
            else:
                message = f"{label}，已补全，请核对"
            if verified:
                message = message.replace("，请核对", "，编号已回源核对，请核对其余字段")
        elif missing:
            message = f"抓到部分字段，仍缺：{missing_labels}"
        else:
            message = "已补全"
        if ai_error and not ai_used:
            message += "；模型没读成功：" + ai_error

    return {
        "status": status,
        "source": meta.get("source", ""),
        "meta": meta,
        "missing": missing,
        "patent": patent,
        "message": message,
        "needsCheck": needs_check,
        "ai": {"used": ai_used, "mode": ai_mode, "model": ai_model, "error": ai_error},
    }
