from pathlib import Path
from jinja2 import Environment, FileSystemLoader, select_autoescape
from weasyprint import HTML
from schemas import Contact, CoverLetter, DEFAULT_SECTION_ORDER, Resume
from contact_links import contact_line_pt, contact_line_texts, short_contact_url

BASE = Path(__file__).resolve().parent
SKILL_CATEGORY_LABELS = {
    'languages': 'Languages',
    'backend & apis': 'Backend & APIs',
    'backend and apis': 'Backend & APIs',
    'backend & data': 'Backend & Data',
    'frontend': 'Frontend',
    'frontend & web': 'Frontend & Web',
    'ai & llm engineering': 'AI & LLM Engineering',
    'cloud & devops': 'Cloud & DevOps',
    'databases': 'Databases',
    'data & security': 'Data & Security',
    'tools & frameworks': 'Tools & Frameworks',
    'cloud, frontend & tools': 'Cloud, Frontend & Tools',
}

def skill_category_label(category: str) -> str:
    if not category or not category[0].islower():
        return category
    known_label = SKILL_CATEGORY_LABELS.get(category.casefold())
    if known_label:
        return known_label
    acronyms = {'adk': 'ADK', 'ai': 'AI', 'api': 'API', 'apis': 'APIs', 'llm': 'LLM', 'mlops': 'MLOps', 'sql': 'SQL', 'devops': 'DevOps', 'ci/cd': 'CI/CD'}
    return ' '.join(acronyms.get(word.casefold(), word.capitalize()) for word in category.split())

PDF_ASSET_BASE = 'templates/'

def _environment() -> Environment:
    env = Environment(loader=FileSystemLoader(BASE / 'templates'), autoescape=select_autoescape(['html']))
    env.filters['skill_category'] = skill_category_label
    env.filters['short_contact_url'] = short_contact_url
    return env

def render_resume_html(resume: Resume, asset_base: str = PDF_ASSET_BASE, editable: bool = False) -> str:
    section_order = list(dict.fromkeys(resume.section_order))
    section_order.extend(section for section in DEFAULT_SECTION_ORDER if section not in section_order)
    skills = resume.skills
    resume.skills = {
        **{key: value for key, value in skills.items() if key.casefold() == 'languages'},
        **{key: value for key, value in skills.items() if key.casefold() != 'languages'},
    }
    return _environment().get_template('resume.html').render(
        resume=resume, section_order=section_order, asset_base=asset_base, editable=editable,
    )

def render_cover_letter_html(letter: CoverLetter, contact: Contact, asset_base: str = PDF_ASSET_BASE, editable: bool = False) -> str:
    return _environment().get_template('cover_letter.html').render(
        letter=letter, contact=contact, asset_base=asset_base, editable=editable,
        contact_pt=contact_line_pt(contact_line_texts(contact)),
    )

def generate_pdf_bytes(resume: Resume) -> bytes:
    return HTML(string=render_resume_html(resume), base_url=str(BASE)).write_pdf()

def page_count(resume: Resume) -> int:
    return len(HTML(string=render_resume_html(resume), base_url=str(BASE)).render().pages)

def generate_cover_letter_pdf_bytes(letter: CoverLetter, contact: Contact) -> bytes:
    return HTML(string=render_cover_letter_html(letter, contact), base_url=str(BASE)).write_pdf()
