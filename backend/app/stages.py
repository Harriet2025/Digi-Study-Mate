"""Human labels for background-job stages. A stage may carry a count, e.g. "photos:12/50" or "condensing:2/7"."""

COUNTED = {
    "photos": "Reading your photos ({} of {})",
    "condensing": "Going through your notes (part {} of {})",
}


def stage_label(labels: dict[str, str], stage: str) -> str:
    name, _, count = stage.partition(":")
    numbers = count.split("/")
    if name in COUNTED and len(numbers) == 2:
        return COUNTED[name].format(*numbers)
    return labels.get(stage, stage)


def counted(name: str, done: int, total: int) -> str:
    return f"{name}:{done}/{total}"[:30]
