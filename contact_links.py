from urllib.parse import urlsplit


def short_contact_url(url: str) -> str:
    parsed = urlsplit(url if '://' in url else f'https://{url}')
    host = parsed.netloc.removeprefix('www.')
    path = parsed.path.rstrip('/')
    return f'{host}{path}' or url

def contact_line_texts(contact, with_location: bool = True) -> list[str]:
    """The visible pieces of the header contact line, in order."""
    pieces = [contact.location if with_location else '', contact.email, contact.phone]
    pieces += [short_contact_url(url) for url in (contact.portfolio, contact.linkedin, contact.github) if url]
    return [piece for piece in pieces if piece]


def contact_line_pt(texts: list[str], available_pt: float = 540.0, low: float = 6.8, high: float = 9.0) -> float:
    """A font size (pt) that lets the whole contact line fit on one line: 9 pt when it is short, smaller when long.

    Calibri averages about half an em per character; the separators ' | ' add three characters each.
    """
    count = sum(len(text) for text in texts) + 3 * max(0, len(texts) - 1)
    if not count:
        return high
    return round(max(low, min(high, available_pt / (count * 0.5))), 1)
