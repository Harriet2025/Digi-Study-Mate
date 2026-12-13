"""Photos of slides or notes: straighten, shrink, then read the text with the vision model."""

import io
from PIL import Image, ImageOps, UnidentifiedImageError

from ..ai.groq import groq_read_image
from ..errors import AppError

IMAGE_EXTENSIONS = ("jpg", "jpeg", "png", "webp")
MAX_IMAGE_BYTES = 15 * 1024 * 1024
#: Slide text stays sharp at 1280px, and the vision model uses about a third fewer tokens than at 1600px.
LONGEST_SIDE = 1280

READ_PROMPT = (
    "This is a photo of a university lecture slide, handout or notes page. Transcribe all the readable text "
    "exactly, in reading order, keeping headings, bullet points and numbering on separate lines. "
    "If there is a diagram, chart or table, add one line starting with 'Diagram:' that describes what it shows. "
    "Do not add commentary. If nothing is readable, reply with the single word EMPTY."
)


def is_image_name(filename: str | None) -> bool:
    return bool(filename) and filename.rsplit(".", 1)[-1].lower() in IMAGE_EXTENSIONS


def prepare_image(data: bytes) -> bytes:
    """A right-way-up JPEG no larger than LONGEST_SIDE pixels (phone photos are often sideways and huge)."""
    if len(data) > MAX_IMAGE_BYTES:
        raise AppError("FILE_TOO_LARGE", 413, "A photo is larger than 15 MB.")
    try:
        with Image.open(io.BytesIO(data)) as img:
            img = ImageOps.exif_transpose(img).convert("RGB")
            img.thumbnail((LONGEST_SIDE, LONGEST_SIDE))
            out = io.BytesIO()
            img.save(out, "JPEG", quality=85)
            return out.getvalue()
    except (UnidentifiedImageError, OSError) as err:
        raise AppError("UNSUPPORTED_FILE_TYPE", 415, "One of the files isn't a photo we can read (use JPG, PNG or WebP).") from err


def clean_reading(text: str) -> str:
    return "" if text.strip().upper() == "EMPTY" else text


def read_image(data: bytes) -> str:
    """Text of one photo (used for presentation resources)."""
    return clean_reading(groq_read_image(prepare_image(data), READ_PROMPT))
