import assert from 'node:assert/strict'
import test from 'node:test'
import { defaultAvatar } from '../shared/phase-06.ts'
import { accounts, startReportingFixture } from './reporting-fixture.mjs'

test('avatar saves allow exactly the two graduates and keep profile settings owner-scoped', async () => {
  const fixture = await startReportingFixture({ activity: true })
  const [owner, other] = await Promise.all([fixture.session(accounts.a), fixture.session(accounts.b)])
  try {
    const put = (session, payload, path = 'avatar', origin = fixture.origin) => fetch(
      fixture.origin + '/api/me/profile/' + path, {
        method: 'PUT',
        headers: { Origin: origin, 'Content-Type': 'application/json', ...(session ? { Cookie: 'finn_session=' + session } : {}) },
        body: JSON.stringify(payload),
      })
    const profile = (session) => fetch(fixture.origin + '/api/me/profile/overview', {
      headers: { Cookie: 'finn_session=' + session },
    }).then((response) => response.json())
    const avatar = (session, query = '') => fetch(fixture.origin + '/api/me/profile/avatar' + query, {
      headers: session ? { Cookie: 'finn_session=' + session } : {},
    })
    const choice = { selection: 'graduate-female', shareHero: true, shareName: false }
    const legacyAvatar = { ...defaultAvatar, hair: 'swept' }
    assert.equal((await put(owner, { avatar: legacyAvatar, shareHero: false, shareName: false }, 'display')).status, 204)
    assert.equal((await put(null, choice)).status, 401)
    assert.equal((await put(owner, choice, 'avatar', 'https://example.org')).status, 403)
    for (const selection of ['graduate-unapproved', 'ishanvi', '/avatar-art/graduate-male.png',
      { characterId: 'ishanvi', toneId: 2, expressionId: 1 }]) {
      assert.equal((await put(owner, { ...choice, selection })).status, 400)
    }
    assert.equal((await put(owner, { ...choice, userId: accounts.b })).status, 400)
    assert.equal((await put(owner, { ...choice, shareHero: false, shareName: true })).status, 400)
    assert.equal((await put(owner, choice)).status, 204)
    const ownAvatar = await avatar(owner)
    assert.match(ownAvatar.headers.get('cache-control'), /no-store/)
    assert.deepEqual(await ownAvatar.json(), { avatar: 'graduate-female' })
    assert.deepEqual(await (await avatar(other, '?userId=' + accounts.a)).json(), { avatar: null })
    assert.deepEqual(await (await avatar(null)).json(), { avatar: null })
    assert.deepEqual(await profile(owner), { avatar: { ...legacyAvatar, graduate: 'graduate-female' },
      shareHero: true, shareName: false, lost: 0, found: 0, recovered: 0 })
    assert.equal((await profile(other)).avatar, null)
    assert.equal((await put(owner, { ...choice, selection: 'graduate-male' })).status, 204)
    assert.equal((await profile(owner)).avatar.graduate, 'graduate-male')
    assert.deepEqual(await (await avatar(owner)).json(), { avatar: 'graduate-male' })
    assert.deepEqual(await (await fetch(fixture.origin + '/api/heroes')).json(), [])
    assert.equal((await fetch(fixture.origin + '/avatar-art/graduate-female.png')).status, 404)
  } finally { await fixture.close() }
})
