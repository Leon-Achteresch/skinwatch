import { useMutation, useQueryClient } from '@tanstack/react-query'
import type { InventoryItem } from '@/bindings/InventoryItem'
import { call, errorMessage } from '@/lib/api'
import { type Selection, sellChanges } from './model'

export function useAddToSell(items: InventoryItem[]) {
  const client = useQueryClient()
  return useMutation({
    mutationFn: async (selection: Selection) => {
      const result = { done: [] as string[], added: 0, skipped: 0, failed: 0, reason: '' }
      for (const change of sellChanges(items, selection, await call('list_entries'))) {
        try {
          if (change.update) await call('update_entry', { entry: change.update })
          if (change.create) await call('add_entry', { entry: change.create })
          result.added += change.added
          result.skipped += change.skipped
          result.done.push(...change.assetIds)
        } catch (error) {
          result.failed += change.added
          result.reason = errorMessage(error)
        }
      }
      return result
    },
    onSettled: () =>
      Promise.all(['entries', 'plan'].map((key) => client.invalidateQueries({ queryKey: [key] }))),
  })
}
