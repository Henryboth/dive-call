import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { encrypt, vapidHeader, makeVapidKeys, isPushEndpoint, unb64u, b64u } from '../lib/webpush.mjs';

test('encryption matches the RFC 8291 example exactly', () => {
  const out = encrypt('When I grow up, I want to be a watermelon', {
    p256dh: 'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4',
    auth: 'BTBZMqHH6r4Tts7J_aSIgg'
  }, { asPrivate: 'yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw', salt: 'DGv6ra1nlYgDCS1FRnbzlw' });
  const header = unb64u('DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8');
  const cipher = unb64u('8pfeW0KbunFT06SuDKoJH9Ql87S1QUrdirN6GcG7sFz1y1sqLgVi1VhjVkHsUoEsbI_0LpXMuGvnzQ');
  assert.equal(b64u(out), b64u(Buffer.concat([header, cipher])));
});

test('VAPID token is a valid ES256 JWT for the push service origin', () => {
  const keys = makeVapidKeys();
  const h = vapidHeader('https://fcm.googleapis.com/fcm/send/abc', keys, 'https://example.github.io/dive-call/', 1_800_000_000_000);
  const [, jwt, k] = h.match(/^vapid t=([^,]+), k=(.+)$/);
  assert.equal(k, keys.publicKey);
  const [head, claims, sig] = jwt.split('.');
  assert.deepEqual(JSON.parse(unb64u(claims)), { aud: 'https://fcm.googleapis.com', exp: 1_800_000_000 + 43200, sub: 'https://example.github.io/dive-call/' });
  const pub = unb64u(keys.publicKey);
  const key = crypto.createPublicKey({ format: 'jwk', key: { kty: 'EC', crv: 'P-256', x: b64u(pub.subarray(1, 33)), y: b64u(pub.subarray(33)) } });
  assert.ok(crypto.verify('sha256', Buffer.from(`${head}.${claims}`), { key, dsaEncoding: 'ieee-p1363' }, unb64u(sig)));
});

test('only real push services are accepted', () => {
  assert.ok(isPushEndpoint('https://fcm.googleapis.com/fcm/send/x'));
  assert.ok(isPushEndpoint('https://web.push.apple.com/QK/x'));
  assert.ok(isPushEndpoint('https://updates.push.services.mozilla.com/wpush/v2/x'));
  assert.ok(!isPushEndpoint('http://fcm.googleapis.com/x'));
  assert.ok(!isPushEndpoint('https://evil.example/x'));
  assert.ok(!isPushEndpoint('https://googleapis.com.evil.example/x'));
  assert.ok(!isPushEndpoint('not a url'));
});
