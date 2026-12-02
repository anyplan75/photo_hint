#!/usr/bin/env python3
"""App Store Connect에 AI 포인트 소모성 IAP 3종을 만듭니다. 비밀 키는 환경/키 파일에서만 읽습니다."""

from __future__ import annotations

import json
import pathlib
import sys
import time
import urllib.error
import urllib.request

try:
    import jwt
except ImportError:
    print('PyJWT 필요: python3 -m venv ... && pip install PyJWT cryptography', file=sys.stderr)
    sys.exit(1)

APP_ID = '6824320241'
KEY_ID = '6663F8C3UY'
ISSUER_ID = 'dc6b7c0c-8a89-4448-8960-4514072c2f78'
KEY_PATH = pathlib.Path.home() / '.appstoreconnect/private_keys/AuthKey_6663F8C3UY.p8'

PACKS = [
    {
        'productId': 'com.anyplan75.geuttae.points.10',
        'name': 'AI Points 10',
        'koName': '10포인트',
        'koDesc': 'AI 일정 분석 10포인트. 보너스 없음.',
        'targetKrw': 1000,
    },
    {
        'productId': 'com.anyplan75.geuttae.points.100',
        'name': 'AI Points 100',
        'koName': '100포인트',
        'koDesc': 'AI 일정 분석 100포인트. 앱에서 10퍼센트 보너스(총 110)를 가산합니다.',
        'targetKrw': 10000,
    },
    {
        'productId': 'com.anyplan75.geuttae.points.1000',
        'name': 'AI Points 1000',
        'koName': '1000포인트',
        'koDesc': 'AI 일정 분석 1000포인트. 앱에서 10퍼센트 보너스(총 1100)를 가산합니다.',
        'targetKrw': 100000,
    },
]


def token() -> str:
    key = KEY_PATH.read_text()
    now = int(time.time())
    return jwt.encode(
        {'iss': ISSUER_ID, 'iat': now, 'exp': now + 1200, 'aud': 'appstoreconnect-v1'},
        key,
        algorithm='ES256',
        headers={'kid': KEY_ID},
    )


def api(method: str, url: str, body: dict | None = None) -> dict:
    data = None if body is None else json.dumps(body).encode()
    req = urllib.request.Request(
        url,
        data=data,
        method=method,
        headers={
            'Authorization': f'Bearer {token()}',
            'Content-Type': 'application/json',
            'Accept': 'application/json',
        },
    )
    try:
        with urllib.request.urlopen(req) as resp:
            raw = resp.read().decode()
            return json.loads(raw) if raw else {}
    except urllib.error.HTTPError as err:
        detail = err.read().decode()
        raise RuntimeError(f'{method} {url} -> {err.code}: {detail}') from err


def list_existing() -> dict[str, str]:
    out: dict[str, str] = {}
    data = api('GET', f'https://api.appstoreconnect.apple.com/v1/apps/{APP_ID}/inAppPurchasesV2?limit=50')
    for item in data.get('data', []):
        pid = item.get('attributes', {}).get('productId')
        if pid:
            out[pid] = item['id']
    return out


def create_iap(product_id: str, name: str) -> str:
    body = {
        'data': {
            'type': 'inAppPurchases',
            'attributes': {
                'name': name,
                'productId': product_id,
                'inAppPurchaseType': 'CONSUMABLE',
                'reviewNote': 'Consumable AI schedule analysis points. Bonus points (10% on 100/1000 packs) are granted by the app server after App Store purchase verification, not as a separate IAP.',
            },
            'relationships': {
                'app': {'data': {'type': 'apps', 'id': APP_ID}},
            },
        }
    }
    created = api('POST', 'https://api.appstoreconnect.apple.com/v2/inAppPurchases', body)
    return created['data']['id']


def ensure_localization(iap_id: str, name: str, desc: str) -> None:
    existing = api(
        'GET',
        f'https://api.appstoreconnect.apple.com/v1/inAppPurchaseLocalizations?filter[inAppPurchaseV2]={iap_id}&limit=20',
    )
    for item in existing.get('data', []):
        if item.get('attributes', {}).get('locale') == 'ko':
            return
    api(
        'POST',
        'https://api.appstoreconnect.apple.com/v1/inAppPurchaseLocalizations',
        {
            'data': {
                'type': 'inAppPurchaseLocalizations',
                'attributes': {
                    'name': name,
                    'description': desc,
                    'locale': 'ko',
                },
                'relationships': {
                    'inAppPurchaseV2': {'data': {'type': 'inAppPurchases', 'id': iap_id}},
                },
            }
        },
    )


def pick_price_point(iap_id: str, target_krw: int) -> tuple[str, str]:
    """한국 스토어프론트에서 목표 원화에 가장 가까운 가격 포인트를 고릅니다."""
    url = (
        f'https://api.appstoreconnect.apple.com/v1/inAppPurchases/{iap_id}/pricePoints'
        f'?filter[territory]=KOR&limit=200'
        f'&include=territory'
    )
    # newer path
    try:
        data = api(
            'GET',
            f'https://api.appstoreconnect.apple.com/v1/inAppPurchasePricePoints'
            f'?filter[territory]=KOR&filter[inAppPurchaseV2]={iap_id}&limit=200',
        )
    except RuntimeError:
        data = api('GET', url)
    best = None
    best_diff = None
    for item in data.get('data', []):
        attrs = item.get('attributes', {})
        customer = attrs.get('customerPrice')
        if customer is None:
            continue
        price = float(customer)
        diff = abs(price - target_krw)
        if best_diff is None or diff < best_diff:
            best = item
            best_diff = diff
    if not best:
        raise RuntimeError(f'가격 포인트 없음: {iap_id}')
    return best['id'], str(best['attributes'].get('customerPrice'))


def ensure_price(iap_id: str, price_point_id: str) -> None:
    """자동 가격 일정(시작일=오늘)을 넣습니다. 이미 있으면 건너뜁니다."""
    try:
        api(
            'POST',
            'https://api.appstoreconnect.apple.com/v1/inAppPurchasePriceSchedules',
            {
                'data': {
                    'type': 'inAppPurchasePriceSchedules',
                    'relationships': {
                        'inAppPurchase': {'data': {'type': 'inAppPurchases', 'id': iap_id}},
                        'baseTerritory': {'data': {'type': 'territories', 'id': 'KOR'}},
                        'manualPrices': {
                            'data': [{'type': 'inAppPurchasePrices', 'id': '${price1}'}],
                        },
                    },
                },
                'included': [
                    {
                        'type': 'inAppPurchasePrices',
                        'id': '${price1}',
                        'attributes': {'startDate': None},
                        'relationships': {
                            'inAppPurchasePricePoint': {
                                'data': {'type': 'inAppPurchasePricePoints', 'id': price_point_id}
                            },
                            'inAppPurchaseV2': {'data': {'type': 'inAppPurchases', 'id': iap_id}},
                        },
                    }
                ],
            },
        )
    except RuntimeError as err:
        # 이미 일정이 있으면 충돌할 수 있음 — 로그만
        print('price_schedule_note', iap_id, str(err)[:240])


def main() -> None:
    existing = list_existing()
    report = []
    for pack in PACKS:
        pid = pack['productId']
        if pid in existing:
            iap_id = existing[pid]
            created = False
        else:
            iap_id = create_iap(pid, pack['name'])
            created = True
            time.sleep(0.5)
        ensure_localization(iap_id, pack['koName'], pack['koDesc'])
        price_point_id, customer_price = pick_price_point(iap_id, pack['targetKrw'])
        ensure_price(iap_id, price_point_id)
        report.append(
            {
                'productId': pid,
                'iapId': iap_id,
                'created': created,
                'krwClosest': customer_price,
                'targetKrw': pack['targetKrw'],
                'pricePointId': price_point_id,
            }
        )
        print(json.dumps(report[-1], ensure_ascii=False))
    out = pathlib.Path(__file__).resolve().parents[1] / 'docs-iap-report.json'
    # keep next to scripts without committing secrets — write under repo root tmp name ignored? use /tmp
    pathlib.Path('/tmp/photo_hint_iap_asc.json').write_text(json.dumps(report, ensure_ascii=False, indent=2))
    print('wrote /tmp/photo_hint_iap_asc.json')


if __name__ == '__main__':
    main()
