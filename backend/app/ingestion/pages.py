"""Pictures of the student's own pages, for Watch mode: photos as they were uploaded, PDF pages drawn on request.
PowerPoint files can't be drawn without an office suite, so their pages have no picture."""

from pathlib import Path

import pymupdf as fitz

from ..models import Document
from .uploads import photo_dir

PAGE_WIDTH = 1280


def _part_for(document: Document, page: int) -> dict | None:
    return next((p for p in document.parts or [] if p["pageStart"] <= page <= p["pageEnd"]), None)


def has_picture(document: Document, page: int) -> bool:
    part = _part_for(document, page)
    if part is None:
        return False
    if part["kind"] == "photo":
        return (photo_dir(document.id) / f"{page:04d}.jpg").is_file()
    return bool(part.get("stored")) and (photo_dir(document.id) / part["stored"]).is_file()


def pages_with_pictures(document: Document, first: int, last: int) -> list[int]:
    return [p for p in range(max(1, first), min(document.page_count, last) + 1) if has_picture(document, p)]


def page_picture(document: Document, page: int) -> Path | None:
    """A JPEG of the page, or None if there isn't one. PDF pages are drawn once and kept."""
    part = _part_for(document, page)
    if part is None:
        return None
    folder = photo_dir(document.id)
    if part["kind"] == "photo":
        path = folder / f"{page:04d}.jpg"
        return path if path.is_file() else None
    if not part.get("stored") or not (folder / part["stored"]).is_file():
        return None
    cached = folder / "pages" / f"{page:04d}.jpg"
    if not cached.is_file():
        with fitz.open(folder / part["stored"]) as pdf:
            pdf_page = pdf[page - part["pageStart"]]
            zoom = PAGE_WIDTH / max(pdf_page.rect.width, 1)
            pixmap = pdf_page.get_pixmap(matrix=fitz.Matrix(zoom, zoom), alpha=False)
            cached.parent.mkdir(parents=True, exist_ok=True)
            cached.write_bytes(pixmap.tobytes("jpeg", jpg_quality=82))
    return cached
