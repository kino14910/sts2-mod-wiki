import { json } from '@sveltejs/kit'
import {
	collaborationActor,
	collaborationDb,
	collaborationFail,
	readJsonBody
} from '#lib/server/wiki/api-helpers'
import { createTranslation } from '#lib/server/wiki/translation-service'
import type { RequestHandler } from './$types'

export const POST: RequestHandler = async ({ request, locals }) => {
	const body = await readJsonBody(request)
	try {
		const created = await createTranslation(collaborationDb(locals), {
			sectionId: body.sectionId,
			locale: body.locale,
			title: body.title,
			actor: collaborationActor(locals)
		})
		return json(created, { status: 201 })
	} catch (cause) {
		collaborationFail(cause)
	}
}
