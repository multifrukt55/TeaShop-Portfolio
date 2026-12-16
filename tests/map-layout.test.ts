import test from 'node:test'
import assert from 'node:assert/strict'
import { fitMap } from '../src/app/map-layout.ts'

test('полное полотно карты вписывается в портретную/широкую область без искажения', () => {
  for (const [width, height] of [[328, 490], [358, 690], [600, 260]]) {
    const fitted = fitMap(width, height)
    assert.ok(fitted.width <= width && fitted.height <= height)
    assert.ok(Math.abs(fitted.width / fitted.height - 0.8) < 1e-9)
  }
  assert.equal(fitMap(328, 0).height, 0)
})
