import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useToast } from '@/components/ui/Overlay'
import { call, errorMessage } from '@/lib/api'
import { type Choice, toBuy } from './model'

export function useAddMissing(showPlan: () => void) {
  const client = useQueryClient()
  const toast = useToast()
  return useMutation({
    mutationFn: async (missing: Choice[]) => {
      const names = toBuy(missing, await call('list_entries'))
      for (const name of names) await call('add_entry', { entry: { side: 'buy', name, quantity: 1, targetCents: null } })
      return names.length
    },
    onSuccess: (count) =>
      toast({
        tone: 'info',
        text: count === 1 ? '1 Skin steht auf der Kaufliste' : `${count} Skins stehen auf der Kaufliste`,
        action: { label: 'Zum Tauschplan', run: showPlan },
      }),
    onError: (error) => toast({ tone: 'error', text: `Nicht alles übernommen: ${errorMessage(error)}` }),
    onSettled: () => Promise.all(['entries', 'plan'].map((key) => client.invalidateQueries({ queryKey: [key] }))),
  })
}
