import logging
import re
from pathlib import Path
from typing import Any

import ai_providers
from model_payloads import draft_for_model, model_profile, resume_for_model, role_id, to_json
from analyzer import analyze, contains
from schemas import CoverLetter, DEFAULT_SECTION_ORDER, ProfileMatch, Prompts, Resume, TailoredDraft, highest_education, master_allowed_titles

logger = logging.getLogger(__name__)

BASE_DIR = Path(__file__).resolve().parent
DEFAULT_PROMPT_FILES = {
    "resume": "resume_system.md",
    "resume_preset": "resume_preset_system.md",
    "cover_letter": "cover_letter_system.md",
    "job_match": "job_match_system.md",
}


# A project's technology line must stay short enough to fit the page: never fewer than the minimum when the
# profile has them, never more than the maximum.
PROJECT_TECH_MIN = 4
PROJECT_TECH_MAX = 8


def split_technologies(value: str) -> list[str]:
    return [part.strip() for part in (value or "").split(",") if part.strip()]


def pick_project_technologies(profile_value: str, chosen: list[str], jd: str = "") -> str:
    """The technologies shown for one project: the model's choices that the profile really lists, in its order,
    capped at PROJECT_TECH_MAX. If the model gave too few (or none, e.g. an older prompt), the profile's own
    technologies are added, those named in the job description first, so the line is always relevant and short."""
    available = split_technologies(profile_value)
    lookup = {name.casefold(): name for name in available}
    picked: list[str] = []
    for name in chosen:
        match = lookup.get(str(name).strip().casefold())
        if match and match not in picked:
            picked.append(match)
    picked = picked[:PROJECT_TECH_MAX]
    target = PROJECT_TECH_MIN if picked else PROJECT_TECH_MAX
    if len(picked) < target:
        remaining = [name for name in available if name not in picked]
        remaining.sort(key=lambda name: 0 if jd and contains(jd, name) else 1)
        picked += remaining[: target - len(picked)]
    return ", ".join(picked)


# Sent with the job description (not inside the prompt) so the user's prompt text stays exactly theirs.
TAG_REQUEST = (
    'Also add two string fields to the JSON you return: "company" (the hiring company named in the job '
    'description) and "role" (the job title). Use "" when the job description does not say.'
)
TITLE_REQUEST = (
    ' For an experience entry that lists "allowed_titles", you may add a "title" string to that entry. Set it to '
    'exactly one of its allowed_titles, copied character for character, choosing the one that best fits the job '
    'description. Omit "title" when none fits. Never write any other title.'
)


def extra_output_fields(profile: dict[str, Any]) -> str:
    return TAG_REQUEST + (TITLE_REQUEST if any(master_allowed_titles(profile)) else '')


def default_prompt(key: str) -> str:
    return (BASE_DIR / "defaults" / DEFAULT_PROMPT_FILES[key]).read_text(encoding="utf-8").strip()


def default_prompts() -> dict[str, str]:
    return {key: default_prompt(key) for key in DEFAULT_PROMPT_FILES}


def _prompt(prompts: Prompts | None, key: str) -> str:
    """The user's own prompt when they wrote one, otherwise the built-in default."""
    custom = (getattr(prompts, key, "") if prompts else "").strip()
    return custom or default_prompt(key)


def get_model() -> str:
    """Which engine and model served this request, for display."""
    return ai_providers.model_name()


def _complete_json(system_prompt: str, payload: dict[str, Any], label: str, cache_keys: tuple[str, ...] = ()) -> str:
    """Send one JSON-mode request.

    Everything that repeats between requests goes first (system prompt, then the `cache_keys` entries of the
    payload, e.g. the master profile) and everything that changes goes last, so engines that reuse a repeated
    start of the prompt can do so. `cache_keys` is empty for requests that should not be cached, such as match scans.
    """
    user_json = to_json(payload)
    prefix = ""
    stable = tuple(key for key in cache_keys if key in payload)
    # Only a start that really leads the payload, in order, is safe to treat as the stable part.
    if stable and tuple(list(payload)[: len(stable)]) == stable:
        prefix = to_json({key: payload[key] for key in stable})[:-1]
    return ai_providers.complete_json(system_prompt, user_json, label, cache_prefix=prefix)


def analyze_profile_match(evidence: dict[str, Any], jd: str, prompts: Prompts | None = None) -> ProfileMatch:
    """Estimate fit; `evidence` is model_profile(...) or resume_for_model(...)."""
    content = _complete_json(_prompt(prompts, "job_match"), {"candidate": evidence, "job_description": jd}, "job-match assessment")
    return ProfileMatch.model_validate_json(content)


def generate_cover_letter(
    master_profile: dict[str, Any],
    jd: str,
    instructions: str = "",
    current_resume: Resume | None = None,
    previous_letter: CoverLetter | None = None,
    prompts: Prompts | None = None,
) -> CoverLetter:
    payload = {
        "master_profile": model_profile(master_profile),
        "current_resume": resume_for_model(current_resume) if current_resume else None,
        "previous_letter": previous_letter.model_dump(mode="json", exclude={"suggested_filename", "thanks", "date"}) if previous_letter else None,
        "job_description": jd,
        "instructions": instructions,
    }
    content = _complete_json(_prompt(prompts, "cover_letter"), {key: value for key, value in payload.items() if value}, "cover letter", cache_keys=("master_profile",))
    return CoverLetter.model_validate_json(content)


_ODD_SPACES_AND_HYPHENS = str.maketrans({
    "‑": "-", "‐": "-", "−": "-", " ": " ", " ": " ", " ": " ", "​": "",
})


def _tidy(text: str) -> str:
    """Models sometimes emit non-breaking hyphens and spaces that many fonts draw as empty boxes in a PDF."""
    return text.translate(_ODD_SPACES_AND_HYPHENS)


def enforce_verified_profile(
    draft: TailoredDraft,
    profile: dict[str, Any],
    jd: str = "",
    max_skill_categories: int = 4,
    max_projects: int | None = None,
) -> Resume:
    """Combine the model's selections and wording with canonical facts from the master profile."""
    master = Resume.from_master_data(profile)
    section_order = [section for section in dict.fromkeys(draft.section_order) if section in DEFAULT_SECTION_ORDER]
    section_order += [section for section in DEFAULT_SECTION_ORDER if section not in section_order]

    rewritten_roles = {item.id.strip().casefold(): item for item in draft.experience}
    allowed_titles = master_allowed_titles(profile)
    experience = []
    for index, source_role in enumerate(master.experience):
        rewritten = rewritten_roles.get(role_id(index))
        bullets = [_tidy(bullet).strip() for bullet in (rewritten.bullets if rewritten else []) if bullet.strip()]
        # The model's title counts only when it is exactly one the profile approves; anything else keeps the profile's.
        chosen = (rewritten.title if rewritten else "").strip()
        role = chosen if chosen and chosen in allowed_titles[index] else source_role.role
        experience.append({**source_role.model_dump(), "role": role, "bullets": bullets or source_role.bullets})

    source_projects = {item.name.casefold(): item for item in master.projects}
    projects = [
        {
            **source_projects[item.name.casefold()].model_dump(),
            "technologies": pick_project_technologies(source_projects[item.name.casefold()].technologies, item.technologies, jd),
            "bullets": [_tidy(bullet) for bullet in item.bullets],
        }
        for item in draft.projects
        if item.name.casefold() in source_projects
    ][:max_projects]

    source_achievements = {item.name.casefold(): item for item in master.achievements}
    achievements = [
        source_achievements[name.casefold()].model_dump()
        for name in dict.fromkeys(draft.achievements)
        if name.casefold() in source_achievements
    ]
    source_certifications = {item.name.casefold(): item for item in master.certifications}
    certifications = [
        source_certifications[name.casefold()].model_dump()
        for name in dict.fromkeys(draft.certifications)
        if name.casefold() in source_certifications
    ]
    relevant_certification_context = re.search(
        r"\b(azure|sql|database|data|ai|artificial intelligence|machine learning|llm)\b",
        jd,
        re.IGNORECASE,
    )
    sql_ai_certification = source_certifications.get("azure sql ai developer")
    if relevant_certification_context and sql_ai_certification:
        selected_names = {item["name"].casefold() for item in certifications}
        if sql_ai_certification.name.casefold() not in selected_names:
            certifications.append(sql_ai_certification.model_dump())

    selected_skills: dict[str, str] = {}
    for category, values in draft.skills.items():
        category = " ".join(category.split())[:40]
        if not category or len(selected_skills) == max_skill_categories:
            continue
        if values.strip():
            selected_skills[category] = _tidy(values).strip()

    return Resume.model_validate({
        "contact": master.contact.model_dump(),
        "suggested_filename": draft.suggested_filename,
        "company": " ".join(draft.company.split())[:80],
        "role": " ".join(draft.role.split())[:80],
        "summary": _tidy(draft.summary),
        "skills": selected_skills,
        "experience": experience,
        "projects": projects,
        "education": [item.model_dump() for item in highest_education(master.education)],
        "achievements": achievements,
        "certifications": certifications,
        "section_order": section_order,
    })


def tailor(
    master_profile: dict[str, Any],
    jd: str,
    instructions: str,
    previous: Resume | None = None,
    prompts: Prompts | None = None,
) -> Resume:
    """Tailor a master resume to a job description."""
    payload = {
        "master_profile": model_profile(master_profile),
        "job_description": jd,
        "instructions": instructions,
        "previous_draft": draft_for_model(previous, master_profile) if previous is not None else None,
        "extra_output_fields": extra_output_fields(master_profile),
    }
    logger.info("Sending resume tailoring request (engine=%s)", get_model())
    content = _complete_json(_prompt(prompts, "resume"), {key: value for key, value in payload.items() if value}, "resume generation", cache_keys=("master_profile",))
    # Schema validation checks structure, not factual correctness. Human review is still required.
    return enforce_verified_profile(TailoredDraft.model_validate_json(content), master_profile, jd)


PRESET_TARGET_SCORE = 90


def tailor_preset(
    master_profile: dict[str, Any],
    jd: str,
    instructions: str,
    base: Resume,
    previous: Resume | None = None,
    prompts: Prompts | None = None,
) -> Resume:
    """Rewrite a predefined resume with the stronger prompt, then retry once if keyword coverage is low."""
    system_prompt = _prompt(prompts, "resume_preset")
    payload = {
        "master_profile": model_profile(master_profile),
        "base_resume": resume_for_model(base),
        "job_description": jd,
        "instructions": instructions,
        "previous_draft": draft_for_model(previous, master_profile) if previous is not None else None,
        "extra_output_fields": extra_output_fields(master_profile),
    }

    def run(extra: dict[str, Any]) -> Resume:
        content = _complete_json(
            system_prompt, {key: value for key, value in {**payload, **extra}.items() if value}, "resume generation",
            cache_keys=("master_profile", "base_resume"),
        )
        return enforce_verified_profile(
            TailoredDraft.model_validate_json(content), master_profile, jd, max_skill_categories=6, max_projects=3
        )

    logger.info("Sending predefined resume rewrite request (engine=%s)", get_model())
    resume = run({})
    first = analyze(jd, resume)
    if first["score"] is None or first["score"] >= PRESET_TARGET_SCORE or not first["missing_skills"]:
        return resume
    logger.info("Keyword coverage %s below %s; requesting one refinement", first["score"], PRESET_TARGET_SCORE)
    retry = run({
        "previous_draft": draft_for_model(resume, master_profile),
        "ats_feedback": {
            "missing_keywords": first["missing_skills"],
            "explicitly_required": first["important_missing_skills"],
        },
    })
    return retry if (analyze(jd, retry)["score"] or 0) >= first["score"] else resume
