import { useQueryClient } from '@tanstack/react-query'
import { type ConnectionStatus, setConnection, usePlatform } from '@/lib/platform'

export function useEntered(onConnected?: () => void) {
  const client = useQueryClient()
  const { desktop } = usePlatform()
  return (status: ConnectionStatus) => {
    if (desktop) return
    void client.resetQueries()
    setConnection({ ...status, online: true })
    onConnected?.()
  }
}
