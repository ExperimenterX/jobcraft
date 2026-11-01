import base64
import binascii
import logging
import re
import time
import uuid
from datetime import datetime
from pathlib import Path
from urllib.parse import quote

from dotenv import load_dotenv
from fastapi import FastAPI, HTTPException, Request
from fastapi.responses import FileResponse, HTMLResponse, JSONResponse, Response
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

BASE = Path(__file__).resolve().parent
load_dotenv(BASE / '.env')

import ai_providers  # noqa: E402  (after load_dotenv so provider keys are read from .env)
import auth  # noqa: E402
import tracking  # noqa: E402
from ai_service import analyze_profile_match, default_prompts, generate_cover_letter, get_model, pick_project_technologies, tailor, tailor_preset  # noqa: E402
from analyzer import analyze  # noqa: E402
from generator import generate_cover_letter_pdf_bytes, generate_pdf_bytes, page_count, render_cover_letter_html, render_resume_html  # noqa: E402
from location import location_for_job  # noqa: E402
from model_payloads import model_profile, resume_for_model  # noqa: E402
from resume_docx_loader import load_resume_docx  # noqa: E402
from resume_filenames import build_resume_filename, filename_prefix  # noqa: E402
from schemas import (  # noqa: E402
    AnalyzeRequest, CoverLetter, CoverLetterEdit, CoverLetterRequest, GenerateRequest, JobMatchRequest,
    ProfileRequest, Resume, highest_education, profile_problems,
)
from word_generator import generate_cover_letter_docx_bytes, generate_docx_bytes  # noqa: E402

logger = logging.getLogger(__name__)
app = FastAPI(title='Job Craft', version='0.2.0')
app.include_router(auth.router)
# In-memory working copies for the live preview only; nothing here is a store. Entries expire quickly and
# each one belongs to the user who made it.
PDF_CACHE: dict[str, tuple[bytes, str, Resume]] = {}
COVER_LETTER_CACHE: dict[str, tuple[bytes, str, CoverLetter, Resume]] = {}
OWNERS: dict[str, str] = {}
CACHE_LIMIT = 40
app.mount('/static', StaticFiles(directory=BASE / 'static'), name='static')
app.mount('/template-assets', StaticFiles(directory=BASE / 'templates'), name='template-assets')
EDITOR_ASSET_BASE = '/template-assets/'
NO_STORE = {'Cache-Control': 'no-store'}
BYOK_SECONDS = 365 * 24 * 3600


@app.middleware('http')
async def guard(request: Request, call_next):
    """Sign-in for every /api call, the AI engine for the request, and sliding session renewal."""
    path = request.url.path
    session = auth.session_for(request)
    request.state.user = session
    if path.startswith('/api/') and path != '/api/health':
        if not session:
            return JSONResponse({'detail': 'Sign in required.'}, status_code=401)
        try:
            byok = ai_providers.parse_byok((auth.verify(request.cookies.get(auth.BYOK_COOKIE)) or {}).get('byok'))
            ai_providers.current_ai.set(ai_providers.resolve(request.headers.get('x-ai-provider'), byok))
        except ai_providers.ProviderError as exc:
            ai_providers.current_ai.set(exc)
    response = await call_next(request)
    if session and path.startswith('/api/'):
        auth.renew_if_due(response, request, session)
    # Without this, browsers heuristically cache CSS/JS and serve stale copies after edits.
    if path == '/' or path.startswith(('/static/', '/template-assets/')):
        response.headers['Cache-Control'] = 'no-cache'
    return response


def email_of(request: Request) -> str:
    return request.state.user['email']


def remember(identifier: str, request: Request) -> None:
    OWNERS[identifier] = email_of(request)
    for cache in (PDF_CACHE, COVER_LETTER_CACHE):
        while len(cache) > CACHE_LIMIT:
            oldest = next(iter(cache))
            cache.pop(oldest)
            OWNERS.pop(oldest, None)


def owned(identifier: str, request: Request) -> None:
    if OWNERS.get(identifier) != email_of(request):
        raise HTTPException(status_code=404, detail='This preview expired; compose or load the resume again.')


def reserved_names(request: Request) -> set[str]:
    me = email_of(request)
    names = {filename for key, (_, filename, _) in PDF_CACHE.items() if OWNERS.get(key) == me}
    names.update(filename for key, (_, filename, _, _) in COVER_LETTER_CACHE.items() if OWNERS.get(key) == me)
    return names


def master_resume(profile: dict) -> Resume:
    problems = profile_problems(profile)
    if problems:
        raise HTTPException(status_code=422, detail='Your master profile needs a few fixes:\n' + '\n'.join(line if line.startswith('...') else f'• {line}' for line in problems))
    try:
        return Resume.from_master_data(profile)
    except Exception as exc:
        logger.warning('Master profile could not be read: %s', exc)
        raise HTTPException(status_code=422, detail='Your master profile could not be read. Compare its structure with the template (Setup, Master profile).') from exc


@app.get('/')
def index(request: Request):
    page = 'index.html' if auth.session_for(request) else 'landing.html'
    return FileResponse(BASE / 'static' / page)


@app.get('/api/health')
def health():
    return {'ok': True}


# ---- AI engine, defaults and profile helpers -------------------------------------------------

@app.get('/api/ai/providers')
def ai_providers_info(request: Request):
    saved = ai_providers.parse_byok((auth.verify(request.cookies.get(auth.BYOK_COOKIE)) or {}).get('byok')) or {}
    return {
        'default': ai_providers.default_provider(),
        'hosted': ai_providers.hosted_providers(),
        'byok_kinds': ai_providers.byok_kinds(),
        'byok': {'kind': saved.get('kind', ''), 'model': saved.get('model', ''),
                 'has_key': bool(saved.get('key')), 'last4': saved.get('key', '')[-4:]},
    }


class ByokRequest(BaseModel):
    kind: str
    model: str = Field(default='', max_length=100)
    key: str = Field(min_length=8, max_length=400)


@app.post('/api/byok')
def save_byok(body: ByokRequest, request: Request):
    if body.kind not in ai_providers.PROVIDERS:
        raise HTTPException(status_code=422, detail='Choose which provider this key belongs to.')
    # The key stays in a signed httpOnly cookie: this server never stores it and page scripts cannot read it.
    token = auth.sign({'byok': {'kind': body.kind, 'model': body.model.strip(), 'key': body.key.strip()},
                       'exp': int(time.time()) + BYOK_SECONDS})
    response = JSONResponse({'saved': True, 'last4': body.key.strip()[-4:]})
    auth.set_cookie(response, request, auth.BYOK_COOKIE, token, BYOK_SECONDS)
    return response


@app.delete('/api/byok')
def delete_byok():
    response = JSONResponse({'deleted': True})
    response.delete_cookie(auth.BYOK_COOKIE, path='/')
    return response


@app.get('/api/defaults')
def defaults():
    import json
    template = json.loads((BASE / 'defaults' / 'profile_template.json').read_text(encoding='utf-8'))
    return {'profile_template': template, 'prompts': default_prompts()}


@app.post('/api/profile/validate')
def validate_profile(body: ProfileRequest):
    resume = master_resume(body.profile)
    warnings = []
    if not resume.contact.name:
        warnings.append('contact.name is empty.')
    if not resume.experience:
        warnings.append('No experience entries found.')
    if not resume.skills:
        warnings.append('No skills found.')
    return {
        'ok': True,
        'name': resume.contact.name,
        'counts': {'experience': len(resume.experience), 'projects': len(resume.projects), 'education': len(resume.education),
                   'skills': len(resume.skills), 'achievements': len(resume.achievements), 'certifications': len(resume.certifications)},
        'warnings': warnings,
    }


def with_short_technologies(resume: Resume) -> Resume:
    """Projects offered for adding to a resume get a short technology line, in the profile's own order."""
    for project in resume.projects:
        project.technologies = pick_project_technologies(project.technologies, [])
    return resume


@app.post('/api/master/resume')
def master_full(body: ProfileRequest):
    return with_short_technologies(master_resume(body.profile))


@app.post('/api/master/sections')
def master_sections(body: ProfileRequest):
    """Starting content for sections added in the editor: the master profile, or an editable placeholder."""
    master = with_short_technologies(master_resume(body.profile))
    return {
        'summary': master.summary or 'Write your professional summary here.',
        'skills': master.skills or {'Skills': 'Add your skills here'},
        'experience': [item.model_dump() for item in master.experience]
        or [{'company': 'Company', 'role': 'Role', 'location': '', 'dates': '', 'bullets': ['Describe your impact.']}],
        'projects': [item.model_dump() for item in master.projects]
        or [{'name': 'Project name', 'technologies': '', 'url': '', 'bullets': ['Describe what you built.']}],
        'education': [item.model_dump() for item in highest_education(master.education)]
        or [{'institution': 'Institution', 'degree': 'Degree', 'dates': '', 'details': ''}],
        'achievements': [item.model_dump() for item in master.achievements] or [{'name': 'Achievement', 'details': ''}],
        'certifications': [item.model_dump() for item in master.certifications]
        or [{'name': 'Certification', 'issuer': '', 'verification_url': ''}],
    }


# ---- Resume ----------------------------------------------------------------------------------

def store_resume(request: Request, resume: Resume, filename: str) -> str:
    identifier = uuid.uuid4().hex
    PDF_CACHE[identifier] = (generate_pdf_bytes(resume.model_copy(deep=True)), filename, resume)
    remember(identifier, request)
    return identifier


@app.post('/api/generate')
def generate(body: GenerateRequest, request: Request):
    logger.info('AI resume generation started (revising=%s)', body.previous_resume is not None)
    try:
        master_data = master_resume(body.profile)
        if body.preset_mode:
            resume = tailor_preset(
                body.profile, body.jd, body.instructions,
                body.base_resume or master_data, body.previous_resume, body.prompts,
            )
        else:
            resume = tailor(body.profile, body.jd, body.instructions, body.previous_resume, body.prompts)
        resume.contact = master_data.contact.model_copy(deep=True)
        resume.contact.location = location_for_job(body.jd, body.location_mode, master_data.contact.location)
        filename = build_resume_filename(
            resume.suggested_filename, reserved_names(request), prefix=filename_prefix(resume.contact.name, body.filename_prefix),
        )
        identifier = store_resume(request, resume, filename)
        logger.info('Resume prepared in memory (id=%s, filename=%s)', identifier, filename)
        return {
            'id': identifier,
            'filename': filename,
            'resume': resume.model_dump(),
            'analysis': analyze(body.jd, resume),
            'preview_url': f'/api/preview/{identifier}',
            'editor_url': f'/api/resume/{identifier}/editor',
            'ai_used': True,
            'ai_model': get_model(),
            'location': resume.contact.location,
            'pages': page_count(resume),
        }
    except HTTPException:
        raise
    except Exception as exc:
        logger.exception('AI resume generation failed')
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.post('/api/ats')
def ats(body: AnalyzeRequest):
    return analyze(body.jd, body.resume)


@app.post('/api/ats/resume')
def ats_resume(body: AnalyzeRequest):
    try:
        return analyze_profile_match(resume_for_model(body.resume), body.jd, body.prompts).model_dump()
    except Exception as exc:
        logger.exception('AI resume match scan failed')
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.post('/api/ats/profile')
def ats_profile(body: JobMatchRequest):
    try:
        return analyze_profile_match(model_profile(body.profile), body.jd, body.prompts).model_dump()
    except HTTPException:
        raise
    except Exception as exc:
        logger.exception('AI profile match scan failed')
        raise HTTPException(status_code=400, detail=str(exc)) from exc


class DocxLoadRequest(BaseModel):
    filename: str
    content_b64: str
    profile: dict


@app.post('/api/resume/load')
def load_resume(body: DocxLoadRequest, request: Request):
    name = Path(body.filename).name
    if Path(name).suffix.casefold() != '.docx':
        raise HTTPException(status_code=422, detail='Choose a .docx Word resume.')
    try:
        content = base64.b64decode(body.content_b64, validate=True)
    except (binascii.Error, ValueError) as exc:
        raise HTTPException(status_code=422, detail='The uploaded file could not be read.') from exc
    if not content:
        raise HTTPException(status_code=422, detail='The uploaded file is empty.')
    try:
        resume, exact = load_resume_docx(content, master_resume(body.profile))
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    if not (resume.experience or resume.skills or resume.education or resume.summary):
        raise HTTPException(status_code=422, detail=f'No resume content could be read from {name}. Use a Job Craft Word export.')
    pdf_filename = Path(name).with_suffix('.pdf').name
    identifier = store_resume(request, resume, pdf_filename)
    logger.info('Resume loaded (exact=%s)', exact)
    return {
        'id': identifier,
        'filename': pdf_filename,
        'source_filename': name,
        'exact': exact,
        'resume': resume.model_dump(),
        'preview_url': f'/api/preview/{identifier}',
        'editor_url': f'/api/resume/{identifier}/editor',
    }


def pdf_entry(identifier: str, request: Request) -> tuple[bytes, str, Resume]:
    owned(identifier, request)
    cached = PDF_CACHE.get(identifier)
    if not cached:
        raise HTTPException(status_code=404, detail='Resume preview expired; generate the resume again.')
    return cached


def attachment(content: bytes, filename: str, media_type: str) -> Response:
    return Response(
        content=content,
        media_type=media_type,
        headers={
            'Content-Disposition': f'attachment; filename="{filename}"',
            'X-Filename': quote(filename),
            'Access-Control-Expose-Headers': 'X-Filename',
            'Cache-Control': 'no-store',
        },
    )


@app.get('/api/preview/{identifier}')
def preview(identifier: str, request: Request):
    content, filename, _ = pdf_entry(identifier, request)
    return Response(
        content=content,
        media_type='application/pdf',
        headers={'Content-Disposition': f'inline; filename="{filename}"', 'Cache-Control': 'no-store'},
    )


@app.get('/api/download/{identifier}')
def download(identifier: str, request: Request):
    content, filename, _ = pdf_entry(identifier, request)
    return attachment(content, filename, 'application/pdf')


@app.get('/api/download-word/{identifier}')
def download_word(identifier: str, request: Request):
    _, pdf_filename, resume = pdf_entry(identifier, request)
    try:
        content = generate_docx_bytes(resume)
    except Exception as exc:
        logger.exception('Word document generation failed')
        raise HTTPException(status_code=500, detail=f'Word document generation failed: {exc}') from exc
    return attachment(content, Path(pdf_filename).with_suffix('.docx').name,
                      'application/vnd.openxmlformats-officedocument.wordprocessingml.document')


@app.get('/api/resume/{identifier}/editor')
def resume_editor(identifier: str, request: Request):
    _, _, resume = pdf_entry(identifier, request)
    return HTMLResponse(render_resume_html(resume.model_copy(deep=True), EDITOR_ASSET_BASE, editable=True), headers=NO_STORE)


@app.put('/api/resume/{identifier}')
def update_resume(identifier: str, resume: Resume, request: Request):
    _, filename, _ = pdf_entry(identifier, request)
    try:
        pdf_bytes = generate_pdf_bytes(resume)
    except Exception as exc:
        logger.exception('Edited resume PDF generation failed')
        raise HTTPException(status_code=500, detail=f'PDF generation failed: {exc}') from exc
    PDF_CACHE[identifier] = (pdf_bytes, filename, resume.model_copy(deep=True))
    return {'saved': True, 'resume': resume.model_dump()}


# ---- Cover letter ----------------------------------------------------------------------------

def cover_entry(identifier: str, request: Request) -> tuple[bytes, str, CoverLetter, Resume]:
    owned(identifier, request)
    cached = COVER_LETTER_CACHE.get(identifier)
    if not cached:
        raise HTTPException(status_code=404, detail='Cover letter preview expired; generate it again.')
    return cached


@app.post('/api/cover-letter')
def create_cover_letter(body: CoverLetterRequest, request: Request):
    try:
        master_data = master_resume(body.profile)
        resume = body.current_resume.model_copy(deep=True) if body.current_resume else master_data
        resume.contact = master_data.contact.model_copy(deep=True)
        resume.contact.location = location_for_job(body.jd, body.location_mode, master_data.contact.location)
        letter = generate_cover_letter(
            body.profile, body.jd, body.instructions, body.current_resume, body.previous_letter, body.prompts,
        )
        if body.previous_letter:
            # The thank-you line and the date are user-owned; keep any edit (or deletion) across AI revisions.
            letter.thanks = body.previous_letter.thanks
            letter.date = body.previous_letter.date
        else:
            letter.date = body.letter_date.strip() or datetime.now().strftime('%d %B, %Y')
        # The letter names the position it applies to: the AI's answer, else the resume's own tags.
        if body.current_resume:
            letter.company = letter.company or body.current_resume.company
            letter.position = letter.position or body.current_resume.role
        filename = build_resume_filename(
            letter.suggested_filename or (body.current_resume.suggested_filename if body.current_resume else ''),
            reserved_names(request),
            kind='cover-letter',
            prefix=filename_prefix(resume.contact.name, body.filename_prefix),
        )
        identifier = uuid.uuid4().hex
        content = generate_cover_letter_pdf_bytes(letter, resume.contact)
        COVER_LETTER_CACHE[identifier] = (content, filename, letter, resume.contact.model_copy(deep=True))
        remember(identifier, request)
        return {
            'id': identifier,
            'filename': filename,
            'letter': letter.model_dump(),
            'preview_url': f'/api/cover-letter/preview/{identifier}',
            'editor_url': f'/api/cover-letter/{identifier}/editor',
            'ai_model': get_model(),
        }
    except HTTPException:
        raise
    except Exception as exc:
        logger.exception('AI cover letter generation failed')
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.get('/api/cover-letter/preview/{identifier}')
def preview_cover_letter(identifier: str, request: Request):
    content, filename, _, _ = cover_entry(identifier, request)
    return Response(
        content=content,
        media_type='application/pdf',
        headers={'Content-Disposition': f'inline; filename="{filename}"', 'Cache-Control': 'no-store'},
    )


@app.get('/api/cover-letter/{identifier}/editor')
def cover_letter_editor(identifier: str, request: Request):
    _, _, letter, contact = cover_entry(identifier, request)
    return HTMLResponse(render_cover_letter_html(letter, contact, EDITOR_ASSET_BASE, editable=True), headers=NO_STORE)


@app.put('/api/cover-letter/{identifier}')
def update_cover_letter(identifier: str, edit: CoverLetterEdit, request: Request):
    _, filename, _, _ = cover_entry(identifier, request)
    try:
        content = generate_cover_letter_pdf_bytes(edit.letter, edit.contact)
    except Exception as exc:
        logger.exception('Edited cover letter PDF generation failed')
        raise HTTPException(status_code=500, detail=f'PDF generation failed: {exc}') from exc
    COVER_LETTER_CACHE[identifier] = (content, filename, edit.letter, edit.contact)
    return {'saved': True, 'letter': edit.letter.model_dump(), 'contact': edit.contact.model_dump()}


@app.get('/api/cover-letter/download/{identifier}')
def download_cover_letter(identifier: str, request: Request):
    content, filename, _, _ = cover_entry(identifier, request)
    return attachment(content, filename, 'application/pdf')


@app.get('/api/cover-letter/download-word/{identifier}')
def download_cover_letter_word(identifier: str, request: Request):
    _, pdf_filename, letter, contact = cover_entry(identifier, request)
    try:
        content = generate_cover_letter_docx_bytes(letter, contact)
    except Exception as exc:
        logger.exception('Cover letter Word document generation failed')
        raise HTTPException(status_code=500, detail=f'Cover letter Word generation failed: {exc}') from exc
    return attachment(content, Path(pdf_filename).with_suffix('.docx').name,
                      'application/vnd.openxmlformats-officedocument.wordprocessingml.document')


# ---- Tracked resumes -------------------------------------------------------------------------

class TrackRequest(BaseModel):
    jd: str = ''
    resume: Resume
    resume_name: str = Field(min_length=1, max_length=200)
    application_id: str | None = None
    created_at: str | None = None


def tracking_error(exc: Exception) -> HTTPException:
    if isinstance(exc, tracking.NotFound):
        return HTTPException(status_code=404, detail=str(exc))
    if isinstance(exc, tracking.NotConfigured):
        return HTTPException(status_code=503, detail='Tracking is not set up on this server.')
    if isinstance(exc, ValueError):
        return HTTPException(status_code=422, detail='Invalid tracked item id.')
    logger.exception('Tracking storage failed')
    code = getattr(exc, 'response', {}).get('Error', {}).get('Code', '')
    if code in ('AccessDeniedException', 'UnauthorizedOperation'):
        # Full details stay in the server log; the user only needs to know which permission is missing.
        action = re.search(r'perform: (dynamodb:\w+)', str(exc))
        needed = f' (missing permission {action.group(1)})' if action else ''
        return HTTPException(status_code=503, detail=f'The tracker storage has not been given access for this action yet{needed}. Ask the app administrator to update its permissions.')
    return HTTPException(status_code=502, detail='The tracker storage could not be reached right now. Please try again in a moment.')


@app.post('/api/track')
def track(body: TrackRequest, request: Request):
    if len(body.jd.strip()) < 10:
        raise HTTPException(status_code=422, detail='Add the job description before tracking this resume.')
    try:
        result = tracking.save_tracked(
            email_of(request), body.jd, body.resume.model_dump(), body.resume_name, body.application_id, body.created_at,
        )
    except Exception as exc:
        raise tracking_error(exc) from exc
    logger.info('Tracked item stored (raw=%s, compressed=%s)', result['raw_bytes'], result['compressed_bytes'])
    return result


@app.get('/api/tracked')
def tracked_list(request: Request):
    try:
        return tracking.list_tracked(email_of(request))
    except Exception as exc:
        raise tracking_error(exc) from exc


@app.get('/api/tracked/{application_id}/open')
def tracked_open(application_id: str, request: Request):
    try:
        item = tracking.get_tracked(email_of(request), application_id)
    except Exception as exc:
        raise tracking_error(exc) from exc
    resume = Resume.model_validate(item['resume'])
    identifier = store_resume(request, resume, item['resume_name'].rsplit('.', 1)[0] + '.pdf')
    return {
        'id': identifier,
        'filename': item['resume_name'],
        'resume': resume.model_dump(),
        'jd': item['jd'],
        'application_id': item['application_id'],
        'created_at': item['created_at'],
        'preview_url': f'/api/preview/{identifier}',
        'editor_url': f'/api/resume/{identifier}/editor',
    }


@app.delete('/api/tracked/{application_id}')
def tracked_delete(application_id: str, request: Request):
    try:
        tracking.delete_tracked(email_of(request), application_id)
    except Exception as exc:
        raise tracking_error(exc) from exc
    return {'deleted': True}
