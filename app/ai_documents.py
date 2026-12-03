from __future__ import annotations

import base64
import re
import sqlite3
from collections import defaultdict
from dataclasses import dataclass, replace
from pathlib import Path
from typing import Iterable, Iterator

import pymupdf

from .repo import get_item_file


@dataclass(frozen=True)
class Paper:
    id: str
    title: str
    year: int | None
    abstract: str
    path: Path | None


@dataclass(frozen=True)
class Block:
    paper: Paper
    page: int = 0
    text: str = ""
    end: int = 0
    total_pages: int = 0
    pdf_bytes: int = 0
    number: int = 0

    @property
    def is_pdf(self) -> bool:
        return self.end > 0

    def heading(self) -> str:
        year = f"（{self.paper.year}）" if self.paper.year else ""
        title = f"{self.paper.title}{year}"
        where = f"第 {self.page} 页" if self.page else "摘要"
        if self.is_pdf and self.end > self.page:
            last = self.number + self.end - self.page
            where = (f"原文第 {self.page}–{self.end} 页；附件每页依次对应引用编号 "
                     f"[{self.number}] 至 [{last}]，一页一个编号")
        return f"[{self.number}] {title} · {where}"

    def file_part(self) -> dict:
        path = self.paper.path
        if self.page == 1 and self.end == self.total_pages:
            data = path.read_bytes()
        else:
            with pymupdf.open(path) as original, pymupdf.open() as part:
                part.insert_pdf(original, from_page=self.page - 1, to_page=self.end - 1)
                data = part.tobytes(garbage=3, deflate=True)
        encoded = base64.b64encode(data).decode("ascii")
        return {"type": "file", "file": {"filename": f"paper-{self.number}.pdf",
                                        "file_data": "data:application/pdf;base64," + encoded}}


def scoped_papers(conn: sqlite3.Connection, ids: list[str]) -> list[Paper]:
    papers = []
    for item_id in ids:
        row = conn.execute(
            "SELECT title, year, abstract FROM item WHERE id = ? AND deleted_at IS NULL", (item_id,),
        ).fetchone()
        if row is None:
            continue
        file = get_item_file(conn, item_id)
        papers.append(Paper(item_id, row["title"], row["year"], (row["abstract"] or "").strip(),
                            file["path"] if file else None))
    return papers


def read_blocks(paper: Paper, *, native: bool) -> list[Block]:
    blocks = []
    if paper.path:
        try:
            with pymupdf.open(paper.path) as doc:
                count = doc.page_count
                if doc.is_pdf and count and not doc.needs_pass:
                    if native:
                        return [Block(paper, page=1, end=count, total_pages=count,
                                      pdf_bytes=paper.path.stat().st_size)]
                    for index in range(count):
                        try:
                            text = doc[index].get_text(sort=True).strip()
                        except (RuntimeError, ValueError):
                            continue
                        if text:
                            blocks.append(Block(paper, page=index + 1, text=text, total_pages=count))
        except (OSError, RuntimeError, ValueError):
            pass
    if not blocks and paper.abstract:
        blocks.append(Block(paper, text=paper.abstract))
    return blocks


def text_tokens(text: str) -> int:
    # Local estimate. The model endpoint can still impose a smaller limit.
    ascii_count = sum(char.isascii() for char in text)
    return (ascii_count + 2) // 3 + 2 * (len(text) - ascii_count)


def block_tokens(block: Block, pdf_page_tokens: int) -> int:
    pages = block.end - block.page + 1 if block.is_pdf else 0
    return text_tokens(block.heading()) + text_tokens(block.text) + pages * pdf_page_tokens + 16


def number_blocks(blocks: Iterable[Block]) -> list[Block]:
    numbered = []
    number = 1
    for block in blocks:
        numbered.append(replace(block, number=number))
        number += block.end - block.page + 1 if block.is_pdf else 1
    return numbered


def bisect_block(block: Block) -> tuple[Block, Block] | None:
    if block.is_pdf:
        if block.page == block.end:
            return None
        mid = (block.page + block.end) // 2
        left_pages = mid - block.page + 1
        pages = block.end - block.page + 1
        left_bytes = block.pdf_bytes * left_pages // pages
        return (replace(block, end=mid, pdf_bytes=left_bytes),
                replace(block, page=mid + 1, pdf_bytes=block.pdf_bytes - left_bytes,
                        number=block.number + left_pages))
    if len(block.text) < 2:
        return None
    mid = len(block.text) // 2
    boundary = block.text.rfind("\n", mid // 2, mid + 1)
    split = boundary + 1 if boundary >= 0 else mid
    return replace(block, text=block.text[:split]), replace(block, text=block.text[split:])


def fit_block(block: Block, budget: int, pdf_page_tokens: int, pdf_limit: int) -> Iterator[Block]:
    if (block_tokens(block, pdf_page_tokens) <= budget and block.pdf_bytes <= pdf_limit
            and (not block.is_pdf or block.end - block.page < 1000)):
        yield block
        return
    halves = bisect_block(block)
    if halves is None:
        yield block  # Let the endpoint decide whether this indivisible input fits.
    else:
        for half in halves:
            yield from fit_block(half, budget, pdf_page_tokens, pdf_limit)


def batches(blocks: Iterable[Block], budget: int, pdf_page_tokens: int, pdf_limit: int) -> Iterator[list[Block]]:
    batch = []
    tokens = size = pages = 0
    for block in blocks:
        cost = block_tokens(block, pdf_page_tokens)
        pdf_pages = block.end - block.page + 1 if block.is_pdf else 0
        if batch and (tokens + cost > budget or size + block.pdf_bytes > pdf_limit or pages + pdf_pages > 1000):
            yield batch
            batch, tokens, size, pages = [], 0, 0, 0
        batch.append(block)
        tokens += cost
        size += block.pdf_bytes
        pages += pdf_pages
    if batch:
        yield batch


LOOKUP = re.compile(r"^(?:请(?:问|帮我)?\s*)?(?:哪(?:篇|一篇|一页|页|一节|一段)|在哪里|"
                    r"(?:find|locate)\b|which (?:paper|page|section)\b|where (?:is|was|does|did)\b)", re.I)
SURVEY = re.compile(r"总结|综述|对比|比较|共同|差异|所有|各篇|\b(?:compare|summari[sz]e|all|every)\b", re.I)
WORDS = re.compile(r"[a-z0-9]+(?:[-'][a-z0-9]+)*|[\u3400-\u9fff]+", re.I)
STOP_WORDS = set("a an and are did does for has in is of on or paper page reported reports section the this to was were what which where with".split())


def lookup_terms(question: str) -> set[str]:
    match = LOOKUP.match(question)
    if not match or SURVEY.search(question):
        return set()
    terms = set()
    for word in WORDS.findall(question[match.end():].lower()):
        if word[0].isascii():
            if word not in STOP_WORDS:
                terms.add(word)
        else:
            terms.update(word[index:index + 2] for index in range(len(word) - 1))
    return terms


def relevant_blocks(blocks: list[Block], terms: set[str], budget: int) -> list[Block]:
    scored = []
    for block in blocks:
        content = block.text.lower()
        hits = sum(term in content for term in terms)
        if hits:
            scored.append((hits, block))
    scored.sort(key=lambda entry: (-entry[0], entry[1].number))
    selected = []
    for _, block in scored:
        cost = block_tokens(block, 0)
        if cost <= budget:
            selected.append(block)
            budget -= cost
    return selected


def citations_for(blocks: list[Block]) -> dict[int, dict]:
    sources = {}
    for block in blocks:
        for page in range(block.page, (block.end or block.page) + 1):
            sources[block.number + page - block.page] = {
                "itemId": block.paper.id, "title": block.paper.title, "page": page,
                "kind": "page" if page else "abstract",
            }
    return sources


def coverage_for(papers: list[Paper], blocks: list[Block], *, mode: str) -> dict:
    by_paper = defaultdict(list)
    for block in blocks:
        by_paper[block.paper.id].append(block)
    counts = dict.fromkeys(("pdf", "text", "partial", "abstract", "unavailable"), 0)
    for paper in papers:
        used = by_paper.get(paper.id)
        if not used:
            counts["unavailable"] += 1
        elif used[0].page == 0:
            counts["abstract"] += 1
        else:
            pages = {page for block in used for page in range(block.page, (block.end or block.page) + 1)}
            if mode == "retrieved" or len(pages) < used[0].total_pages:
                counts["partial"] += 1
            else:
                counts["pdf" if used[0].is_pdf else "text"] += 1
    return {"mode": mode, "readCount": len(by_paper), **counts}
