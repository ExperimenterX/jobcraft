"""Compact views of profile and resume data for model requests.

The model only needs evidence it reasons about. Contact details, links, issuers and other
metadata are restored by the application after generation, so they are left out here.
"""
import json
from typing import Any

from schemas import Resume, master_allowed_titles


def to_json(payload: dict[str, Any]) -> str:
    return json.dumps(payload, ensure_ascii=False, separators=(',', ':'))


def _joined(values: Any) -> str:
    return ', '.join(map(str, values)) if isinstance(values, list) else str(values or '')


def role_id(index: int) -> str:
    return f'exp{index + 1}'


def model_profile(master_profile: dict[str, Any]) -> dict[str, Any]:
    """Master profile without contact data, links, or per-item quoting overhead."""
    master = Resume.from_master_data(master_profile)
    titles = master_allowed_titles(master_profile)
    return {
        'education': [
            {key: value for key, value in item.model_dump().items() if value}
            for item in master.education
        ],
        'experience': [
            {
                'id': role_id(index), 'company': item.company, 'role': item.role, 'dates': item.dates,
                # Only roles that list approved titles get the field, so existing profiles send exactly what they did.
                **({'allowed_titles': titles[index]} if titles[index] else {}),
                'facts': item.bullets,
            }
            for index, item in enumerate(master.experience)
        ],
        'projects': [
            {key: value for key, value in {'name': item.name, 'technologies': item.technologies, 'facts': item.bullets}.items() if value}
            for item in master.projects
        ],
        'skills': {category: _joined(values) for category, values in master_profile.get('skills', {}).items()},
        'achievements': [item.name for item in master.achievements],
        'certifications': {item.name: item.issuer for item in master.certifications},
    }


def draft_for_model(resume: Resume, master_profile: dict[str, Any]) -> dict[str, Any]:
    """A previous resume in the same shape the model is asked to return."""
    master = Resume.from_master_data(master_profile)
    titles = master_allowed_titles(master_profile)
    # A role is found by its company plus its profile title or any approved title, so a title chosen on an earlier
    # pass does not stop the role being recognised on a revision.
    positions: dict[tuple[str, str], int] = {}
    for index, item in enumerate(master.experience):
        for role in (item.role, *titles[index]):
            positions.setdefault((item.company.casefold(), role.casefold()), index)

    def draft_role(item) -> dict[str, Any]:
        index = positions.get((item.company.casefold(), item.role.casefold()))
        if index is None:
            return {'id': item.role, 'bullets': item.bullets}
        entry: dict[str, Any] = {'id': role_id(index), 'bullets': item.bullets}
        if titles[index]:
            entry['title'] = item.role
        return entry

    return {
        'summary': resume.summary,
        'skills': resume.skills,
        'experience': [draft_role(item) for item in resume.experience],
        'projects': [{'name': item.name, 'technologies': [t.strip() for t in item.technologies.split(',') if t.strip()], 'bullets': item.bullets} for item in resume.projects],
        'achievements': [item.name for item in resume.achievements],
        'certifications': [item.name for item in resume.certifications],
        'section_order': resume.section_order,
    }


def resume_for_model(resume: Resume) -> dict[str, Any]:
    """A finished resume as evidence (job match scan, cover letter emphasis)."""
    return {
        'summary': resume.summary,
        'skills': resume.skills,
        'experience': [
            {'company': item.company, 'role': item.role, 'dates': item.dates, 'bullets': item.bullets}
            for item in resume.experience
        ],
        'projects': [
            {key: value for key, value in {'name': item.name, 'technologies': item.technologies, 'bullets': item.bullets}.items() if value}
            for item in resume.projects
        ],
        'education': [
            {key: value for key, value in item.model_dump().items() if value}
            for item in resume.education
        ],
        'achievements': [item.name for item in resume.achievements],
        'certifications': [item.name for item in resume.certifications],
    }
