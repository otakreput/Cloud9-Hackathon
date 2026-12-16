import { test, expect } from 'vitest'
import { readFileSync } from 'node:fs'

test('the page identifies Operator Scout', () => {
  expect(readFileSync('index.html', 'utf8')).toContain('<title>Operator Scout</title>')
})
