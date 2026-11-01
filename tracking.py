"""Tracked resume + job description pairs, stored compressed in DynamoDB (one item per resume draft).

Every call is scoped to the signed-in user's email: items can only be read, replaced or removed by
the user they belong to.
"""
import json
import os
import uuid
import zlib
from datetime import datetime, timezone
from typing import Any

ENCODING = 'zlib+json'
KEY = 'applicationID'
LIST_ATTRIBUTES = ['applicationID', 'resumeName', 'company', '#r', 'createdAt', 'updatedAt', 'rawBytes', 'compressedBytes']


class NotFound(Exception):
    pass


class NotConfigured(RuntimeError):
    """Tracking storage has not been set up on this server."""


def table_arn() -> str:
    arn = os.getenv('SNAPSHOT_TABLE_ARN', '').strip()
    if not arn:
        raise NotConfigured('Tracking is not set up on this server (SNAPSHOT_TABLE_ARN is empty).')
    return arn


def table_name() -> str:
    return table_arn().rsplit('/', 1)[-1]


def compress(jd: str, resume: dict[str, Any]) -> tuple[bytes, int]:
    """Compact JSON, deflated at the highest level. Returns the blob and the uncompressed size."""
    raw = json.dumps({'jd': jd, 'resume': resume}, ensure_ascii=False, separators=(',', ':')).encode('utf-8')
    return zlib.compress(raw, 9), len(raw)


def decompress(blob: bytes) -> dict[str, Any]:
    return json.loads(zlib.decompress(blob).decode('utf-8'))


def _client():
    import boto3
    # Credentials come from AWS_ACCESS_KEY_ID / AWS_SECRET_ACCESS_KEY (loaded from .env).
    return boto3.client('dynamodb', region_name=table_arn().split(':')[3])


def _summary(item: dict[str, Any]) -> dict[str, Any]:
    text = lambda name: item.get(name, {}).get('S', '')
    number = lambda name: int(item.get(name, {}).get('N', '0'))
    return {
        'application_id': text(KEY),
        'resume_name': text('resumeName'),
        'company': text('company'),
        'role': text('role'),
        'created_at': text('createdAt'),
        'updated_at': text('updatedAt'),
        'raw_bytes': number('rawBytes'),
        'compressed_bytes': number('compressedBytes'),
    }


def save_tracked(
    email: str,
    jd: str,
    resume: dict[str, Any],
    resume_name: str,
    application_id: str | None = None,
    created_at: str | None = None,
) -> dict[str, Any]:
    """Create the item, or replace the user's own item with the latest content."""
    blob, raw_size = compress(jd, resume)
    application_id = str(uuid.UUID(application_id)) if application_id else str(uuid.uuid4())
    updated_at = datetime.now(timezone.utc).isoformat(timespec='seconds')
    created_at = created_at or updated_at
    company, role = resume.get('company', ''), resume.get('role', '')
    try:
        _client().put_item(
            TableName=table_name(),
            Item={
                KEY: {'S': application_id},
                'userEmail': {'S': email},
                'resumeName': {'S': resume_name},
                'company': {'S': company},
                'role': {'S': role},
                'createdAt': {'S': created_at},
                'updatedAt': {'S': updated_at},
                'encoding': {'S': ENCODING},
                'rawBytes': {'N': str(raw_size)},
                'compressedBytes': {'N': str(len(blob))},
                'payload': {'B': blob},
            },
            # A user can only ever replace their own item.
            ConditionExpression=f'attribute_not_exists({KEY}) OR userEmail = :email',
            ExpressionAttributeValues={':email': {'S': email}},
        )
    except Exception as exc:
        if getattr(exc, 'response', {}).get('Error', {}).get('Code') == 'ConditionalCheckFailedException':
            raise NotFound('That tracked item belongs to another account.') from exc
        raise
    return {
        'application_id': application_id,
        'resume_name': resume_name,
        'company': company,
        'role': role,
        'created_at': created_at,
        'updated_at': updated_at,
        'raw_bytes': raw_size,
        'compressed_bytes': len(blob),
        'ratio': round(raw_size / len(blob), 2),
    }


def list_tracked(email: str) -> list[dict[str, Any]]:
    """All of the user's items, newest first, without the payload.

    With TRACKING_EMAIL_INDEX set to a global secondary index on userEmail, this is a Query that reads only
    the user's own items. Otherwise it falls back to a filtered table scan.
    """
    client = _client()
    index = os.getenv('TRACKING_EMAIL_INDEX', '').strip()
    items: list[dict[str, Any]] = []
    start = None
    while True:
        args: dict[str, Any] = {
            'TableName': table_name(),
            'ExpressionAttributeValues': {':email': {'S': email}},
            'ProjectionExpression': ', '.join(LIST_ATTRIBUTES),
            'ExpressionAttributeNames': {'#r': 'role'},
        }
        if index:
            args.update(IndexName=index, KeyConditionExpression='userEmail = :email')
        else:
            args['FilterExpression'] = 'userEmail = :email'
        if start:
            args['ExclusiveStartKey'] = start
        page = client.query(**args) if index else client.scan(**args)
        items.extend(_summary(item) for item in page.get('Items', []))
        start = page.get('LastEvaluatedKey')
        if not start:
            break
    return sorted(items, key=lambda item: item['updated_at'], reverse=True)


def get_tracked(email: str, application_id: str) -> dict[str, Any]:
    key = str(uuid.UUID(application_id))
    item = _client().get_item(TableName=table_name(), Key={KEY: {'S': key}}).get('Item')
    if not item or item.get('userEmail', {}).get('S') != email:
        raise NotFound('Tracked item not found.')
    return {**_summary(item), **decompress(item['payload']['B'])}


def delete_tracked(email: str, application_id: str) -> None:
    key = str(uuid.UUID(application_id))
    try:
        _client().delete_item(
            TableName=table_name(),
            Key={KEY: {'S': key}},
            ConditionExpression='userEmail = :email',
            ExpressionAttributeValues={':email': {'S': email}},
        )
    except Exception as exc:
        if getattr(exc, 'response', {}).get('Error', {}).get('Code') == 'ConditionalCheckFailedException':
            raise NotFound('Tracked item not found.') from exc
        raise
