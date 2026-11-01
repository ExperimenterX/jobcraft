"""AI providers: hosted ones use keys from the server environment; bring-your-own-key (BYOK) uses the user's key.

The provider for a request is chosen by the X-AI-Provider header. The BYOK key travels only in a signed
httpOnly cookie that the browser sends back to this server, so page scripts never read it again.
"""
import logging
import os
from contextvars import ContextVar
from dataclasses import dataclass
from typing import Any

logger = logging.getLogger(__name__)

# Local .env sets DEFAULT_AI_PROVIDER (e.g. openai); production leaves it unset and gets Groq.
BYOK = 'byok'
# kind 'openai' means any OpenAI-compatible chat completions API.
# `models` are strong reasoning models offered when a user brings their own key; the first is the default,
# and any other model id can be typed in. Check each provider's model docs when updating this list.
PROVIDERS: dict[str, dict[str, Any]] = {
    'groq': {
        'label': 'Groq', 'kind': 'openai', 'base_url': 'https://api.groq.com/openai/v1',
        # XAI_API_KEY is accepted when it holds a Groq key (gsk_...), for older .env files.
        'key_env': ('GROQ_API_KEY', 'XAI_API_KEY'), 'key_prefix': 'gsk_', 'model_env': 'GROQ_MODEL',
        'models': ['openai/gpt-oss-120b', 'openai/gpt-oss-20b', 'qwen/qwen3.8-27b'],
    },
    'gemini': {
        'label': 'Gemini', 'kind': 'openai', 'base_url': 'https://generativelanguage.googleapis.com/v1beta/openai/',
        'key_env': ('GEMINI_API_KEY',), 'model_env': 'GEMINI_MODEL',
        'models': ['gemini-3.5-flash', 'gemini-3.1-pro-preview', 'gemini-3.1-flash-lite'],
    },
    'openai': {
        'label': 'OpenAI', 'kind': 'openai', 'base_url_env': 'OPENAI_BASE_URL',
        'key_env': ('OPENAI_API_KEY',), 'model_env': 'OPENAI_MODEL',
        'models': ['gpt-5.5', 'gpt-5.5-pro', 'gpt-5.4', 'gpt-5.4-mini'],
    },
    'claude': {
        'label': 'Claude', 'kind': 'anthropic', 'base_url': 'https://api.anthropic.com',
        'key_env': ('ANTHROPIC_API_KEY',), 'model_env': 'ANTHROPIC_MODEL',
        'models': ['claude-sonnet-5-5', 'claude-opus-5-5', 'claude-fable-5-1', 'claude-haiku-5-5'],
    },
}


def default_provider() -> str:
    chosen = (os.getenv('DEFAULT_AI_PROVIDER') or '').strip().lower()
    return chosen if chosen in PROVIDERS else 'groq'


@dataclass
class AIConfig:
    provider: str
    kind: str
    api_key: str
    model: str
    base_url: str | None = None
    label: str = ''


# Holds the request's engine, or the ProviderError explaining why none could be chosen.
current_ai: ContextVar['AIConfig | Exception | None'] = ContextVar('current_ai', default=None)


class ProviderError(Exception):
    """A problem the user can fix (missing key, unknown provider)."""


def _env_key(spec: dict[str, Any]) -> str:
    prefix = spec.get('key_prefix', '')
    for name in spec['key_env']:
        value = os.getenv(name, '')
        # A shared variable name (XAI_API_KEY) only counts when the key looks like this provider's.
        if value and (not prefix or name == spec['key_env'][0] or value.startswith(prefix)):
            return value
    return ''


def _env_model(spec: dict[str, Any]) -> str:
    return os.getenv(spec['model_env']) or spec['models'][0]


def _env_base_url(spec: dict[str, Any]) -> str | None:
    return spec.get('base_url') or os.getenv(spec.get('base_url_env', '')) or None


def hosted_providers() -> list[dict[str, Any]]:
    """What the server can serve with its own keys."""
    return [
        {'id': name, 'label': spec['label'], 'available': bool(_env_key(spec)), 'model': _env_model(spec)}
        for name, spec in PROVIDERS.items()
    ]


def byok_kinds() -> list[dict[str, Any]]:
    return [{'id': name, 'label': spec['label'], 'models': spec['models'], 'default_model': spec['models'][0]}
            for name, spec in PROVIDERS.items()]


def resolve(provider: str | None, byok: dict[str, Any] | None) -> AIConfig:
    provider = (provider or default_provider()).lower()
    if provider == BYOK:
        if not byok or not byok.get('key'):
            raise ProviderError('Add your API key in Profile & prompts, AI engine.')
        spec = PROVIDERS.get(byok.get('kind', ''))
        if spec is None:
            raise ProviderError('Choose which provider your own key belongs to.')
        return AIConfig(
            provider=BYOK, kind=spec['kind'], api_key=byok['key'],
            model=(byok.get('model') or spec['models'][0]),
            base_url=_env_base_url(spec), label=f"Your {spec['label']} key",
        )
    spec = PROVIDERS.get(provider)
    if spec is None:
        raise ProviderError(f'Unknown AI provider "{provider}".')
    key = _env_key(spec)
    if not key:
        raise ProviderError(f"{spec['label']} isn't configured on this server. Pick another engine or bring your own key.")
    return AIConfig(
        provider=provider, kind=spec['kind'], api_key=key, model=_env_model(spec),
        base_url=_env_base_url(spec), label=spec['label'],
    )


def active() -> AIConfig:
    config = current_ai.get()
    if config is None:
        raise ProviderError('No AI engine selected.')
    if isinstance(config, Exception):
        raise config
    return config


def _extract_json(text: str) -> str:
    start, end = text.find('{'), text.rfind('}')
    if start < 0 or end <= start:
        raise RuntimeError('The model did not return a JSON object.')
    return text[start:end + 1]


def _complete_openai(config: AIConfig, system_prompt: str, user_json: str, label: str) -> str:
    from openai import OpenAI
    client = OpenAI(api_key=config.api_key, base_url=config.base_url) if config.base_url else OpenAI(api_key=config.api_key)
    response = client.chat.completions.create(
        model=config.model,
        messages=[{'role': 'system', 'content': system_prompt}, {'role': 'user', 'content': user_json}],
        response_format={'type': 'json_object'},
    )
    choice = response.choices[0]
    if not choice.message.content:
        raise RuntimeError(f'The model returned an empty {label}.')
    if choice.finish_reason != 'stop':
        raise RuntimeError(f'{label.capitalize()} did not finish normally: {choice.finish_reason}')
    usage = response.usage
    logger.info('%s completed (provider=%s, model=%s, prompt_tokens=%s, completion_tokens=%s)', label.capitalize(),
                config.provider, response.model, usage.prompt_tokens if usage else None, usage.completion_tokens if usage else None)
    return choice.message.content


def _complete_anthropic(config: AIConfig, system_prompt: str, user_json: str, label: str) -> str:
    import httpx
    response = httpx.post(
        f"{(config.base_url or 'https://api.anthropic.com').rstrip('/')}/v1/messages",
        headers={'x-api-key': config.api_key, 'anthropic-version': '2023-06-01', 'content-type': 'application/json'},
        json={
            'model': config.model, 'max_tokens': 8192,
            'system': system_prompt + '\n\nReturn only one JSON object and nothing else.',
            'messages': [{'role': 'user', 'content': user_json}],
        },
        timeout=180,
    )
    if response.status_code >= 400:
        try:
            detail = response.json().get('error', {}).get('message', response.text)
        except ValueError:
            detail = response.text
        raise RuntimeError(f'Claude request failed ({response.status_code}): {detail}')
    data = response.json()
    if data.get('stop_reason') not in ('end_turn', 'stop_sequence'):
        raise RuntimeError(f"{label.capitalize()} did not finish normally: {data.get('stop_reason')}")
    text = ''.join(block.get('text', '') for block in data.get('content', []) if block.get('type') == 'text')
    if not text.strip():
        raise RuntimeError(f'The model returned an empty {label}.')
    usage = data.get('usage', {})
    logger.info('%s completed (provider=%s, model=%s, input_tokens=%s, output_tokens=%s)', label.capitalize(),
                config.provider, config.model, usage.get('input_tokens'), usage.get('output_tokens'))
    return _extract_json(text)


def complete_json(system_prompt: str, user_json: str, label: str) -> str:
    """One JSON-mode request to whichever engine this request selected."""
    config = active()
    if config.kind == 'anthropic':
        return _complete_anthropic(config, system_prompt, user_json, label)
    return _complete_openai(config, system_prompt, user_json, label)


def model_name() -> str:
    config = current_ai.get()
    return f'{config.label} · {config.model}' if isinstance(config, AIConfig) else ''


def parse_byok(payload: Any) -> dict[str, Any] | None:
    return payload if isinstance(payload, dict) else None
