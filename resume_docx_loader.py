"""Read a resume back from a Job Craft Word document.

New exports embed the resume JSON in a private package part together with a fingerprint of the
document text. If the text still matches (the file was not edited in Word), the JSON is used as-is.
Otherwise, or for older exports without embedded data, the layout written by word_generator is parsed.
"""
import hashlib
import json
import re
from io import BytesIO
from typing import Any

from schemas import DEFAULT_SECTION_ORDER, Contact, Resume

RESUME_DATA_RELTYPE = 'https://jobcraft.local/relationships/resume-data'
RESUME_DATA_PARTNAME = '/customXml/jobcraft-resume.json'
SECTION_TITLES = {
    'PROFESSIONAL SUMMARY': 'summary',
    'TECHNICAL SKILLS': 'skills',
    'PROFESSIONAL EXPERIENCE': 'experience',
    'PROJECTS': 'projects',
    'EDUCATION': 'education',
    'ACHIEVEMENTS & CERTIFICATIONS': 'achievements_certifications',
}
CONTACT_ICON_PREFIX = re.compile(r'^(?:✉|☎|in|GH)\s+')


def text_fingerprint(document) -> str:
    text = '\n'.join(paragraph.text for paragraph in document.paragraphs)
    return hashlib.sha256(text.encode('utf-8')).hexdigest()


def embed_resume_data(document, resume: Resume) -> None:
    from docx.opc.packuri import PackURI
    from docx.opc.part import Part

    payload = json.dumps(
        {'version': 1, 'fingerprint': text_fingerprint(document), 'resume': resume.model_dump()},
        ensure_ascii=False,
    ).encode('utf-8')
    part = Part(PackURI(RESUME_DATA_PARTNAME), 'application/json', payload, document.part.package)
    document.part.relate_to(part, RESUME_DATA_RELTYPE)


def _embedded_resume(document) -> Resume | None:
    for relationship in document.part.rels.values():
        if relationship.reltype != RESUME_DATA_RELTYPE:
            continue
        data = json.loads(relationship.target_part.blob)
        if data.get('fingerprint') == text_fingerprint(document):
            return Resume.model_validate(data['resume'])
    return None


def _is_bullet(paragraph) -> bool:
    style = (paragraph.style.name if paragraph.style is not None else '') or ''
    return 'List' in style or paragraph.text.lstrip().startswith(('•', '-', '–'))


def _split_pair(text: str) -> tuple[str, str]:
    left, _, right = text.partition('\t')
    return left.strip(), right.strip()


def _parse_layout(document, master: Resume) -> Resume:
    paragraphs = [p for p in document.paragraphs if p.text.strip()]
    data: dict[str, Any] = {'skills': {}, 'experience': [], 'projects': [], 'education': [],
                            'achievements': [], 'certifications': [], 'section_order': []}
    contact = master.contact.model_copy(deep=True)
    contact.location = ''
    section = 'header'
    for index, paragraph in enumerate(paragraphs):
        text = paragraph.text.strip()
        title = SECTION_TITLES.get(text.upper())
        if title:
            section = title
            data['section_order'].append(title)
            continue
        if section == 'header':
            links = [(link.address or '', link.text.strip()) for link in paragraph.hyperlinks]
            if index == 0:
                contact.name = text
            elif links:
                for address, label in links:
                    if address.startswith('mailto:'):
                        contact.email = address.removeprefix('mailto:')
                    elif address.startswith('tel:'):
                        contact.phone = CONTACT_ICON_PREFIX.sub('', label)
                    elif 'linkedin.' in address:
                        contact.linkedin = address
                    elif 'github.' in address:
                        contact.github = address
                    elif address:
                        contact.portfolio = address
            else:
                contact.location = text
        elif section == 'summary':
            data['summary'] = f"{data.get('summary', '')} {text}".strip()
        elif section == 'skills':
            category, _, skills = text.partition(':')
            if skills.strip():
                data['skills'][category.strip()] = skills.strip()
        elif section in ('experience', 'projects'):
            entries = data[section]
            if _is_bullet(paragraph) and entries:
                entries[-1]['bullets'].append(text.lstrip('•-– ').strip())
            elif section == 'experience' and entries and not entries[-1]['bullets'] and not entries[-1]['role']:
                entries[-1]['role'], entries[-1]['location'] = _split_pair(paragraph.text)
            elif section == 'experience':
                company, dates = _split_pair(paragraph.text)
                entries.append({'company': company, 'dates': dates, 'role': '', 'location': '', 'bullets': []})
            else:
                name, technologies = _split_pair(paragraph.text)
                # "Name | GitHub": the link is read from the document, the name is what is left of it.
                github = next((link.address or '' for link in paragraph.hyperlinks if link.text.strip() == 'GitHub'), '')
                if github:
                    name = re.sub(r'\s*\|\s*GitHub$', '', name)
                known = next((p for p in master.projects if p.name.casefold() == name.casefold()), None)
                entries.append({
                    'name': name, 'technologies': technologies, 'url': known.url if known else '',
                    'github': github or (known.github if known else ''), 'bullets': [],
                })
        elif section == 'education':
            entries = data['education']
            if '\t' in paragraph.text or not entries:
                institution, dates = _split_pair(paragraph.text)
                entries.append({'institution': institution, 'dates': dates, 'degree': '', 'details': ''})
            elif not entries[-1]['degree']:
                entries[-1]['degree'] = text
            else:
                entries[-1]['details'] = f"{entries[-1]['details']} {text}".strip()
        elif section == 'achievements_certifications':
            label, _, values = text.partition(':')
            names = [name.strip() for name in values.split(', ') if name.strip()]
            if label.strip().casefold() == 'achievements':
                data['achievements'] = [{'name': name} for name in names]
            elif label.strip().casefold() == 'certifications':
                urls = {link.text.strip(): link.address or '' for link in paragraph.hyperlinks}
                data['certifications'] = [{'name': name, 'verification_url': urls.get(name, '')} for name in names]
    if not data['section_order']:
        raise ValueError('No resume sections were found. This may be a cover letter or a document not made by Job Craft.')
    data['section_order'].extend(s for s in DEFAULT_SECTION_ORDER if s not in data['section_order'])
    return Resume.model_validate({**data, 'contact': Contact.model_validate(contact.model_dump()).model_dump()})


def load_resume_docx(content: bytes, master: Resume) -> tuple[Resume, bool]:
    """Return the resume and whether it came from exact embedded data."""
    from docx import Document

    try:
        document = Document(BytesIO(content))
    except Exception as exc:
        raise ValueError('This file is not a readable .docx Word document.') from exc
    embedded = _embedded_resume(document)
    if embedded:
        return embedded, True
    return _parse_layout(document, master), False
