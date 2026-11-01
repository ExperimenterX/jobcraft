import re


MAX_FILENAME_LENGTH = 48
PDF_EXTENSION = ".pdf"


SEPARATORS = (" ", "_", "-", ".")


def filename_prefix(name: str, custom: str = "") -> str:
    """The text that goes in front of the AI's short name.

    The user's own prefix is used as typed (letters, digits, spaces, "_", "-" and "."), so "Ada_Grad_2026_"
    gives "Ada_Grad_2026_ACME-BE.pdf". A space is added only when the prefix does not already end with a
    separator. With no prefix, the profile name is used: 'Ada Lovelace' -> 'AdaLovelace '.
    """
    chosen = re.sub(r"\s+", " ", re.sub(r"[^A-Za-z0-9 _.-]", "", custom or "")).lstrip(" .")[:40]
    if chosen.strip(" "):
        return chosen if chosen.endswith(SEPARATORS) else f"{chosen} "
    compact = re.sub(r"[^A-Za-z0-9]", "", name or "")[:20]
    return f"{compact} " if compact else ""


def build_resume_filename(
    suggestion: str,
    reserved_names: set[str] | None = None,
    kind: str = 'resume',
    prefix: str = '',
) -> str:
    """A short, readable name; reserved names (other drafts in this session) get -2, -3, ... suffixes."""
    label = re.sub(r"[^A-Za-z0-9-]", "", suggestion)
    label = re.sub(r"-+", "-", label).strip("-")[:7] or "Resume"
    kind_suffix = '-CL' if kind == 'cover-letter' else ''
    reserved = reserved_names or set()
    collision_number = 1
    while True:
        collision_suffix = "" if collision_number == 1 else f"-{collision_number}"
        suffix = f"{kind_suffix}{collision_suffix}"
        label_length = max(3, MAX_FILENAME_LENGTH - len(prefix) - len(suffix) - len(PDF_EXTENSION))
        filename = f"{prefix}{label[:label_length]}{suffix}{PDF_EXTENSION}"
        if filename not in reserved:
            return filename
        collision_number += 1
