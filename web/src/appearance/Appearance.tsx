import { privateScene, useArtwork } from './personalArt'
import {
  createContext,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from 'react'
import { Art, Panorama } from './Scenes'
import { scenes, type Scene } from './palettes'
import './appearance.css'

const Context = createContext({
  scene: scenes[0] as Scene,
  motion: true,
  setBrowsing: (() => {}) as (open: boolean) => void,
  urls: {} as Record<string, string | undefined>,
  choose: (() => {}) as (scene: Scene) => void,
  toggle: () => {},
})

export function Appearance({
  children,
  owner,
}: {
  children: ReactNode
  owner: string
}) {
  const prefix = 'pl-' + owner + '-'
  const [browsing, setBrowsing] = useState(false)
  const [scene, setScene] = useState<Scene>(
    () =>
      scenes.find((s) => s[0] === localStorage.getItem(prefix + 'scene')) ??
      scenes[0],
  )
  const [motion, setMotion] = useState(
    () => localStorage.getItem(prefix + 'motion') !== 'off',
  )
  const [id, , , h, s, l] = scene
  const urls = useArtwork(owner, id, browsing)
  function choose(next: Scene) {
    setScene(next)
    localStorage.setItem(prefix + 'scene', next[0])
  }
  function toggle() {
    localStorage.setItem(prefix + 'motion', motion ? 'off' : 'on')
    setMotion(!motion)
  }
  return (
    <Context.Provider
      value={{ scene, motion, choose, toggle, urls, setBrowsing }}
    >
      {id !== 'classic' && (
        <style>{`
 html:root{--brand:${h} ${s}% ${l}%;--background:${h} 34% 97%;--accent:${h} 48% 94%;--secondary-container:${h} 52% 93%;--on-secondary-container:var(--brand);--primary-container:${h} ${s}% ${l - 6}%;--on-primary-container:0 0% 100%}
 html:root.dark{--brand:${h} 78% 78%;--background:${h} 25% 9%;--card:${h} 19% 13%;--accent:${h} 21% 20%;--secondary-container:${h} 32% 22%;--primary-container:${h} 50% 29%}
 `}</style>
      )}
      {children}
    </Context.Provider>
  )
}

export function ScenePicker() {
  const { scene, motion, choose, toggle, urls, setBrowsing } =
    useContext(Context)
  useEffect(() => {
    setBrowsing(true)
    return () => setBrowsing(false)
  }, [setBrowsing])
  return (
    <div className="pl-picker">
      <h4>Color & scenery</h4>
      <div className="pl-grid" role="group" aria-label="Color and scenery">
        {scenes
          .filter((s) => !privateScene(s[0]) || urls[s[0]])
          .map((s) => (
            <button
              key={s[0]}
              type="button"
              aria-pressed={scene === s}
              onClick={() => choose(s)}
            >
              <span className="pl-thumb">
                {s[0] === 'classic' ? (
                  <span className="pl-classic">PL</span>
                ) : (
                  <Art scene={s} artwork={urls[s[0]]} />
                )}
              </span>
              <strong>{s[1]}</strong>
              <small>{s[2]}</small>
            </button>
          ))}
      </div>
      <label>
        <input type="checkbox" checked={motion} onChange={toggle} /> Animate the
        scenery
      </label>
      <small>
        Saved on this device. Reduced motion settings take priority.
      </small>
    </div>
  )
}

export function Greeting({ children }: { children: ReactNode }) {
  const { scene, motion, urls } = useContext(Context)
  if (scene[0] === 'classic')
    return (
      <div className="flex flex-wrap items-center justify-between">
        {children}
      </div>
    )
  return (
    <div className={'pl-banner' + (motion ? ' pl-moving' : '')}>
      <div>{children}</div>
      <div className="pl-art">
        {!urls[scene[0]] && <Panorama scene={scene} />}
        <Art scene={scene} artwork={urls[scene[0]]} />
      </div>
    </div>
  )
}

export function PageBanner({ title }: { title: string }) {
  const { scene } = useContext(Context)
  if (scene[0] === 'classic') return null
  return (
    <div className="mb-3">
      <Greeting>
        <h1>{title}</h1>
        <p>{scene[1]} · PocketLens</p>
      </Greeting>
    </div>
  )
}
