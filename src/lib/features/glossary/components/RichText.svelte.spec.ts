import { describe, expect, it, vi } from 'vitest'
import { page as browserPage } from 'vitest/browser'
import { render } from 'vitest-browser-svelte'

const { currentUrl } = vi.hoisted(() => ({
	currentUrl: { value: new URL('http://localhost/cards/Bash') }
}))
vi.mock('$app/state', () => ({
	page: { get url() { return currentUrl.value } }
}))

import RichText from './RichText.svelte'

describe('RichText', () => {
	it('renders glossary terms as entity links with hover tips', async () => {
		currentUrl.value = new URL('http://localhost/cards/Bash')
		await render(RichText, { text: 'Apply Vulnerable.' })

		const link = browserPage.getByRole('link', { name: 'Vulnerable' })
		await expect.element(link).toHaveAttribute('href', '/power/VulnerablePower')
		expect(link.element().getAttribute('title')).toBeNull()

		await link.hover()
		await expect.element(browserPage.getByRole('tooltip')).toBeVisible()
		await expect.element(browserPage.getByRole('tooltip')).toHaveTextContent('Vulnerable')
	})

	it('keeps self terms as spans and shows the same hover tip', async () => {
		currentUrl.value = new URL('http://localhost/power/VulnerablePower')
		await render(RichText, { text: 'Vulnerable' })

		const term = browserPage.getByText('Vulnerable')
		expect(document.querySelector('[aria-current="page"]')?.textContent).toBe('Vulnerable')
		expect(document.querySelector('a')).toBeNull()

		await term.hover()
		await expect.element(browserPage.getByRole('tooltip')).toBeVisible()
	})
})
