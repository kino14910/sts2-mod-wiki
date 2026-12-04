import { afterEach, describe, expect, it, vi } from 'vitest'
import { page } from 'vitest/browser'
import { render } from 'vitest-browser-svelte'
import { getLocale, setLocale } from '#lib/paraglide/runtime'

vi.mock('#lib/data/mods', async () => {
	const base = await import('#lib/text/fixtures/mock-catalog')
	const bash = {
		...base.CARDS[0],
		text: 'Deal {Damage:diff()} damage.\nApply [gold]Vulnerable[/gold].',
		upgrade: {}
	}
	return { ...base, CARDS: [bash, ...base.CARDS.slice(1)] }
})
vi.mock('virtual:mods', async () => ({
	dataFiles: {},
	localizationFiles: {},
	iconFiles: (await import('#lib/text/fixtures/mock-catalog')).iconFiles
}))
vi.mock('#lib/data/card-images', () => ({ cardUiImage: () => undefined }))

import CardThumb from './CardThumb.svelte'

const initialLocale = getLocale()
afterEach(() => { setLocale(initialLocale, { reload: false }) })

describe('CardThumb text rendering', () => {
	it('links gold keywords and shows entity tips only when interactive', async () => {
		setLocale('eng', { reload: false })
		const card = {
			id: 'Bash', mod: 'sts2', name: 'Bash', text: 'Apply [gold]Vulnerable[/gold].',
			cost: 2, pool: ['ironclad'], color: 'ironclad', type: 'attack' as const,
			rarity: 'basic', keywords: [], variables: { Damage: 8 }, upgrade: {}
		}
		const view = await render(CardThumb, { card, interactive: true })
		const link = page.getByRole('link', { name: 'Vulnerable' })
		await expect.element(link).toHaveAttribute('href', '/power/VulnerablePower')

		await link.hover()
		await expect.element(page.getByRole('tooltip')).toBeVisible()
		await expect.element(page.getByRole('tooltip')).toHaveTextContent('Vulnerable')

		await view.rerender({ card, interactive: false })
		expect(document.querySelector('.desc a')).toBeNull()
	})

	it('uses one upgrade marker on the thumb name', async () => {
		setLocale('eng', { reload: false })
		const card = {
			id: 'Bash', mod: 'sts2', name: 'Bash', text: 'Apply [gold]Vulnerable[/gold].',
			cost: 2, pool: ['ironclad'], color: 'ironclad', type: 'attack' as const,
			rarity: 'basic', keywords: [], upgrade: {}
		}
		const view = await render(CardThumb, { card, upgraded: true })
		expect(document.querySelector('.thumb-name')?.textContent).toBe('Bash+')

		await view.rerender({ card: { ...card, name: 'Bash+' }, upgraded: true })
		expect(document.querySelector('.thumb-name')?.textContent).toBe('Bash+')

		await view.rerender({ card: { ...card, name: 'Bash*' }, upgraded: true })
		expect(document.querySelector('.thumb-name')?.textContent).toBe('Bash*+')
	})
})
