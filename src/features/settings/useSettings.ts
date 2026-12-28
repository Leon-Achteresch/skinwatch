import type { AppState } from '@/bindings/AppState'
import type { Settings } from '@/bindings/Settings'
import { useToast } from '@/components/ui/Overlay'
import { errorMessage } from '@/lib/api'
import { useCommand } from '@/lib/queries'

export function useSettings(state: AppState) {
  const update = useCommand('update_settings')
  const toast = useToast()
  const settings = update.isPending ? update.variables.settings : state.settings
  const save = (patch: Partial<Settings>) =>
    update.mutate(
      { settings: { ...settings, ...patch } },
      { onError: (error) => toast({ tone: 'error', text: `Nicht gespeichert: ${errorMessage(error)}` }) },
    )
  return { settings, save }
}
