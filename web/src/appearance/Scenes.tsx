import { AnimeArt } from './AnimeArt'
import { useId } from 'react'

import type { Scene } from './palettes'
const list = (n: number) => Array.from({ length: n }, (_, i) => i)

function Crown({
  money,
  dark,
  mid,
  light,
}: {
  money: boolean
  dark: string
  mid: string
  light: string
}) {
  return (
    <g>
      <path
        fill={dark}
        d="M185 153Q207 133 208 98L151 57L208 88L199 19L218 76L267 33L222 89Q218 142 243 153Z"
      />
      {[
        [157, 67, 31],
        [183, 36, 34],
        [218, 24, 35],
        [253, 45, 35],
        [270, 73, 29],
        [225, 60, 33],
        [180, 76, 26],
      ].map(([x, y, r], i) => (
        <g key={i} transform={`translate(${x} ${y})`}>
          <circle r={r} fill={money ? mid : light} />
          {list(11).map((j) => (
            <g
              key={j}
              transform={`rotate(${j * 137 + i * 23}) translate(0 ${(((j % 4) + 1) * r) / 4})`}
            >
              {money ? (
                <path
                  d="M0 0Q-18 -10 0 -24Q16 -11 0 0"
                  fill={['#b6d88e', dark, '#268b63'][j % 3]}
                />
              ) : (
                <g fill={[mid, '#fff4ef', '#ffabc0'][j % 3]}>
                  {list(5).map((k) => (
                    <ellipse
                      key={k}
                      rx="4"
                      ry="6"
                      cy="-5"
                      transform={`rotate(${72 * k})`}
                    />
                  ))}
                  <circle r="2" fill="#dc8057" />
                </g>
              )}
            </g>
          ))}
          {money && (
            <g fill={light} stroke="#a76816" strokeWidth="1.3">
              <circle r="11" />
              <circle r="8" stroke="#fff1a3" />
              <path
                strokeWidth="2"
                d="M0 -5V5M-3 -3H1Q6 -1 1 0H-1Q-6 1 -1 3H3"
              />
            </g>
          )}
        </g>
      ))}
    </g>
  )
}

// Extend the landscape without stretching the foreground figures or picker thumbnails.
export function Panorama({ scene }: { scene: Scene }) {
  const [id, , , , , , dark, mid, light] = scene
  const uid = useId()
  const day = ['tree', 'bloom', 'snow', 'heart', 'harvest'].includes(id)
  const sunset = id === 'wind' || id === 'gust'
  const blue = id === 'azure' || id === 'koi'
  const top = day ? (id === 'tree' ? '#d4efda' : light) : blue ? '#226ccd' : id === 'wind' ? mid : dark
  const bottom = day ? '#fff9ee' : blue ? '#bfefff' : sunset ? light : mid
  return (
    <svg className="pl-panorama" viewBox="0 0 700 148" preserveAspectRatio="none" aria-hidden="true">
      <defs>
        <linearGradient id={uid} x2="0" y2="1">
          <stop stopColor={top} />
          <stop offset="1" stopColor={bottom} />
        </linearGradient>
      </defs>
      <path d="M0 0H700V148H0Z" fill={`url(#${uid})`} />
      {list(32).map(i => (
        <circle key={i} cx={i * 71 % 590} cy={i * i * 17 % 110}
          r={i % 5 ? 1 : 2} fill="white" opacity=".65" />
      ))}
      <path d="M0 110L90 74L163 103L266 48L360 90L445 66L560 103L700 59V148H0Z"
        fill={blue ? 'white' : day ? mid : dark} opacity=".28" />
      <path d="M0 114Q102 74 236 114T465 99T700 128V148H0Z"
        fill={blue ? 'white' : day ? mid : dark} opacity=".54" />
      <path d="M0 139Q98 158 204 126T435 136T700 114V148H0Z"
        fill={blue ? 'white' : dark} opacity=".78" />
    </svg>
  )
}

export function Art({ scene, artwork }: { scene: Scene; artwork?: string }) {
  const [id, , , , , , dark, mid, light] = scene
  const uid = useId()
  if (artwork) return <Poster src={artwork} glass={id === 'gojo'} />
  const show = (...keys: string[]) => keys.includes(id)
  if (show('azure', 'gust')) return <Sky scene={scene} />
  if (scene[2].startsWith('Anime')) return <AnimeArt scene={scene} />
  const night = show('newyear', 'july', 'moon', 'pine')
  const sky = night ? dark : show('tree') ? '#d4efda' : light
  return (
    <svg
      viewBox="0 0 340 160"
      aria-hidden="true"
      style={{ height: '100%', width: '100%', display: 'block' }}
      preserveAspectRatio="xMaxYMid slice"
    >
      <defs>
        <linearGradient id={uid} x2="0" y2="1">
          <stop stopColor={sky} />
          <stop
            offset="1"
            stopColor={night ? (id === 'july' ? '#4064ad' : mid) : '#fff9ee'}
          />
        </linearGradient>
      </defs>
      <path fill={`url(#${uid})`} d="M0 0H340V160H0Z" />
      {night &&
        list(36).map((i) => (
          <circle
            key={i}
            cx={(i * 71) % 340}
            cy={(i * i * 17) % 112}
            r={i % 3 === 0 ? 1.4 : 0.7}
            fill="white"
          />
        ))}
      {!show('july', 'newyear') && (
        <circle
          cx={id === 'moon' ? 242 : 115}
          cy="54"
          r={id === 'moon' ? 39 : 26}
          fill={night ? '#fff2bd' : '#fffcf0'}
        />
      )}
      <path
        d="M0 124L53 93L88 107L153 56L224 108L263 78L340 101V160H0Z"
        fill={night ? dark : mid}
        opacity=".42"
      />
      <path
        d="M0 130Q76 86 190 123T340 96V160H0Z"
        fill={id === 'snow' ? '#fff' : mid}
      />
      <path d="M0 148Q85 162 184 124T340 127V160H0Z" fill={dark} />
      {show('tree', 'bloom') && (
        <Crown money={id === 'tree'} {...{ dark, mid, light }} />
      )}
      {show('snow', 'pine') &&
        [85, 141, 279, 316, 174, 245, 209].map((x, i) => (
          <g
            key={x}
            transform={`translate(${x} ${i < 4 ? 132 : 151}) scale(${[0.4, 0.6, 0.8, 0.5, 0.55, 0.7, 1.08][i]})`}
          >
            <path
              fill={i < 4 ? dark : mid}
              stroke={dark}
              d="M0 -124L-27 -77H-18L-40 -38H-28L-51 -4H51L28 -38H40L18 -77H27Z"
            />
            {[-124, -88, -51].map((y, k) => (
              <path
                key={y}
                transform={`translate(0 ${y}) scale(${1 + k * 0.42})`}
                d="M0 0L-22 37L-8 31L0 36L8 31L22 37Z"
                fill={id === 'snow' ? '#fff' : '#4db096'}
              />
            ))}
            {id === 'pine' && i === 6 && (
              <>
                {list(16).map((j) => (
                  <circle
                    key={j}
                    cx={Math.sin(j * 12.1) * (j * 1.8 + 5)}
                    cy={-90 + j * 5}
                    r="3"
                    fill={j % 2 ? light : '#ff7360'}
                  />
                ))}
                <path
                  fill={light}
                  d="M0 -140L4 -130L15 -130L6 -122L10 -111L0 -118L-10 -111L-6 -122L-15 -130L-4 -130Z"
                />
              </>
            )}
          </g>
        ))}
      {show('newyear', 'july') && (
        <>
          {list(24).map((i) => (
            <g
              key={i}
              transform={`translate(${i * 15} ${143 - ((i * 31) % 42)})`}
              fill={dark}
            >
              <rect width="17" height="65" />
              <rect x="5" y="-5" width="6" height="8" />
              <path stroke={light} d="M4 7h3m4 0h3M4 14h3M4 21h3m4 0h3" />
            </g>
          ))}
          {[
            [125, 67, 30],
            [213, 48, 48],
            [300, 78, 29],
          ].map(([x, y, r], i) => (
            <g
              key={x}
              transform={`translate(${x} ${y})`}
              stroke={i === 1 ? light : id === 'july' ? mid : '#ffc1f1'}
              strokeLinecap="round"
            >
              {list(24).map((j) => (
                <path
                  key={j}
                  transform={`rotate(${j * 15}) scale(${j % 2 ? 0.7 : 1})`}
                  d={`M0 9V${r - 8}M0 ${r - 3}v1`}
                  strokeWidth="2.4"
                />
              ))}
            </g>
          ))}
        </>
      )}
      {id === 'heart' &&
        [
          [125, 77, 0.53],
          [207, 49, 1],
          [278, 72, 0.72],
        ].map(([x, y, s], i) => (
          <g key={x} transform={`translate(${x} ${y}) scale(${s})`}>
            <path stroke={dark} fill="none" d="M0 40q-20 24 0 54t0 60" />
            <path
              fill={i === 0 ? dark : i === 1 ? mid : '#ff867f'}
              d="M0 42C-86 -15 -28 -50 0 -21C28 -50 86 -15 0 42"
            />
            <path
              stroke="white"
              strokeWidth="5"
              fill="none"
              strokeLinecap="round"
              d="M-31 -9q0 -9 11 -11"
            />
          </g>
        ))}
      {show('moon', 'harvest') &&
        [
          [164, 136, 0.64],
          [214, 121, 1],
          [275, 139, 0.7],
        ].map(([x, y, s]) => (
          <g key={x} transform={`translate(${x} ${y}) scale(${s})`}>
            <path
              d="M-4 -25q3 -17 13 -18"
              stroke="#536432"
              fill="none"
              strokeWidth="8"
            />
            {[-18, 18, 0].map((a) => (
              <ellipse
                key={a}
                cx={a}
                rx="23"
                ry="31"
                fill={a ? '#ea6926' : light}
                stroke="#c64b1e"
              />
            ))}
            {id === 'moon' && (
              <path
                fill={dark}
                d="M-23 -3l10 -12 7 12Zm46 0l-10 -12 -7 12ZM-22 6Q0 34 22 6L7 10V15H0V10Z"
              />
            )}
          </g>
        ))}
      {show('snow', 'pine', 'bloom', 'harvest', 'newyear', 'july') &&
        list(24).map((i) => (
          <g
            key={i}
            transform={`translate(${(i * 83) % 343} ${(i * 53) % 144})`}
          >
            <g className="pl-flake" style={{ animationDelay: `-${i * 0.73}s` }}>
              {id === 'harvest' ? (
                <path
                  fill={i % 2 ? dark : mid}
                  transform={`rotate(${i * 31})`}
                  d="M0 -10L3 -4L6 -6L5 0L10 -1L4 6L0 5V10H-1V5L-5 6L-10 -1L-5 0L-6 -6L-3 -4Z"
                />
              ) : (
                <ellipse
                  rx={id === 'bloom' ? 5 : 2}
                  ry={show('july', 'newyear') ? 4 : 2}
                  transform={`rotate(${i * 39})`}
                  fill={id === 'bloom' ? mid : night ? light : 'white'}
                />
              )}
            </g>
          </g>
        ))}
    </svg>
  )
}

function Sky({ scene }: { scene: Scene }) {
  const [id, , , , , , dark, mid, light] = scene
  const key = useId()
  const blue = id === 'azure'
  return (
    <svg
      viewBox="0 0 340 160"
      aria-hidden="true"
      style={{ height: '100%', width: '100%', display: 'block' }}
      preserveAspectRatio="xMaxYMid slice"
    >
      <defs>
        <linearGradient id={key} x2="0" y2="1">
          <stop stopColor={blue ? '#1757c7' : dark} />
          <stop offset=".63" stopColor={blue ? '#55cafe' : mid} />
          <stop offset="1" stopColor={light} />
        </linearGradient>
      </defs>
      <path d="M0 0H340V160H0Z" fill={`url(#${key})`} />
      {[61, 44, 33].map((r, i) => (
        <circle
          key={r}
          cx="231"
          cy="65"
          r={r}
          fill={light}
          opacity={[0.1, 0.2, 1][i]}
        />
      ))}
      {blue ? (
        <>
          {[0, 1, 2].map((i) => (
            <g
              key={i}
              transform={`translate(${[75, 310, 143][i]} ${[70, 102, 144][i]}) scale(${[0.82, 0.93, 1.18][i]})`}
            >
              <g className="pl-cloud" style={{ animationDelay: -6 * i + 's' }}>
                <path
                  fill="#c5edff"
                  d="M-132 18Q-121 -10 -87 -7Q-82 -38 -53 -31Q-22 -97 22 -47Q43 -46 47 -24Q79 -33 87 -9Q107 -12 136 14Z"
                />
                <path
                  fill="#fff"
                  d="M-87 -6Q-82 -38 -53 -31Q-22 -97 22 -47Q42 -46 47 -24Q79 -33 87 -9Q65 -24 36 -9Q26 -36 8 -26Q-27 -47 -44 -13Q-63 -22 -87 -6"
                />
                <path d="M-42 4H94L40 10Z" fill="#9ad7ff" />
              </g>
            </g>
          ))}
          <path
            fill="white"
            opacity=".35"
            d="M245 0L115 160H74L235 0ZM254 0L146 160H133Z"
          />
        </>
      ) : (
        <>
          <path
            fill="#693b59"
            d="M0 108L79 68L149 120L215 96L283 115L340 74V160H0Z"
          />
          <path fill={dark} d="M0 126Q90 97 157 128T340 99V160H0Z" />
          {list(18).map((i) => (
            <g
              key={i}
              transform={`translate(${(i * 89) % 340} ${(i * 41) % 153}) rotate(${i % 2 ? 12 : -9})`}
            >
              <g
                className="pl-gust"
                style={{ animationDelay: -i * 0.86 + 's' }}
              >
                <g
                  transform={`rotate(${i * 83}) scale(${0.5 + (i % 4) * 0.24})`}
                >
                  <path
                    fill={['#ffa234', '#f14918', '#ffda75'][i % 3]}
                    d="M-11 4Q-7 -8 12 -5Q6 8 -11 4"
                  />
                  <path fill="none" stroke="#a33517" d="M-13 6L7 -3" />
                </g>
              </g>
            </g>
          ))}
        </>
      )}
      {list(13).map((i) => (
        <g
          key={i}
          transform={`translate(${(i * 71) % 340} ${10 + ((i * 43) % 130)})`}
        >
          <path
            className="pl-flake"
            style={{ animationDelay: -0.72 * i + 's' }}
            fill="white"
            d={
              blue
                ? 'M0 -5L1 -1L4 0L1 1L0 5L-1 1L-4 0L-1 -1Z'
                : 'M-10 1L14 -2L0 1Z'
            }
          />
        </g>
      ))}
    </svg>
  )
}

function Poster({ src, glass }: { src: string; glass: boolean }) {
  const points = glass
    ? [
        [16, 35],
        [79, 22],
        [91, 68],
        [35, 81],
        [69, 74],
        [54, 16],
        [88, 40],
        [26, 53],
      ]
    : [
        [30, 26],
        [76, 24],
        [90, 50],
        [28, 76],
        [70, 88],
        [63, 12],
        [95, 82],
        [41, 57],
      ]
  return (
    <span
      className={glass ? 'pl-poster pl-glass' : 'pl-poster pl-village'}
      aria-hidden="true"
    >
      <img src={src} alt="" />
      {points.map(([x, y], i) => (
        <svg
          key={i}
          viewBox="-16 -16 32 32"
          style={{
            left: x + '%',
            top: y + '%',
            width: (glass ? 18 + (i % 3) * 8 : 13 + (i % 3) * 4) + 'px',
            animationDelay: -i * 1.37 + 's',
            animationDuration: (glass ? 3 + (i % 3) : 5 + (i % 4)) + 's',
          }}
        >
          {glass ? (
            <>
              <circle r="5" fill="#acffff" opacity=".55" />
              <path
                fill="white"
                d="M0 -16L1.5 -2L15 0L1.5 1.5L0 16L-1.5 1.5L-16 0L-1.5 -2Z"
              />
            </>
          ) : (
            <g transform={`rotate(${i * 43})`}>
              <path
                fill={['#8cbb2e', '#559721', '#d1dc49'][i % 3]}
                stroke="#375819"
                d="M-12 6Q-12 -9 13 -8Q9 10 -12 6Z"
              />
              <path
                fill="none"
                stroke="#365920"
                d="M-15 9Q-3 -2 10 -6M-5 2L-4 -4M2 -2L8 0"
              />
            </g>
          )}
        </svg>
      ))}
    </span>
  )
}
