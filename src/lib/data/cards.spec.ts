import { describe, expect, it } from 'vitest'
import { resolveCard, upgradedCardName, type Card } from './cards'

const strike: Card = {
	id: 'Strike',
	name: 'Strike',
	mod: 'sts2',
	pool: ['ironclad'],
	color: 'ironclad',
	type: 'attack',
	rarity: 'basic',
	text: 'Deal 6 damage.',
	cost: 1,
	keywords: [],
	upgrade: {}
}

describe('upgraded card name', () => {
	it('appends a single marker and preserves other name marks', () => {
		expect(upgradedCardName('Strike')).toBe('Strike+')
		expect(upgradedCardName('Strike+')).toBe('Strike+')
		expect(upgradedCardName('Strike＋')).toBe('Strike＋')
		expect(upgradedCardName('Strike*')).toBe('Strike*+')
	})

	it('keeps resolveCard and thumb names on the same rule', () => {
		const viewed = resolveCard(strike, true)
		expect(viewed.name).toBe('Strike+')
		expect(resolveCard(viewed, true).name).toBe('Strike+')
		expect(resolveCard({ ...strike, name: 'Strike+' }, true).name).toBe('Strike+')
		expect(resolveCard(strike, false).name).toBe('Strike')
	})
})
