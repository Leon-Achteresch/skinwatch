export interface Request {
  id: string
  name: string
  options: Record<string, string | undefined>
}

export type Send = (message: { type: string; [key: string]: unknown }) => void

export class Unknown extends Error {}

export const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error))

export function newestOnly<Plan>(planFor: (request: Request) => Promise<Plan>, show: (plan: Plan) => Promise<void>, send: Send) {
  let turn = 0
  return async (request: Request): Promise<void> => {
    const mine = ++turn
    try {
      const plan = await planFor(request)
      if (mine !== turn) return
      await show(plan)
      if (mine === turn) send({ type: 'cs3d:loaded', id: request.id })
    } catch (error) {
      if (mine === turn) send({ type: 'cs3d:error', id: request.id, code: error instanceof Unknown ? 'unknown' : 'files', message: messageOf(error) })
    }
  }
}
