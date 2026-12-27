import { expect, test } from 'vitest'
import { formatMoney, parseMoney } from './format'

test.each([
  ['1.000', 100_000],
  ['1.000,50', 100_050],
  ['1.234.567,8', 123_456_780],
  ['1000,5', 100_050],
  ['1000.50', 100_050],
  ['1.5', 150],
  ['12,', 1_200],
  [formatMoney(145_000), 145_000],
  ['0,35 €', 35],
  ['', null],
])('reads %j as %j cents', (input, cents) => {
  expect(parseMoney(input)).toBe(cents)
})

test.each(['abc', '1,000', '0.500', '1.00.000', '1.0000', '12,345', '-5', ',5', '1.000.50'])('refuses %j', (input) => {
  expect(parseMoney(input)).toBeNaN()
})
