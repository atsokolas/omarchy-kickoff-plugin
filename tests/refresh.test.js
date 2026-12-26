const test = require('node:test')
const assert = require('node:assert/strict')
const Model = require('../Model.js')

test('an error-shaped matches response is not an empty day', () => {
  assert.equal(Model.parseMatches('{"error":"denied"}').ok, false)
  assert.equal(Model.parseMatches('{"leagues":[]}').ok, true)
})

test('an error-shaped table response is not an empty table', () => {
  assert.equal(Model.parseTable('{"error":"denied"}').ok, false)
})

test('failed loads and data from another day cannot claim live status', () => {
  const headline = { text: 'ARS 1-0 CHE', live: true }
  assert.deepEqual(Model.freshHeadline(headline, '20261226', '20261226', 1000, 1001, '', 60000), headline)
  assert.equal(Model.freshHeadline(headline, '20261226', '20261226', 1000, 1001, 'Unavailable', 60000).live, false)
  assert.match(Model.freshHeadline(headline, '20261226', '20261226', 1000, 1001, 'Unavailable', 60000).text, /stale/i)
  assert.equal(Model.freshHeadline(headline, '20261225', '20261226', 1000, 1001, '', 60000).live, false)
  assert.equal(Model.freshHeadline(headline, '20261226', '20261226', 1000, 61001, '', 60000).live, false)
  assert.match(Model.freshHeadline(headline, '', '20261226', 0, 1001, 'Unavailable', 60000).text, /unavailable/i)
})
