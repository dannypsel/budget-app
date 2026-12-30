import { useId } from 'react'
import type { Scene } from './palettes'

const range = (n: number) => Array.from({ length: n }, (_, i) => i)

function Rooftops() {
  return (
    <>
      {[
        [32, 108, 0.7],
        [90, 95, 0.86],
        [311, 103, 0.76],
        [280, 125, 0.52],
      ].map(([x, y, s]) => (
        <g key={x} transform={`translate(${x} ${y}) scale(${s})`}>
          <path
            d="M-15 65V-6H15V65M0 0V-65"
            stroke="currentColor"
            strokeWidth="2"
          />
          {range(3).map((i) => (
            <g
              key={i}
              transform={`translate(0 ${i * 21 - 31}) scale(${0.78 + i * 0.16})`}
            >
              <path d="M-38 0Q-20 3 0 -20Q20 3 38 0L27 6H-27Z" />
              <path d="M-9 10h3m4 0h3m4 0h3" stroke="#ffbc61" strokeWidth="5" />
            </g>
          ))}
        </g>
      ))}
      <path d="M0 137L100 122L140 140L213 108L294 138L340 125V160H0" />
      <path stroke="#ff8d4e" fill="none" d="M132 143L213 110L310 145" />
    </>
  )
}

function Ninja() {
  return (
    <g>
      <Rooftops />
      <path d="M213 55Q204 47 210 39L207 34L216 36L226 32L224 39L229 43L225 50L223 56L232 65L252 71L265 67L257 76L231 74L221 69L223 76L246 83L239 105L246 112L232 108L234 90L215 88L204 97L182 106L175 119L171 105L191 91L201 77L202 66L188 78L174 75L190 71L202 57Z" />
      <path d="M218 46L225 44L221 47Z" fill="#fff6c1" />
      <path d="M190 53L244 105" stroke="currentColor" strokeWidth="4" />
      <path
        d="M206 57Q185 66 161 41T106 40Q135 25 159 50T211 61"
        fill="#ae2135"
      />
      <path
        d="M225 53Q208 53 187 44T142 44Q129 47 106 34Q124 56 140 53Q165 47 183 53T223 61Z"
        fill="#e73427"
      />
      <path d="M183 49L210 57L222 56" stroke="#ffb839" fill="none" />
      {range(4).map((i) => (
        <path
          key={i}
          className="an-wind"
          d={`M${15 + i * 25} ${52 + i * 18}q46 -10 80 -3`}
          fill="none"
          stroke="#ffedb7"
          strokeDasharray="40 95"
          style={{ animationDelay: -i + 's' }}
        />
      ))}
    </g>
  )
}

function Rift() {
  return (
    <g transform="translate(218 76)">
      <circle r="64" fill="#150931" stroke="#c595ff" strokeWidth="2" />
      <circle r="59" fill="none" stroke="#7e47f6" strokeWidth="4" />
      <g className="an-spin">
        {range(12).map((i) => (
          <g key={i} transform={`rotate(${30 * i})`}>
            <path
              d="M0 -55L6 -67L0 -78L-6 -67Z"
              fill="#281761"
              stroke="#98f8ff"
            />
            <path d="M9 -60L20 -57M0 -65V-71" stroke="white" strokeWidth="2" />
          </g>
        ))}
      </g>
      <g className="an-counter">
        {range(6).map((i) => (
          <path
            key={i}
            transform={`rotate(${60 * i})`}
            d="M-41 23L0 -48L41 23Z"
            fill="none"
            stroke="#a456ff"
          />
        ))}
      </g>
      <path
        d="M-160 10L-91 18L-103 7L-55 15L-40 8L-80 4L-76 -2ZM132 -26L65 -9L77 -20L32 -4L84 -11L77 -7Z"
        fill="#8bfaff"
        className="an-pulse"
      />
      <path
        d="M-94 84Q-55 67 -31 29L-56 31L-68 23L-50 24L-23 10L-19 -2L-26 -6L-16 -7L-7 -18L-11 -28L0 -24L12 -29L8 -17L14 -6L22 -3L17 6L35 13L47 6L61 1L54 14L32 27L19 23L56 84Z"
        stroke="#cf94ff"
        strokeWidth="1.4"
      />
      <path fill="#7affff" d="M-9 -13L-1 -9L-5 -9ZM9 -13L1 -9L5 -9Z" />
      <path
        fill="#5825b9"
        d="M-63 76L-13 18L-20 55L-6 45L-13 77ZM11 16L38 71L18 52Z"
      />
      <circle
        cx="54"
        cy="-6"
        r="7"
        fill="#fff"
        stroke="#70faff"
        strokeWidth="4"
        className="an-pulse"
      />
    </g>
  )
}

function Shrine() {
  return (
    <>
      <path
        d="M113 39Q191 51 291 33L287 42Q206 60 118 49ZM124 59L280 51L280 58L124 67Z"
        fill="#fa6243"
      />
      <path
        d="M145 46L156 46L149 150L139 150ZM249 43H260L270 150H259ZM195 46H209V62H195Z"
        fill="#c23338"
      />
      <path d="M94 158L157 127L304 124L340 151V160Z" />
      <g transform="translate(210 100)">
        <path
          className="an-tail"
          fill="#76dfeb"
          d="M3 25Q-56 40 -57 2Q-55 -18 -70 -18Q-38 -22 -32 0Q-28 9 -10 6Z"
        />
        <path
          d="M-21 25Q-20 13 -12 3L-27 -8L-21 -13L-24 -35L-7 -24L6 -23L22 -37L20 -14L26 -9L12 4L20 25Z"
          fill="#fff8df"
        />
        <path
          fill="#d84240"
          d="M-20 -28L-18 -16L-11 -19ZM18 -29L16 -17L10 -19ZM-19 -10L-5 -6L-12 -5ZM18 -10L5 -6L12 -5ZM-13 4Q0 11 13 4V10Q0 16 -13 10Z"
        />
        <path d="M-3 -3H3L0 0Z" />
        <circle cy="14" r="4" fill="#ffbf46" />
      </g>
    </>
  )
}

function Train() {
  return (
    <>
      {range(33).map((i) => (
        <g key={i} transform={`translate(${i * 11} ${43 + ((i * 37) % 67)})`}>
          <path d="M0 90V0H12V90M6 1V-16" stroke="#211444" />
          <path
            stroke={i % 2 ? '#6cf8ff' : '#ff648f'}
            strokeDasharray="4 5"
            strokeWidth="4"
            d="M5 5v48"
          />
        </g>
      ))}
      <path d="M0 131H340V139H0ZM64 138H78V160H64ZM250 138H264V160H250Z" />
      <g className="an-train">
        {range(6).map((i) => (
          <g key={i} transform={`translate(${i * 100 - 110} 97)`}>
            <rect width="98" height="32" rx="5" fill="#5d50ac" />
            <path stroke="#fd70b7" d="M0 24H98" strokeWidth="3" />
            {range(7).map((j) => (
              <rect
                key={j}
                x={4 + j * 13}
                y="5"
                width="10"
                height="13"
                rx="1"
                fill={j === 4 ? '#65edf8' : '#fff0ba'}
              />
            ))}
          </g>
        ))}
      </g>
      <path
        d="M0 20Q144 117 340 34M0 26Q180 141 340 42M295 0V160M280 16H313"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
      />
      <path
        d="M295 15H270L259 25"
        fill="none"
        stroke="currentColor"
        strokeWidth="4"
      />
      <circle cx="259" cy="25" r="4" fill="#fff4c1" />
    </>
  )
}

function Koi() {
  return (
    <>
      {range(9).map((i) => (
        <path
          key={i}
          transform={`translate(${i * 47 - 38} ${102 + ((i * 31) % 62)})`}
          d="M-65 35Q-74 -4 -35 0Q-16 -53 19 -13Q53 -20 52 8L80 33V64H-65Z"
          fill={i % 2 ? '#fff9ec' : '#d8f1ff'}
        />
      ))}
      <g className="an-float">
        <g transform="translate(218 71) rotate(-16)">
          <path
            d="M-39 3Q-83 8 -98 -39Q-72 -15 -60 -25L-42 -5Q-66 30 -99 24Q-78 12 -72 2Z"
            fill="#fff0c3"
          />
          <path
            d="M-56 0Q2 -43 48 -22Q88 3 41 14Q-4 30 -56 0Z"
            fill="#fffdf1"
            stroke="#2d779a"
          />
          <path
            d="M-45 -6Q-22 -22 -12 -9T3 0Q2 15 -19 13ZM19 -26Q47 -32 54 -17Q35 -2 21 -9Z"
            fill="#f45032"
          />
          <path d="M13 7Q-17 40 -41 31L-9 8Z" fill="#ffac4a" />
          <circle cx="48" cy="-3" r="4" />
          <circle cx="49" cy="-4" r="1.5" fill="white" />
          <path
            d="M65 1Q93 0 90 -19M62 6Q80 23 96 8"
            fill="none"
            stroke="#fff8ee"
            strokeWidth="2"
          />
        </g>
      </g>
    </>
  )
}

export function AnimeArt({ scene }: { scene: Scene }) {
  const [id, , , , , , dark, mid, light] = scene
  const uid = useId()
  return (
    <svg
      viewBox="0 0 340 160"
      aria-hidden="true"
      style={{ height: '100%', width: '100%', display: 'block', color: dark }}
      fill={dark}
      preserveAspectRatio="xMaxYMid slice"
    >
      <defs>
        <linearGradient id={uid} x2="0" y2="1">
          <stop
            stopColor={id === 'wind' ? mid : id === 'koi' ? '#2497d9' : dark}
          />
          <stop
            offset=".68"
            stopColor={['wind', 'koi'].includes(id) ? light : mid}
          />
          <stop offset="1" stopColor={dark} />
        </linearGradient>
      </defs>
      <path fill={`url(#${uid})`} d="M0 0H340V160H0Z" />
      {id !== 'rift' && (
        <>
          <circle cx="214" cy="69" r="61" fill={light} opacity=".21" />
          <circle cx="214" cy="69" r="51" fill={light} />
          <path
            d="M0 113L40 86L80 108L146 70L211 114L255 90L286 98L340 50V160H0"
            opacity=".42"
          />
        </>
      )}
      {id === 'rift' ? (
        <Rift />
      ) : id === 'wind' ? (
        <Ninja />
      ) : id === 'fox' ? (
        <Shrine />
      ) : id === 'rail' ? (
        <Train />
      ) : (
        <Koi />
      )}
      {range(24).map((i) => (
        <g key={i} transform={`translate(${(i * 83) % 340} ${(i * 47) % 150})`}>
          <path
            className="an-spark"
            style={{ animationDelay: -i * 0.63 + 's' }}
            fill={i % 2 ? light : 'white'}
            d={
              id === 'rail'
                ? 'M0 0l-4 13 1 0L1 0Z'
                : 'M0 -3L1 -1L4 0L1 1L0 3L-1 1L-4 0L-1 -1Z'
            }
          />
        </g>
      ))}
    </svg>
  )
}
