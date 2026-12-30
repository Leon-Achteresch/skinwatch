import { type QueryClient, useQuery } from '@tanstack/react-query'
import { call } from '@/lib/api'
import { worldFile } from './replay/world/name'

export interface MapPlace {
  x: number
  y: number
  scale: number
  below: number | null
}

const NAMES: Record<string, string> = {
  de_ancient: 'Ancient',
  de_ancient_night: 'Ancient Nacht',
  de_anubis: 'Anubis',
  de_cache: 'Cache',
  de_dust2: 'Dust II',
  de_inferno: 'Inferno',
  de_mirage: 'Mirage',
  de_nuke: 'Nuke',
  de_overpass: 'Overpass',
  de_train: 'Train',
  de_vertigo: 'Vertigo',
  cs_office: 'Office',
  cs_italy: 'Italy',
}
export const RADAR_SIZE = 1024
const FOREVER = { staleTime: Infinity, gcTime: Infinity, retry: false } as const

export const mapName = (map: string) => {
  const bare = map.replace(/^[a-z]+_/, '')
  return NAMES[map] ?? bare.charAt(0).toUpperCase() + bare.slice(1).replaceAll('_', ' ')
}

export const viewerPage = async () => new URL((await call('viewer_link')).url, location.href).href

async function load(file: string): Promise<Response> {
  const response = await fetch(new URL(`maps/${file}`, await viewerPage()))
  if (!response.ok) throw new Error(file)
  return response
}

const asDataUrl = (blob: Blob) =>
  new Promise<string>((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(reader.result as string)
    reader.onerror = () => reject(reader.error)
    reader.readAsDataURL(blob)
  })

export const loadWalls = async (map: string) => (await load(`${map}.mesh`)).arrayBuffer()
export const loadWorld = async (map: string): Promise<ArrayBuffer | null> => load(worldFile(map)).then((answer) => answer.arrayBuffer(), () => null)
const loadPicture = async (name: string) => asDataUrl(await (await load(`${name}.webp`)).blob())

export const useMapPlaces = () =>
  useQuery({ queryKey: ['map-places'], queryFn: async () => (await (await load('maps.json')).json()) as Record<string, MapPlace>, ...FOREVER })
export const useMapPlace = (map: string) => useMapPlaces().data?.[map]
export const useMapPicture = (name: string) => useQuery({ queryKey: ['map-picture', name], queryFn: () => loadPicture(name), ...FOREVER })
const wallsOf = (map: string) => ({ queryKey: ['map-walls', map], queryFn: () => loadWalls(map), ...FOREVER, gcTime: 60_000 })
const worldOf = (map: string) => ({ queryKey: ['map-world', map], queryFn: () => loadWorld(map), ...FOREVER, gcTime: 60_000 })
export const useWalls = (map: string) => useQuery(wallsOf(map))
export const useWorld = (map: string) => useQuery(worldOf(map))
export const fetchMap = (client: QueryClient, map: string) => Promise.all([client.prefetchQuery(wallsOf(map)), client.prefetchQuery(worldOf(map))])

export const onRadar = ({ x, y, scale }: MapPlace, [atX, atY]: readonly number[]) => ({
  left: (atX! - x) / scale / RADAR_SIZE,
  top: (y - atY!) / scale / RADAR_SIZE,
})
