import { useEffect, useState } from 'react'
import { supabase } from '@/lib/supabase'

export const privateScene = (key: string) => key === 'gojo' || key === 'naruto'

// Appearance is keyed by signed-in user. Revoke all blob URLs on logout.
function usePoster(owner: string, name: string, needed: boolean) {
  const [url, setUrl] = useState<string>()
  useEffect(() => {
    if (!owner || !needed) return
    let disposed = false
    let created: string | undefined
    supabase.storage
      .from('pocketlens-themes')
      .download(owner + '/' + name + '.jpg')
      .then(({ data }) => {
        if (disposed || !data || data.type !== 'image/jpeg') return
        created = URL.createObjectURL(data)
        setUrl(created)
      })
      .catch(() => {
        /* Keep the color palette available offline. */
      })
    return () => {
      disposed = true
      if (created) URL.revokeObjectURL(created)
      setUrl(undefined)
    }
  }, [owner, name, needed])
  return url
}

export function useArtwork(
  owner: string,
  key: string,
  browsing: boolean,
): Record<string, string | undefined> {
  const gojo = usePoster(owner, 'gojo', browsing || key === 'gojo')
  const naruto = usePoster(owner, 'naruto', browsing || key === 'naruto')
  return { gojo, naruto }
}
