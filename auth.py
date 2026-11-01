"""Google sign-in (OAuth 2.0 authorization code + PKCE) and long-lived, sliding sessions.

The server finishes the OAuth exchange and stores only a signed httpOnly cookie in the browser:
no tokens are exposed to page scripts and nothing about the user is stored on the server.
A session lasts 30 days and is extended every time it is used.
"""
import base64
import hashlib
import hmac
import json
import logging
import os
import secrets
import time
from typing import Any
from urllib.parse import urlencode

from fastapi import APIRouter, HTTPException, Request
from fastapi.responses import JSONResponse, RedirectResponse, Response

logger = logging.getLogger(__name__)

SESSION_COOKIE = 'jc_session'
OAUTH_COOKIE = 'jc_oauth'
BYOK_COOKIE = 'jc_byok'
SESSION_SECONDS = 30 * 24 * 3600
RENEW_AFTER_SECONDS = 3600
GOOGLE_AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth'
GOOGLE_TOKEN_URL = 'https://oauth2.googleapis.com/token'
GOOGLE_ISSUERS = {'accounts.google.com', 'https://accounts.google.com'}

router = APIRouter()
_generated_secret = secrets.token_bytes(32)


def _secret() -> bytes:
    configured = os.getenv('SESSION_SECRET', '')
    if configured:
        return configured.encode('utf-8')
    # Without a configured secret, sessions end whenever the server restarts.
    return _generated_secret


def _b64(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).rstrip(b'=').decode('ascii')


def _unb64(text: str) -> bytes:
    return base64.urlsafe_b64decode(text + '=' * (-len(text) % 4))


def sign(payload: dict[str, Any]) -> str:
    body = _b64(json.dumps(payload, separators=(',', ':')).encode('utf-8'))
    mac = hmac.new(_secret(), body.encode('ascii'), hashlib.sha256).digest()
    return f'{body}.{_b64(mac)}'


def verify(token: str | None) -> dict[str, Any] | None:
    """The payload if the signature is valid and it has not expired."""
    if not token or '.' not in token:
        return None
    body, _, mac = token.partition('.')
    expected = hmac.new(_secret(), body.encode('ascii'), hashlib.sha256).digest()
    try:
        if not hmac.compare_digest(expected, _unb64(mac)):
            return None
        payload = json.loads(_unb64(body))
    except (ValueError, TypeError):
        return None
    if not isinstance(payload, dict) or payload.get('exp', 0) < time.time():
        return None
    return payload


def base_url(request: Request) -> str:
    return (os.getenv('PUBLIC_BASE_URL') or str(request.base_url)).rstrip('/')


def _secure(request: Request) -> bool:
    return base_url(request).startswith('https://')


def set_cookie(response: Response, request: Request, name: str, value: str, max_age: int) -> None:
    response.set_cookie(name, value, max_age=max_age, httponly=True, samesite='lax', secure=_secure(request), path='/')


def session_for(request: Request) -> dict[str, Any] | None:
    return verify(request.cookies.get(SESSION_COOKIE))


def issue_session(response: Response, request: Request, user: dict[str, Any]) -> None:
    payload = {'email': user['email'], 'name': user.get('name', ''), 'picture': user.get('picture', ''),
               'exp': int(time.time()) + SESSION_SECONDS}
    set_cookie(response, request, SESSION_COOKIE, sign(payload), SESSION_SECONDS)


def renew_if_due(response: Response, request: Request, session: dict[str, Any]) -> None:
    """Sliding expiry: each use pushes the end of the session out to a fresh 30 days."""
    if session['exp'] - time.time() < SESSION_SECONDS - RENEW_AFTER_SECONDS:
        issue_session(response, request, session)


def _pkce_pair() -> tuple[str, str]:
    verifier = _b64(secrets.token_bytes(48))
    return verifier, _b64(hashlib.sha256(verifier.encode('ascii')).digest())


def _google_config() -> tuple[str, str]:
    client_id, client_secret = os.getenv('GOOGLE_CLIENT_ID', ''), os.getenv('GOOGLE_CLIENT_SECRET', '')
    if not client_id or not client_secret:
        raise HTTPException(status_code=503, detail='Google sign-in is not configured: set GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET.')
    return client_id, client_secret


def exchange_code(code: str, verifier: str, redirect_uri: str) -> dict[str, Any]:
    """Trade the authorization code for tokens (a direct TLS call to Google)."""
    import httpx
    client_id, client_secret = _google_config()
    response = httpx.post(GOOGLE_TOKEN_URL, data={
        'code': code, 'client_id': client_id, 'client_secret': client_secret,
        'redirect_uri': redirect_uri, 'grant_type': 'authorization_code', 'code_verifier': verifier,
    }, timeout=20)
    if response.status_code != 200:
        logger.warning('Google token exchange failed: %s', response.text[:300])
        raise HTTPException(status_code=400, detail='Google sign-in failed. Please try again.')
    return response.json()


def identity_from_id_token(id_token: str, client_id: str) -> dict[str, Any]:
    """Claims from an ID token received straight from Google's token endpoint over TLS."""
    try:
        claims = json.loads(_unb64(id_token.split('.')[1]))
    except (IndexError, ValueError) as exc:
        raise HTTPException(status_code=400, detail='Google returned an unreadable identity.') from exc
    if claims.get('iss') not in GOOGLE_ISSUERS or claims.get('aud') != client_id or claims.get('exp', 0) < time.time():
        raise HTTPException(status_code=400, detail='Google identity could not be verified.')
    if not claims.get('email') or not claims.get('email_verified'):
        raise HTTPException(status_code=403, detail='Your Google email address is not verified.')
    return {'email': claims['email'].lower(), 'name': claims.get('name', ''), 'picture': claims.get('picture', '')}


@router.get('/auth/login')
def login(request: Request):
    client_id, _ = _google_config()
    state = secrets.token_urlsafe(24)
    verifier, challenge = _pkce_pair()
    params = {
        'client_id': client_id, 'redirect_uri': f'{base_url(request)}/auth/callback', 'response_type': 'code',
        'scope': 'openid email profile', 'state': state, 'code_challenge': challenge,
        'code_challenge_method': 'S256', 'prompt': 'select_account',
    }
    response = RedirectResponse(f'{GOOGLE_AUTH_URL}?{urlencode(params)}')
    set_cookie(response, request, OAUTH_COOKIE, sign({'state': state, 'verifier': verifier, 'exp': int(time.time()) + 600}), 600)
    return response


@router.get('/auth/callback')
def callback(request: Request, code: str = '', state: str = '', error: str = ''):
    if error:
        return RedirectResponse('/?signin=cancelled')
    pending = verify(request.cookies.get(OAUTH_COOKIE))
    if not pending or not code or not hmac.compare_digest(str(pending['state']), state):
        raise HTTPException(status_code=400, detail='Sign-in expired. Please start again.')
    client_id, _ = _google_config()
    tokens = exchange_code(code, pending['verifier'], f'{base_url(request)}/auth/callback')
    user = identity_from_id_token(tokens.get('id_token', ''), client_id)
    response = RedirectResponse('/')
    issue_session(response, request, user)
    response.delete_cookie(OAUTH_COOKIE, path='/')
    logger.info('User signed in')
    return response


@router.post('/auth/logout')
def logout():
    response = JSONResponse({'signed_out': True})
    response.delete_cookie(SESSION_COOKIE, path='/')
    response.delete_cookie(BYOK_COOKIE, path='/')
    return response


@router.get('/api/me')
def me(request: Request):
    session = session_for(request)
    return {'email': session['email'], 'name': session.get('name', ''), 'picture': session.get('picture', '')}
