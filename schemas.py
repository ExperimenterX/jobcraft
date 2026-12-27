import re
from typing import Any, Literal
from pydantic import BaseModel, Field, field_validator

SectionName = Literal['summary', 'skills', 'experience', 'projects', 'education', 'achievements_certifications']
DEFAULT_SECTION_ORDER: list[SectionName] = [
    'summary', 'skills', 'experience', 'projects', 'education', 'achievements_certifications'
]

def join_skill_lists(value: Any) -> Any:
    if isinstance(value, dict):
        return {
            category: ', '.join(map(str, skills)) if isinstance(skills, list) else skills
            for category, skills in value.items()
        }
    return value

class Contact(BaseModel):
    name: str
    location: str = ''
    email: str
    phone: str = ''
    portfolio: str = ''
    github: str = ''
    linkedin: str = ''

class Experience(BaseModel):
    company: str
    role: str
    location: str = ''
    dates: str = ''
    bullets: list[str] = Field(default_factory=list)

class Education(BaseModel):
    institution: str
    degree: str
    dates: str = ''
    details: str = ''

DEGREE_RANKS = (
    (re.compile(r'\b(ph\.?\s?d|doctor\w*)\b', re.I), 4),
    (re.compile(r'\b(m\.?s\.?|m\.?sc|m\.?eng|m\.?tech|mba|master\w*)\b', re.I), 3),
    (re.compile(r'\b(b\.?e\.?|b\.?s\.?|b\.?sc|b\.?tech|b\.?a\.?|bachelor\w*)\b', re.I), 2),
    (re.compile(r'\b(associate\w*|diploma)\b', re.I), 1),
)

def highest_education(items: list[Education]) -> list[Education]:
    """Only the highest degree; the earliest listed wins a tie."""
    def rank(item: Education) -> int:
        return next((value for pattern, value in DEGREE_RANKS if pattern.search(item.degree)), 0)
    return [max(items, key=rank)] if items else []

class Achievement(BaseModel):
    name: str
    details: str = ''

class Certification(BaseModel):
    name: str
    issuer: str = ''
    verification_url: str = ''

class Project(BaseModel):
    name: str
    technologies: str = ''
    url: str = ''
    # Restored from the master profile (the project's own "github", else contact.github). Never written by the AI.
    github: str = ''
    bullets: list[str] = Field(default_factory=list)

    @field_validator('technologies', mode='before')
    @classmethod
    def normalize_technologies(cls, value: Any) -> Any:
        if isinstance(value, list):
            return ', '.join(str(technology) for technology in value)
        return value

def master_allowed_titles(source: dict[str, Any]) -> list[list[str]]:
    """Per experience entry, in profile order, the job titles the profile approves for the AI to choose from."""
    titles = []
    for item in source.get('experience', []):
        values = item.get('allowed_titles') if isinstance(item, dict) else None
        titles.append([value.strip() for value in values if isinstance(value, str) and value.strip()] if isinstance(values, list) else [])
    return titles

class Resume(BaseModel):
    contact: Contact
    suggested_filename: str = ''
    company: str = ''
    role: str = ''
    summary: str = ''
    skills: dict[str, str] = Field(default_factory=dict)
    experience: list[Experience] = Field(default_factory=list)
    projects: list[Project] = Field(default_factory=list)
    education: list[Education] = Field(default_factory=list)
    achievements: list[Achievement] = Field(default_factory=list)
    certifications: list[Certification] = Field(default_factory=list)
    section_order: list[SectionName] = Field(default_factory=lambda: list(DEFAULT_SECTION_ORDER))

    @field_validator('skills', mode='before')
    @classmethod
    def normalize_skills(cls, value: Any) -> Any:
        return join_skill_lists(value)

    @classmethod
    def from_master_data(cls, source: dict[str, Any]) -> 'Resume':
        profile = source.get('contact') or source.get('profile') or {}
        contact = {
            field: profile.get(field) or (profile.get('city', '') if field == 'location' else '') or ''
            for field in ('name', 'location', 'email', 'phone', 'portfolio', 'github', 'linkedin')
        }
        skills = {
            category: ', '.join(map(str, values)) if isinstance(values, list) else str(values)
            for category, values in source.get('skills', {}).items()
        }
        experience = []
        for item in source.get('experience', []):
            dates = item.get('dates') or ' - '.join(
                str(value) for value in (item.get('start'), item.get('end')) if value
            )
            experience.append({
                'company': item.get('company') or item.get('employer', ''),
                'role': item.get('role') or item.get('title', ''),
                'location': item.get('location', ''),
                'dates': dates,
                'bullets': item.get('bullets') or item.get('verified_bullets') or item.get('facts', []),
            })
        projects = []
        for item in source.get('projects', []):
            technologies = item.get('technologies') or item.get('listed_stack', [])
            projects.append({
                'name': item.get('name', ''),
                'technologies': ', '.join(map(str, technologies)) if isinstance(technologies, list) else technologies,
                'url': item.get('url', ''),
                # The project's own link, else the profile's GitHub. Resolved here so every path that takes a
                # project from the master profile (generation and adding one in the preview) keeps the link.
                'github': str(item.get('github') or '').strip() or contact['github'],
                'bullets': item.get('bullets') or item.get('verified_bullets') or item.get('facts', []),
            })
        education = []
        for item in source.get('education', []):
            coursework = item.get('coursework', [])
            details = item.get('details') or (
                f"Relevant coursework: {', '.join(map(str, coursework))}" if coursework else ''
            )
            education.append({
                'institution': item.get('institution') or item.get('school', ''),
                'degree': item.get('degree', ''),
                'dates': item.get('dates') or item.get('graduation') or item.get('graduated', ''),
                'details': details,
            })
        achievements = [
            {'name': item} if isinstance(item, str) else {
                'name': item.get('name', ''),
                'details': item.get('details', ''),
            }
            for item in source.get('achievements', [])
        ]
        certifications = [
            {
                'name': item.get('name', ''),
                'issuer': item.get('issuer', ''),
                'verification_url': item.get('verification_url') or item.get('url', ''),
            }
            for item in source.get('certifications', [])
        ]
        return cls.model_validate({
            'contact': contact,
            'summary': source.get('summary', ''),
            'skills': skills,
            'experience': experience,
            'projects': projects,
            'education': education,
            'achievements': achievements,
            'certifications': certifications,
        })

class DraftRole(BaseModel):
    id: str
    # Optional. Only used when it exactly matches one of the role's "allowed_titles" in the master profile.
    title: str = ''
    bullets: list[str] = Field(default_factory=list)

class DraftProject(BaseModel):
    name: str
    # The technologies the model judged most relevant to the job. The application checks each one against
    # the profile and caps the list, so this can never add a technology the profile does not list.
    technologies: list[str] = Field(default_factory=list)
    bullets: list[str] = Field(default_factory=list)

    @field_validator('technologies', mode='before')
    @classmethod
    def normalize_technologies(cls, value: Any) -> Any:
        if isinstance(value, str):
            return [part.strip() for part in value.split(',') if part.strip()]
        return value

class TailoredDraft(BaseModel):
    """Model output: only content the model decides. Facts are restored from the master profile."""
    suggested_filename: str = ''
    company: str = ''
    role: str = ''
    summary: str = ''
    skills: dict[str, str] = Field(default_factory=dict)
    experience: list[DraftRole] = Field(default_factory=list)
    projects: list[DraftProject] = Field(default_factory=list)
    achievements: list[str] = Field(default_factory=list)
    certifications: list[str] = Field(default_factory=list)
    section_order: list[str] = Field(default_factory=list)

    @field_validator('skills', mode='before')
    @classmethod
    def normalize_skills(cls, value: Any) -> Any:
        return join_skill_lists(value)

class CoverLetter(BaseModel):
    suggested_filename: str = ''
    # Set by the application (today's date, as the browser sees it), never by the model. Editable or deletable.
    date: str = ''
    company: str = ''
    position: str = ''
    greeting: str = 'Dear Hiring Manager,'
    # The prompt asks for 3-5 paragraphs; edits in the preview may add or remove any number.
    paragraphs: list[str] = Field(min_length=1)
    thanks: str = 'Thank you for considering my application.'
    closing: str = 'Sincerely,'

    @field_validator('company', 'position', 'greeting', 'paragraphs', 'thanks', 'closing', mode='before')
    @classmethod
    def replace_em_dashes(cls, value: Any) -> Any:
        if isinstance(value, str):
            return value.replace('\u2014', ',')
        if isinstance(value, list):
            return [item.replace('\u2014', ',') if isinstance(item, str) else item for item in value]
        return value

class Prompts(BaseModel):
    """The user's own prompt texts; an empty one falls back to the built-in default."""
    resume: str = Field(default='', max_length=100000)
    resume_preset: str = Field(default='', max_length=100000)
    cover_letter: str = Field(default='', max_length=100000)
    job_match: str = Field(default='', max_length=100000)

class ProfileRequest(BaseModel):
    profile: dict[str, Any]

class GenerateRequest(BaseModel):
    jd: str = Field(min_length=10)
    instructions: str = ''
    profile: dict[str, Any]
    prompts: Prompts = Field(default_factory=Prompts)
    previous_resume: Resume | None = None
    location_mode: Literal['auto', 'show', 'hide'] = 'hide'
    filename_prefix: str = Field(default='', max_length=60)
    # A predefined resume is the starting point and the stronger rewrite prompt is used.
    preset_mode: bool = False
    base_resume: Resume | None = None

class CoverLetterRequest(BaseModel):
    jd: str = Field(min_length=10)
    instructions: str = ''
    profile: dict[str, Any]
    prompts: Prompts = Field(default_factory=Prompts)
    location_mode: Literal['hide', 'show'] = 'hide'
    filename_prefix: str = Field(default='', max_length=60)
    letter_date: str = Field(default='', max_length=40)
    current_resume: Resume | None = None
    previous_letter: CoverLetter | None = None

class CoverLetterEdit(BaseModel):
    letter: CoverLetter
    contact: Contact

class AnalyzeRequest(BaseModel):
    jd: str = Field(min_length=10)
    resume: Resume
    prompts: Prompts = Field(default_factory=Prompts)

class JobMatchRequest(BaseModel):
    jd: str = Field(min_length=10)
    profile: dict[str, Any]
    prompts: Prompts = Field(default_factory=Prompts)

class RelatedSkillMatch(BaseModel):
    category: str
    requested: list[str] = Field(default_factory=list)
    resume_has: list[str] = Field(default_factory=list)
    exact_match: bool = False

class ProfileMatch(BaseModel):
    score: int = Field(ge=0, le=100)
    label: str = 'AI profile-to-job estimate (not an ATS score)'
    matched_skills: list[str] = Field(default_factory=list)
    missing_skills: list[str] = Field(default_factory=list)
    important_missing_skills: list[str] = Field(default_factory=list)
    jd_skills_detected: list[str] = Field(default_factory=list)
    related_skill_matches: list[RelatedSkillMatch] = Field(default_factory=list)
    note: str = ''


def profile_problems(profile: Any) -> list[str]:
    """Plain-language problems with a master profile's shape, so the user can fix them (at most 8)."""
    if not isinstance(profile, dict):
        return ['The profile must be one JSON object, starting with { and ending with }.']
    problems: list[str] = []

    def text_lines(owner: str, item: dict, keys: tuple[str, ...]) -> None:
        for key in keys:
            value = item.get(key)
            if value is None:
                continue
            if not isinstance(value, (list, str)):
                problems.append(f'{owner}.{key} must be a list of text lines.')
            elif isinstance(value, list) and any(not isinstance(entry, str) for entry in value):
                problems.append(f'{owner}.{key} must contain only text, with no nested objects.')

    contact = profile.get('contact') if profile.get('contact') is not None else profile.get('profile')
    if contact is not None and not isinstance(contact, dict):
        problems.append('"contact" must be an object such as {"name": "...", "email": "..."}.')

    def entries(key: str, required: tuple[tuple[str, ...], ...], line_keys: tuple[str, ...] = ()) -> None:
        value = profile.get(key)
        if value is None:
            return
        if not isinstance(value, list):
            problems.append(f'"{key}" must be a list of objects, like [ {{ ... }}, {{ ... }} ].')
            return
        for index, item in enumerate(value):
            where = f'{key}[{index}]'
            if not isinstance(item, dict):
                problems.append(f'{where} must be an object like {{"{required[0][0]}": "..."}}.')
                continue
            for alternatives in required:
                if not any(str(item.get(name) or '').strip() for name in alternatives):
                    problems.append(f'{where} needs a "{alternatives[0]}".')
            text_lines(where, item, line_keys)

    entries('experience', (('company', 'employer'), ('role', 'title')), ('facts', 'bullets', 'verified_bullets', 'allowed_titles'))
    entries('projects', (('name',),), ('facts', 'bullets', 'verified_bullets', 'technologies', 'listed_stack'))
    entries('education', (('institution', 'school'), ('degree',)), ('coursework',))
    entries('certifications', (('name',),))

    achievements = profile.get('achievements')
    if achievements is not None:
        if not isinstance(achievements, list):
            problems.append('"achievements" must be a list.')
        else:
            for index, item in enumerate(achievements):
                if not isinstance(item, (str, dict)) or (isinstance(item, dict) and not str(item.get('name') or '').strip()):
                    problems.append(f'achievements[{index}] must be text, or an object with a "name".')

    skills = profile.get('skills')
    if skills is not None:
        if not isinstance(skills, dict):
            problems.append('"skills" must be an object that groups skills, like {"Languages": ["Python", "Go"]}.')
        else:
            for category, values in skills.items():
                if not isinstance(values, (list, str)):
                    problems.append(f'skills["{category}"] must be a list of skill names.')

    if len(problems) > 8:
        return problems[:8] + [f'...and {len(problems) - 8} more.']
    return problems
