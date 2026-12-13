"""Groq client (OpenAI-compatible REST API) used by every AI feature. Docs: https://console.groq.com/docs"""

import json
import logging
import re
from typing import Any, Literal, TypeVar

import httpx
from pydantic import BaseModel, ValidationError

from ..config import get_settings
from ..errors import AppError
from ..retry import with_retry

BASE_URL = "https://api.groq.com/openai/v1"
TIMEOUT = httpx.Timeout(120.0, connect=10.0)

#: gpt-oss-120b has a 131k-token context window; leave room for the response.
MAX_INPUT_CHARS = 320_000

M = TypeVar("M", bound=BaseModel)

logger = logging.getLogger("study_mate.groq")


def _api_key() -> str:
    key = get_settings().groq_api_key
    if not key:
        raise AppError("CONFIGURATION_ERROR", 500, "AI features aren't set up on this server yet.", detail="GROQ_API_KEY is not set")
    return key


def _post(path: str, **kwargs: Any) -> httpx.Response:
    try:
        response = httpx.post(f"{BASE_URL}{path}", headers={"Authorization": f"Bearer {_api_key()}"}, timeout=TIMEOUT, **kwargs)
    except httpx.HTTPError as err:
        raise AppError("AI_FAILED", 502, "Couldn't reach the AI service.", retryable=True, detail=repr(err)) from err

    if response.is_success:
        return response

    status = response.status_code
    detail = f"Groq {status}: {response.text[:500]}"
    logger.warning("%s", detail)
    retry_after = _float(response.headers.get("retry-after"))
    if status == 413:
        # Over the plan's tokens-per-minute budget (free tier: 8,000). Usually the budget was used up by a
        # previous request in the last minute, so wait and retry; _chat then tries a smaller allowance.
        raise AppError(
            "INPUT_TOO_LARGE",
            429,
            "The AI's free-tier limit was reached. Wait a minute and try again, or choose fewer pages.",
            retryable=True,
            retry_after=retry_after or 30.0,
            detail=detail,
        )
    if status == 400 and "json_validate_failed" in response.text:
        # The model occasionally fails to produce schema-valid JSON; a fresh attempt usually succeeds.
        raise AppError("INVALID_OUTPUT", 502, "The AI's response was incomplete. Please try again.", retryable=True, detail=detail)
    if status == 429:
        raise AppError("BUSY", 429, "The AI is busy right now. Try again in a moment.", retryable=True, retry_after=retry_after, detail=detail)
    raise AppError("AI_FAILED", 502, "The AI service couldn't respond. Please try again.", retryable=status >= 500, detail=detail)


def _float(value: str | None) -> float | None:
    try:
        return float(value) if value else None
    except ValueError:
        return None


def _strict_schema(model: type[BaseModel]) -> dict[str, Any]:
    """Pydantic JSON schema adapted for Groq strict mode (all fields required, no extra keys, no titles)."""

    def clean(node: Any) -> Any:
        if isinstance(node, dict):
            # Drop pydantic's "title"/"default" annotations, but keep fields that happen to be named "title".
            out = {}
            for key, value in node.items():
                if key in ("title", "default"):
                    continue
                if key in ("properties", "$defs") and isinstance(value, dict):
                    out[key] = {name: clean(schema) for name, schema in value.items()}
                else:
                    out[key] = clean(value)
            if out.get("type") == "object":
                out["additionalProperties"] = False
                out["required"] = list(out.get("properties", {}).keys())
            return out
        if isinstance(node, list):
            return [clean(v) for v in node]
        return node

    return clean(model.model_json_schema())


#: Smallest response allowance worth sending; below this the answer would be cut off anyway.
MIN_COMPLETION_TOKENS = 1_500


def _fitted_budget(input_chars: int, wanted: int) -> int | None:
    """An output allowance that fits the plan's tokens-per-minute limit (GROQ_TPM_LIMIT; free tier 8,000),
    or None if there's no limit or no room. Measured: ~4.9 characters per token for these prompts."""
    limit = get_settings().groq_tpm_limit
    if not limit:
        return None
    available = int(limit - input_chars / 4.5 - 200)
    return min(wanted, available) if available >= MIN_COMPLETION_TOKENS else None


#: Added to every system prompt so English output uses one consistent spelling.
SPELLING_NOTE = (
    "\n\nWhen you write in English, use British spelling throughout "
    "(e.g. organise, colour, defence, analyse; 'practice' as a noun and 'practise' as a verb)."
)


def _chat(system: str, user: str, *, max_tokens: int, effort: str, response_format: dict | None = None) -> str:
    body: dict[str, Any] = {
        "model": get_settings().groq_model,
        "messages": [{"role": "system", "content": system}, {"role": "user", "content": user}],
        "max_completion_tokens": max_tokens,
        "reasoning_effort": effort,
    }
    if response_format:
        body["response_format"] = response_format

    try:
        data = with_retry(lambda: _post("/chat/completions", json=body)).json()
    except AppError as err:
        # Groq sometimes counts the whole output allowance against the per-minute limit and rejects
        # the request as too large. Retry once with an allowance that fits, if there's room for one.
        input_chars = len(system) + len(user) + (len(json.dumps(response_format)) if response_format else 0)
        fitted = _fitted_budget(input_chars, max_tokens)
        if err.code != "INPUT_TOO_LARGE" or fitted is None or fitted >= max_tokens:
            raise
        body["max_completion_tokens"] = fitted
        data = with_retry(lambda: _post("/chat/completions", json=body)).json()
    choice = (data.get("choices") or [None])[0]
    if not choice:
        raise AppError("INVALID_OUTPUT", 502, "The AI returned an empty response. Please try again.")
    if choice.get("finish_reason") == "length":
        raise AppError("TRUNCATED", 502, "The AI's response was cut off. Try a shorter length or fewer pages.")
    return (choice.get("message") or {}).get("content") or ""


Effort = Literal["low", "medium", "high"]


def groq_text(system: str, user: str, *, max_tokens: int = 4_000, effort: Effort = "medium") -> str:
    """Plain-text completion."""
    return _chat(system + SPELLING_NOTE, user, max_tokens=max_tokens, effort=effort).strip()


def groq_json(system: str, user: str, model: type[M], *, name: str, max_tokens: int = 16_000, effort: Effort = "medium") -> M:
    """Completion constrained to a Pydantic model via Groq strict structured outputs, then validated."""
    content = _chat(
        system + SPELLING_NOTE,
        user,
        max_tokens=max_tokens,
        effort=effort,
        response_format={"type": "json_schema", "json_schema": {"name": name, "strict": True, "schema": _strict_schema(model)}},
    )
    try:
        return model.model_validate(json.loads(content))
    except (json.JSONDecodeError, ValidationError) as err:
        raise AppError("INVALID_OUTPUT", 502, "The AI's response was incomplete. Please try again.", detail=repr(err)) from err


#: Citation markers gpt-oss writes after using its browser: 【3†L9-L19】 = lines 9–19 of browser page (cursor) 3.
_CITATION = re.compile(r"\s?【(\d+)†[^】]*】")
_PAGE_URL = re.compile(r"^L\d+: URL: (https?://\S+)\s*$", re.M)
_PAGE_TITLE = re.compile(r"^L\d+: URL: \S+\s*\nL\d+: (.+)$", re.M)


def _browser_pages(executed_tools: list[dict]) -> dict[int, dict[str, str]]:
    """The web pages the model opened, by browser cursor: {cursor: {"title", "url"}}. Search-result listings are skipped."""
    pages: dict[int, dict[str, str]] = {}
    for position, tool in enumerate(executed_tools or []):
        output = str(tool.get("output") or "")
        url = _PAGE_URL.search(output)
        if not url or "search?" in url.group(1):
            continue
        title = _PAGE_TITLE.search(output)
        name = (title.group(1).strip() if title else "") or url.group(1).split("/")[2]
        cursor = tool.get("index") if isinstance(tool.get("index"), int) else position
        pages[cursor] = {"title": name.replace("\\|", "|")[:200], "url": url.group(1)[:600]}
    return pages


def link_citations(content: str, executed_tools: list[dict]) -> tuple[str, list[dict[str, str]]]:
    """Turns the model's 【n†…】 markers into numbered Markdown links and lists the pages actually cited."""
    pages = _browser_pages(executed_tools)
    sources: list[dict[str, str]] = []

    def replace(match: re.Match) -> str:
        cursor = int(match.group(1))
        # The model's cursor numbers are sometimes one behind the page it opened; with a single page, it's that one.
        page = pages.get(cursor) or pages.get(cursor + 1) or (next(iter(pages.values())) if len(pages) == 1 else None)
        if page is None:
            return ""
        if page not in sources:
            sources.append(page)
        return f" [[{sources.index(page) + 1}]]({page['url']})"

    return _CITATION.sub(replace, content).strip(), sources


def groq_search_answer(
    system: str, user: str, *, max_tokens: int = 3_000, effort: Effort = "low", attempts: int = 2
) -> tuple[str, list[dict[str, str]]]:
    """An answer from gpt-oss with its built-in web search available (it decides whether to search).

    Returns the answer (citations as numbered links) and the web pages it cited.
    """
    body: dict[str, Any] = {
        "model": get_settings().groq_model,
        "messages": [{"role": "system", "content": system + SPELLING_NOTE}, {"role": "user", "content": user}],
        "tools": [{"type": "browser_search"}],
        "max_completion_tokens": max_tokens,
        "reasoning_effort": effort,
    }
    data = with_retry(lambda: _post("/chat/completions", json=body), attempts=attempts, max_delay=40.0).json()
    choice = (data.get("choices") or [None])[0]
    if not choice or choice.get("finish_reason") == "length":
        raise AppError("TRUNCATED", 502, "The AI's response was cut off.")
    message = choice.get("message") or {}
    return link_citations(message.get("content") or "", message.get("executed_tools") or [])


def groq_read_image(jpeg: bytes, prompt: str, *, max_tokens: int = 1_500, attempts: int = 4) -> str:
    """Reads one image (e.g. a photo of a slide) with the vision model and returns its text."""
    import base64

    body = {
        "model": get_settings().groq_vision_model,
        "messages": [
            {
                "role": "user",
                "content": [
                    {"type": "text", "text": prompt + SPELLING_NOTE},
                    {"type": "image_url", "image_url": {"url": "data:image/jpeg;base64," + base64.b64encode(jpeg).decode()}},
                ],
            }
        ],
        "max_completion_tokens": max_tokens,
    }
    data = with_retry(lambda: _post("/chat/completions", json=body), attempts=attempts, max_delay=60.0).json()
    choice = (data.get("choices") or [None])[0]
    text = ((choice or {}).get("message") or {}).get("content") or ""
    # Some models think out loud first; keep only the answer.
    if "</think>" in text:
        text = text.split("</think>", 1)[1]
    return text.strip()


def groq_transcribe(audio: bytes, filename: str, *, prompt: str | None = None) -> str:
    """Speech to text with Groq Whisper."""
    data = {"model": get_settings().groq_whisper_model, "response_format": "json"}
    if prompt:
        data["prompt"] = prompt[:400]  # Whisper prompts are capped at 224 tokens
    response = with_retry(lambda: _post("/audio/transcriptions", data=data, files={"file": (filename, audio)}), attempts=3)
    text = response.json().get("text")
    return text.strip() if isinstance(text, str) else ""
