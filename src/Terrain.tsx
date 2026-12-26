import { memo } from 'react'
import { motion, useReducedMotion } from 'motion/react'

// Two families of contours. The rising line is decorative, not a score.
const ribbon = Array.from({ length: 48 }, (_, i) => {
  const f = i / 47
  return (
    'M 0 ' +
    (226 + f * 96) +
    ' C 80 ' +
    (215 - f * 14) +
    ' 130 ' +
    (124 + f * 198) +
    ' 214 ' +
    (145 + f * 123) +
    ' S 341 ' +
    (13 + f * 210) +
    ' 463 ' +
    (90 + f * 152)
  )
})
const front = Array.from(
  { length: 40 },
  (_, i) =>
    'M 50 ' +
    (207 + i * 4) +
    ' C 170 ' +
    (278 - i * 0.5) +
    ' 210 ' +
    (121 + i * 4) +
    ' 291 ' +
    (146 + i * 2.8) +
    ' S 417 ' +
    (152 + i * 1.8) +
    ' 460 ' +
    (105 + i * 3.7),
)
const path = 'M 49 237 C 135 204 112 157 180 158 S 246 172 275 128 S 298 70 372 72'
export const Terrain = memo(function Terrain() {
  const reduced = useReducedMotion()
  return (
    <svg viewBox="0 0 440 238" className="terrain" aria-hidden="true" preserveAspectRatio="none">
      <defs>
        <linearGradient id="wave">
          <stop stopColor="#867dfa" stopOpacity="0" />
          <stop offset=".47" stopColor="#9787ff" />
          <stop offset="1" stopColor="#d1adff" />
        </linearGradient>
        <linearGradient id="slope" x1=".45" y1="0" x2=".45" y2="1">
          <stop stopColor="#a58dfa" stopOpacity=".65" />
          <stop offset="1" stopColor="#663bec" stopOpacity=".02" />
        </linearGradient>
        <linearGradient id="front">
          <stop stopColor="#7060ff" stopOpacity="0" />
          <stop offset=".5" stopColor="#7865f7" />
          <stop offset="1" stopColor="#a591fe" />
        </linearGradient>
        <linearGradient id="route">
          <stop stopColor="#bbaaff" stopOpacity="0" />
          <stop offset=".5" stopColor="#dbd1ff" />
          <stop offset="1" stopColor="#fff" />
        </linearGradient>
      </defs>
      {Array.from({ length: 74 }, (_, i) => (
        <circle
          cx={50 + ((i * 79 + i * i * 13) % 389)}
          cy={6 + ((i * 41 + i * i * 7) % 181)}
          r={i % 7 === 0 ? 1.2 : 0.7}
          key={i}
          fill="#eee6ff"
          opacity={0.15 + (i % 8) * 0.09}
        />
      ))}
      {[
        [163, 83],
        [241, 37],
        [405, 29],
        [315, 174],
        [101, 132],
      ].map(([x, y]) => (
        <path key={x} fill="#e6dcff" d={'M' + x + ' ' + y + 'l1 4 3.5 1-3.5 1-1 4-1-4-3.5-1 3.5-1z'} />
      ))}
      <path d={ribbon[0] + ' V260 H0Z'} fill="url(#slope)" opacity=".6" />
      <g stroke="url(#wave)" strokeWidth=".72" fill="none">
        {ribbon.map((d, i) => (
          <path key={i} d={d} opacity={0.8 - i * 0.014} />
        ))}
      </g>
      <path d={front[0] + ' V260 H0Z'} fill="#272050" opacity=".8" />
      <g stroke="url(#front)" strokeWidth=".8" fill="none">
        {front.map((d, i) => (
          <path key={i} d={d} opacity={0.74 - i * 0.016} />
        ))}
      </g>
      <motion.path
        d={path}
        initial={reduced ? false : { pathLength: 0.3 }}
        animate={{ pathLength: 1 }}
        transition={{ duration: 1.1, ease: 'easeOut' }}
        fill="none"
        strokeWidth="2.6"
        stroke="url(#route)"
      />
      {[
        [126, 183],
        [180, 158],
        [275, 128],
        [372, 72],
      ].map(([x, y], i) => (
        <g key={x} transform={'translate(' + x + ' ' + y + ')'}>
          <circle r={i === 3 ? 18 : 11} fill="#c9b8ff" opacity=".22" />
          <circle
            r={i === 3 ? 9 : 6}
            stroke="#f6f1ff"
            strokeWidth="2.5"
            fill={i === 3 ? '#fff' : '#9073f9'}
          />
        </g>
      ))}
      <path d="M372 67V31" stroke="#fff" strokeWidth="2" strokeLinecap="round" />
      <path d="M372 31c11-7 16 6 29 0l-4 8 4 7c-10 7-18-5-29 0z" fill="#ede7ff" />
    </svg>
  )
})
