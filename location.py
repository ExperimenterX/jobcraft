import re


REMOTE = re.compile(
    r"\b(fully remote|100% remote|remote[- ]first|work from anywhere|"
    r"remote position|remote role|remote job|this role is remote)\b",
    re.IGNORECASE,
)
ONSITE_OR_HYBRID = re.compile(r"\b(hybrid|on[- ]?site|in[- ]office)\b", re.IGNORECASE)


def location_for_job(jd: str, mode: str = "auto", home: str = "") -> str:
    """The user's own location (from their profile) when the job calls for showing it."""
    if mode == "show":
        return home
    if mode == "hide" or not home:
        return ""

    city = re.split(r"[,(]", home)[0].strip()
    if city and re.search(r"\b" + re.escape(city) + r"\b", jd, re.IGNORECASE):
        return home
    if REMOTE.search(jd) and not ONSITE_OR_HYBRID.search(jd):
        return home
    return ""
