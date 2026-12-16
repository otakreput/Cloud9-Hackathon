import type { Index, MapFile, PlayerFile, SliceKey, TeamFile } from './types'

export type Circuit = 'vct' | 'gc' | 'all'
export type Season = '2025' | '2026' | 'all'
export const sliceKey = (circuit: Circuit, season: Season): SliceKey => `${circuit}_${season}`

function cached<T>(path: (id: string) => string, missing?: T) {
  const requests = new Map<string, Promise<T>>()
  return (id = '') => {
    const previous = requests.get(id)
    if (previous) return previous
    const request = fetch('/data/' + path(encodeURIComponent(id)) + '.json')
      .then(response => {
        // Some static hosts serve the app's HTML fallback for absent JSON.
        if (missing !== undefined && (response.status === 404 || response.headers.get('content-type')?.includes('text/html'))) {
          return missing
        }
        if (!response.ok) throw new Error(`Could not load ${path(id)} (${response.status})`)
        return response.json() as Promise<T>
      })
      .catch(error => {
        requests.delete(id)
        throw error
      })
    requests.set(id, request)
    return request
  }
}

export const loadIndex = cached<Index>(() => 'index')
export const loadMap = cached<MapFile>(id => 'maps/' + id)
export const loadTeam = cached<TeamFile | null>(id => 'teams/' + id, null)
export const loadPlayer = cached<PlayerFile>(id => 'players/' + id)
