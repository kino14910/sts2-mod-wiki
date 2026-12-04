import { describe, expect, it, vi } from 'vitest'
import { page } from 'vitest/browser'
import { render } from 'vitest-browser-svelte'

vi.mock('#lib/data/mods', async () => {
	const base = await import('#lib/text/fixtures/mock-catalog')
	return {
		...base,
		CARDS: [
			...base.CARDS,
			{
				id: 'Bully', mod: 'sts2', name: 'Bully', text: 'Deal damage.',
				cost: 1, pool: ['ironclad'], color: 'ironclad', type: 'attack',
				rarity: 'common', keywords: []
			}
		]
	}
})
vi.mock('virtual:mods', async () => ({
	dataFiles: {},
	localizationFiles: {},
	iconFiles: (await import('#lib/text/fixtures/mock-catalog')).iconFiles
}))

import WikiNavbox from './WikiNavbox.svelte'

const groups = [
	{
		label: 'Cards',
		rows: [
			{
				items: [
					{ name: 'Bully', href: '/cards/Bully' },
					{ name: 'Bowler Hat', href: '/relic/BowlerHat' },
					{ name: 'Unknown Card', href: '/cards/UnknownCard' },
					{ name: 'Bash', href: null, ref: { type: 'card' as const, id: 'Bash' } }
				]
			}
		]
	}
]

describe('WikiNavbox', () => {
	it('keeps original hrefs and adds entity hover tips', async () => {
		await render(WikiNavbox, { title: 'Test navbox', groups })

		const cardLink = page.getByRole('link', { name: 'Bully' })
		await expect.element(cardLink).toHaveAttribute('href', '/cards/Bully')
		await cardLink.hover()
		await expect.element(page.getByRole('tooltip')).toBeVisible()
		await expect.element(page.getByRole('tooltip')).toHaveTextContent('Bully')

		const relicLink = page.getByRole('link', { name: 'Bowler Hat' })
		await expect.element(relicLink).toHaveAttribute('href', '/relic/BowlerHat')
		await relicLink.hover()
		await expect.element(page.getByRole('tooltip')).toHaveTextContent('Bowler Hat')
	})

	it('leaves unknown links plain and keeps self links as spans', async () => {
		await render(WikiNavbox, { title: 'Test navbox', groups })

		await expect.element(page.getByRole('link', { name: 'Unknown Card' })).toHaveAttribute(
			'href',
			'/cards/UnknownCard'
		)
		expect(document.querySelector('.nb-pills li.selflink .nb-selflink')?.textContent).toBe('Bash')
		expect(document.querySelector('.nb-pills a[href="/cards/Bash"]')).toBeNull()
	})
})
