import test from 'node:test'
import assert from 'node:assert/strict'
import { withDescription, descriptionFragment, importPayload } from '../src/productDescription.js'

const drafts = [1, 3, 5, 10, 20, 30, 50].map(volume => ({
  offerId: 'Fruits of the Musk ' + volume + 'ml',
  description: null, attributes: [{ id: 8163, value: String(volume) }],
  validation: { publishable: false, blockers: ['Description required', 'Image required', 'Compliance unverified',
    'Import schema unresolved'].map(category => ({ category })) },
}))

test('one valid shared description populates all seven internal drafts and Ozon fragments', () => {
  const initial = withDescription(drafts, 'Первое описание аромата', true)
  const edited = withDescription(initial, 'Изменённое описание аромата', true)
  for (const [i, draft] of edited.entries()) {
    assert.equal(draft.description, 'Изменённое описание аромата')
    assert.deepEqual(draft.attributes, [...drafts[i].attributes, { id: 4191, value: draft.description }])
    assert.deepEqual(descriptionFragment(draft), { items: [{ offer_id: draft.offerId,
      attributes: [{ complex_id: 0, id: 4191, values: [{ value: draft.description }] }] }] })
    assert.equal(draft.validation.publishable, false)
    assert.deepEqual(draft.validation.blockers, drafts[i].validation.blockers.slice(1))
    assert.equal(drafts[i].description, null)
  }
})

test('invalid, pending or empty edits leave original drafts blocked without attribute 4191', () => {
  for (const [text, valid] of [['', true], ['  ', true], ['Rejected', false], ['Pending', undefined]]) {
    assert.equal(withDescription(drafts, text, valid), drafts)
    assert.deepEqual(descriptionFragment(drafts[0]).items[0].attributes, [])
  }
})

test('batch preview follows validated description edits and removes stale 4191 across all offers', () => {
  const preview = { payload: { items: drafts.map(d => ({
    offer_id: d.offerId, attributes: [...d.attributes, { id: 4191, values: [{ value: 'old' }] }],
  })) } }
  for (const [text, valid] of [['Аромат унисекс', true], ['Монталь', false], ['', false]]) {
    const { items } = importPayload(preview, withDescription(drafts, text, valid))
    assert.equal(items.length, 7)
    for (const item of items) {
      assert.equal(item.attributes[0].id, 8163)
      assert.deepEqual(item.attributes.filter(a => a.id === 4191),
        valid ? [{ complex_id: 0, id: 4191, values: [{ value: text }] }] : [])
    }
  }
  assert.equal(importPayload(preview, drafts.slice(1)), null)
})
