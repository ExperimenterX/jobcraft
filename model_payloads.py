"""Compact views of profile and resume data for model requests.

The model only needs evidence it reasons about. Contact details, links, issuers and other
metadata are restored by the application after generation, so they are left out here.
"""
import json
from typing import Any

from schemas import Resume


def to_json(payload: dict[str, Any]) -> str:
    return json.dumps(payload, ensure_ascii=False, separators=(',', ':'))


def _joined(values: Any) -> str:
    return ', '.join(map(str, values)) if isinstance(values, list) else str(values or '')


def role_id(index: int) -> str:
    return f'exp{index + 1}'


def model_profile(master_profile: dict[str, Any]) -> dict[str, Any]:
    """Master profile without contact data, links, or per-item quoting overhead."""
    master = Resume.from_master_data(master_profile)
    return {
        'education': [
            {key: value for key, value in item.model_dump().items() if value}
            for item in master.education
        ],
        'experience': [
            {'id': role_id(index), 'company': item.company, 'role': item.role, 'dates': item.dates, 'facts': item.bullets}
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
    ids = {(item.company.casefold(), item.role.casefold()): role_id(index) for index, item in enumerate(master.experience)}
    return {
        'summary': resume.summary,
        'skills': resume.skills,
        'experience': [
            {'id': ids.get((item.company.casefold(), item.role.casefold()), item.role), 'bullets': item.bullets}
            for item in resume.experience
        ],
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
