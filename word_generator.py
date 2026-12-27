from contact_links import contact_line_pt, contact_line_texts, short_contact_url
from resume_docx_loader import embed_resume_data
from io import BytesIO

from schemas import CoverLetter, DEFAULT_SECTION_ORDER, Contact, Resume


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


def _category_label(category: str) -> str:
    if not category or not category[0].islower():
        return category
    known_label = SKILL_CATEGORY_LABELS.get(category.casefold())
    if known_label:
        return known_label
    acronyms = {
        'adk': 'ADK', 'ai': 'AI', 'api': 'API', 'apis': 'APIs', 'llm': 'LLM',
        'mlops': 'MLOps', 'sql': 'SQL', 'devops': 'DevOps', 'ci/cd': 'CI/CD',
    }
    return ' '.join(acronyms.get(word.casefold(), word.capitalize()) for word in category.split())


def _contact_entries(contact: Contact) -> list[tuple[str, str | None]]:
    """(visible text, link target) entries matching templates/contact.html. Plain text only, no images."""
    entries = []
    if contact.email:
        entries.append((contact.email, f'mailto:{contact.email}'))
    if contact.phone:
        entries.append((contact.phone, f'tel:{contact.phone}'))
    if contact.portfolio:
        entries.append((short_contact_url(contact.portfolio), contact.portfolio))
    if contact.linkedin:
        entries.append((short_contact_url(contact.linkedin), contact.linkedin))
    if contact.github:
        entries.append((short_contact_url(contact.github), contact.github))
    return entries


def generate_docx_bytes(resume: Resume) -> bytes:
    from docx import Document
    from docx.enum.style import WD_STYLE_TYPE
    from docx.enum.text import WD_ALIGN_PARAGRAPH, WD_TAB_ALIGNMENT
    from docx.oxml import OxmlElement
    from docx.oxml.ns import qn
    from docx.shared import Inches, Pt, RGBColor
    from docx.opc.constants import RELATIONSHIP_TYPE

    document = Document()
    page = document.sections[0]
    page.page_width = Inches(8.5)
    page.page_height = Inches(11)
    page.top_margin = Inches(0.18)
    page.bottom_margin = Inches(0.22)
    page.left_margin = Inches(0.4)
    page.right_margin = Inches(0.4)

    normal = document.styles['Normal']
    normal.font.name = 'Calibri'
    normal.font.size = Pt(9.5)
    normal.font.color.rgb = RGBColor(23, 23, 23)
    normal.paragraph_format.space_after = Pt(0)
    normal.paragraph_format.line_spacing = 1.0
    if 'List Bullet' not in document.styles:
        document.styles.add_style('List Bullet', WD_STYLE_TYPE.PARAGRAPH)

    def style_run(run, size=None, bold=False, italic=False):
        run.font.name = 'Calibri'
        run.font.size = Pt(size or 9.5)
        run.bold = bold
        run.italic = italic

    def add_link(paragraph, label, target, size=None, bold=False):
        relation_id = paragraph.part.relate_to(
            target, RELATIONSHIP_TYPE.HYPERLINK, is_external=True
        )
        hyperlink = OxmlElement('w:hyperlink')
        hyperlink.set(qn('r:id'), relation_id)
        word_run = OxmlElement('w:r')
        properties = OxmlElement('w:rPr')
        if bold:
            properties.append(OxmlElement('w:b'))
        color = OxmlElement('w:color')
        color.set(qn('w:val'), '171717')
        properties.append(color)
        underline = OxmlElement('w:u')
        underline.set(qn('w:val'), 'none')
        properties.append(underline)
        if size:
            font_size = OxmlElement('w:sz')
            font_size.set(qn('w:val'), str(round(size * 2)))
            properties.append(font_size)
        word_run.append(properties)
        text = OxmlElement('w:t')
        text.text = label
        word_run.append(text)
        hyperlink.append(word_run)
        paragraph._p.append(hyperlink)

    def add_pair(left, right='', bold=False, italic=False):
        paragraph = document.add_paragraph()
        paragraph.paragraph_format.space_after = Pt(0)
        paragraph.paragraph_format.tab_stops.add_tab_stop(Inches(7.65), WD_TAB_ALIGNMENT.RIGHT)
        style_run(paragraph.add_run(left), bold=bold, italic=italic)
        if right:
            style_run(paragraph.add_run(f'\t{right}'), bold=bold, italic=italic)
        return paragraph

    def add_heading(title):
        paragraph = document.add_paragraph()
        paragraph.paragraph_format.space_before = Pt(6)
        paragraph.paragraph_format.space_after = Pt(3)
        run = paragraph.add_run(title.upper())
        style_run(run, size=10, bold=True)
        paragraph_properties = paragraph._p.get_or_add_pPr()
        borders = OxmlElement('w:pBdr')
        bottom = OxmlElement('w:bottom')
        bottom.set(qn('w:val'), 'single')
        bottom.set(qn('w:sz'), '6')
        bottom.set(qn('w:space'), '2')
        bottom.set(qn('w:color'), '343434')
        borders.append(bottom)
        paragraph_properties.append(borders)

    def add_bullets(bullets):
        for bullet in bullets:
            paragraph = document.add_paragraph(style='List Bullet')
            paragraph.paragraph_format.left_indent = Inches(0.2)
            paragraph.paragraph_format.first_line_indent = Inches(-0.12)
            paragraph.paragraph_format.space_after = Pt(0)
            paragraph.paragraph_format.line_spacing = 1.0
            style_run(paragraph.add_run(bullet))

    name = document.add_paragraph()
    name.alignment = WD_ALIGN_PARAGRAPH.CENTER
    name.paragraph_format.space_after = Pt(0)
    style_run(name.add_run(resume.contact.name), size=19, bold=True)

    if resume.contact.location:
        location = document.add_paragraph()
        location.alignment = WD_ALIGN_PARAGRAPH.CENTER
        location.paragraph_format.space_after = Pt(1)
        style_run(location.add_run(resume.contact.location), size=9)

    contacts = _contact_entries(resume.contact)
    if contacts:
        contact_line = document.add_paragraph()
        contact_line.alignment = WD_ALIGN_PARAGRAPH.CENTER
        contact_line.paragraph_format.space_after = Pt(5)
        for index, (label, target) in enumerate(contacts):
            if index:
                style_run(contact_line.add_run(' | '), size=8.5)
            add_link(contact_line, label, target, size=8.5)

    section_order = list(dict.fromkeys(resume.section_order))
    section_order.extend(section for section in DEFAULT_SECTION_ORDER if section not in section_order)
    ordered_skills = {
        **{key: value for key, value in resume.skills.items() if key.casefold() == 'languages'},
        **{key: value for key, value in resume.skills.items() if key.casefold() != 'languages'},
    }

    for section in section_order:
        if section == 'summary' and resume.summary:
            add_heading('Professional Summary')
            paragraph = document.add_paragraph(resume.summary)
            paragraph.paragraph_format.space_after = Pt(1)
        elif section == 'skills' and ordered_skills:
            add_heading('Technical Skills')
            for category, skills in ordered_skills.items():
                paragraph = document.add_paragraph()
                paragraph.paragraph_format.space_after = Pt(0)
                style_run(paragraph.add_run(f'{_category_label(category)}: '), bold=True)
                style_run(paragraph.add_run(skills))
        elif section == 'experience' and resume.experience:
            add_heading('Professional Experience')
            for experience in resume.experience:
                add_pair(experience.company, experience.dates, bold=True)
                add_pair(experience.role, experience.location, italic=True)
                add_bullets(experience.bullets)
        elif section == 'projects' and resume.projects:
            add_heading('Projects')
            for project in resume.projects:
                if project.github:
                    # Project Name | GitHub (linked), then the technologies at the right margin.
                    heading = document.add_paragraph()
                    heading.paragraph_format.space_after = Pt(0)
                    heading.paragraph_format.tab_stops.add_tab_stop(Inches(7.65), WD_TAB_ALIGNMENT.RIGHT)
                    style_run(heading.add_run(f'{project.name} | '), bold=True)
                    add_link(heading, 'GitHub', project.github, bold=True)
                    if project.technologies:
                        style_run(heading.add_run(f'\t{project.technologies}'), bold=True)
                else:
                    add_pair(project.name, project.technologies, bold=True)
                add_bullets(project.bullets)
        elif section == 'education' and resume.education:
            add_heading('Education')
            for education in resume.education:
                add_pair(education.institution, education.dates, bold=True)
                paragraph = document.add_paragraph(education.degree)
                paragraph.paragraph_format.space_after = Pt(0)
                if education.details:
                    paragraph = document.add_paragraph(education.details)
                    paragraph.paragraph_format.space_after = Pt(1)
        elif section == 'achievements_certifications' and (resume.achievements or resume.certifications):
            add_heading('Achievements & Certifications')
            if resume.achievements:
                paragraph = document.add_paragraph()
                style_run(paragraph.add_run('Achievements: '), bold=True)
                style_run(paragraph.add_run(', '.join(item.name for item in resume.achievements)))
            if resume.certifications:
                paragraph = document.add_paragraph()
                style_run(paragraph.add_run('Certifications: '), bold=True)
                for index, certification in enumerate(resume.certifications):
                    if index:
                        style_run(paragraph.add_run(', '))
                    if certification.verification_url:
                        add_link(paragraph, certification.name, certification.verification_url)
                    else:
                        style_run(paragraph.add_run(certification.name))

    embed_resume_data(document, resume)
    output = BytesIO()
    document.save(output)
    return output.getvalue()


def generate_cover_letter_docx_bytes(letter: CoverLetter, contact: Contact) -> bytes:
    from docx import Document
    from docx.enum.text import WD_ALIGN_PARAGRAPH
    from docx.oxml import OxmlElement
    from docx.oxml.ns import qn
    from docx.opc.constants import RELATIONSHIP_TYPE
    from docx.shared import Inches, Pt, RGBColor

    document = Document()
    page = document.sections[0]
    page.page_width = Inches(8.5)
    page.page_height = Inches(11)
    page.top_margin = Inches(0.75)
    page.bottom_margin = Inches(0.75)
    page.left_margin = Inches(0.75)
    page.right_margin = Inches(0.75)

    normal = document.styles['Normal']
    normal.font.name = 'Calibri'
    normal.font.size = Pt(11)
    normal.font.color.rgb = RGBColor(23, 23, 23)
    normal.paragraph_format.space_after = Pt(0)
    normal.paragraph_format.line_spacing = 1.15

    def style_run(run, size=11, bold=False):
        run.font.name = 'Calibri'
        run.font.size = Pt(size)
        run.bold = bold

    def add_link(paragraph, label, target, size=None):
        relation_id = paragraph.part.relate_to(
            target, RELATIONSHIP_TYPE.HYPERLINK, is_external=True
        )
        hyperlink = OxmlElement('w:hyperlink')
        hyperlink.set(qn('r:id'), relation_id)
        word_run = OxmlElement('w:r')
        properties = OxmlElement('w:rPr')
        color = OxmlElement('w:color')
        color.set(qn('w:val'), '171717')
        properties.append(color)
        underline = OxmlElement('w:u')
        underline.set(qn('w:val'), 'none')
        properties.append(underline)
        if size:
            font_size = OxmlElement('w:sz')
            font_size.set(qn('w:val'), str(round(size * 2)))
            properties.append(font_size)
        word_run.append(properties)
        text = OxmlElement('w:t')
        text.text = label
        word_run.append(text)
        hyperlink.append(word_run)
        paragraph._p.append(hyperlink)

    name = document.add_paragraph()
    name.alignment = WD_ALIGN_PARAGRAPH.CENTER
    name.paragraph_format.space_after = Pt(1)
    style_run(name.add_run(contact.name), size=18, bold=True)

    contact_values = [(contact.location, None)] if contact.location else []
    contact_values.extend(_contact_entries(contact))
    if contact_values:
        line = document.add_paragraph()
        line.alignment = WD_ALIGN_PARAGRAPH.CENTER
        line.paragraph_format.space_after = Pt(14)
        # One line: the size follows the text length, and the line may use a little of the margin.
        line_pt = contact_line_pt(contact_line_texts(contact))
        line.paragraph_format.left_indent = Inches(-0.25)
        line.paragraph_format.right_indent = Inches(-0.25)
        for index, (label, target) in enumerate(contact_values):
            if index:
                style_run(line.add_run(' | '), size=line_pt)
            if target:
                add_link(line, label, target, size=line_pt)
            else:
                style_run(line.add_run(label), size=line_pt)
        properties = line._p.get_or_add_pPr()
        borders = OxmlElement('w:pBdr')
        bottom = OxmlElement('w:bottom')
        bottom.set(qn('w:val'), 'single')
        bottom.set(qn('w:sz'), '6')
        bottom.set(qn('w:space'), '5')
        bottom.set(qn('w:color'), '343434')
        borders.append(bottom)
        properties.append(borders)

    if letter.date:
        dated = document.add_paragraph(letter.date)
        dated.paragraph_format.space_after = Pt(12)
    if letter.company:
        company = document.add_paragraph(letter.company)
        company.paragraph_format.space_after = Pt(2)
    if letter.position:
        subject = document.add_paragraph(letter.position)
        subject.paragraph_format.space_after = Pt(14)

    greeting = document.add_paragraph(letter.greeting)
    greeting.paragraph_format.space_after = Pt(10)
    for text in letter.paragraphs:
        paragraph = document.add_paragraph(text)
        paragraph.paragraph_format.space_after = Pt(10)
        paragraph.paragraph_format.line_spacing = 1.15

    if letter.thanks:
        thanks = document.add_paragraph(letter.thanks)
        thanks.paragraph_format.space_after = Pt(10)
    closing = document.add_paragraph(letter.closing)
    closing.paragraph_format.space_before = Pt(8)
    closing.paragraph_format.space_after = Pt(0)
    signature = document.add_paragraph()
    style_run(signature.add_run(contact.name), bold=True)

    output = BytesIO()
    document.save(output)
    return output.getvalue()