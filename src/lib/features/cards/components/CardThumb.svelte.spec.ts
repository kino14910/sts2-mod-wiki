import { describe, expect, it, vi } from 'vitest'
import { render } from 'vitest-browser-svelte'
import { CARDS, CHARACTER_ASSETS } from '#lib/data/mods'
import CardThumb from './CardThumb.svelte'

// Keep this focused on the actual catalog and DOM resource selection; image optimization
// and serving the imported bytes are exercised by the production E2E test.
vi.mock('#lib/data/card-images', () => ({ cardUiImage: () => undefined }))

describe('imported card frame selection', () => {
	it('selects the type-specific imported frames and reacts when a card changes pool or type', async () => {
		const card = CARDS.find((card) => card.mod === 'fgo' && card.id === 'Strike')!
		const view = await render(CardThumb, { card, showText: false })
		for (const type of ['attack', 'skill', 'power'] as const) {
			await view.rerender({ card: { ...card, type } })
			expect(document.querySelector('.card-frame')?.getAttribute('src')).toBe(CHARACTER_ASSETS.fgo.cardFrame?.[type])
		}
		// {} is a deliberate no-frame setting, even for a non-full-art card.
		await view.rerender({ card: { ...card, pool: ['noble'], color: 'noble', fullArt: false } })
		expect(document.querySelector('.card-frame')).toBeNull()
		expect(document.querySelector<HTMLElement>('.card-thumb')?.style.getPropertyValue('--cost-image'))
			.toContain(CHARACTER_ASSETS.noble.cardEnergy)
		const vanilla = CARDS.find((card) => card.mod === 'sts2' && card.id === 'Bash')!
		await view.rerender({ card: vanilla })
		expect(document.querySelector('.card-frame')?.getAttribute('src')).toBe('/images/card_frames/attack.png')
	})
})
