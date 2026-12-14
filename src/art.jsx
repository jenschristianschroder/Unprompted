import React, { memo, useEffect, useRef } from 'react'

// Small, seeded pen plotter. Each plate is drawn once at print resolution,
// then cached. No third-party images, tracking requests or model calls.
const cache = new Map()
const ink = '#222522',
  paper = '#fcf5df',
  red = '#c84830'
function plate(name) {
  if (cache.has(name)) return cache.get(name)
  const hero = name === 'Swallow',
    w = hero ? 600 : 520,
    h = hero ? 322 : 270
  const el = document.createElement('canvas')
  el.width = w * 2
  el.height = h * 2
  const g = el.getContext('2d', { willReadFrequently: true })
  g.scale(2, 2)
  let seed = 241
  const rand = () => (seed = (seed * 16807) % 2147483647) / 2147483647
  const around = (n) => (rand() - 0.5) * 2 * n
  const path = (d, c = ink, l = 0) => {
    const p = typeof d === 'string' ? new Path2D(d) : d
    if (l) {
      g.strokeStyle = c
      g.lineWidth = l
      g.stroke(p)
    } else {
      g.fillStyle = c
      g.fill(p)
    }
  }
  const rect = (x, y, a, b, c) => {
    g.fillStyle = c
    g.fillRect(x, y, a, b)
  }
  const disk = (x, y, r, c, l = 0) => {
    const p = new Path2D()
    p.arc(x, y, r, 0, 2 * Math.PI)
    path(p, c, l)
  }
  const line = (x, y, a, b, c, l = 1) => {
    const p = new Path2D()
    p.moveTo(x, y)
    p.lineTo(a, b)
    path(p, c, l)
  }
  const area = (clip, fn) => {
    g.save()
    g.clip(new Path2D(clip))
    fn()
    g.restore()
  }
  const move = (x, y, size, deg, fn) => {
    g.save()
    g.translate(x, y)
    g.scale(size, size)
    g.rotate((deg * Math.PI) / 180)
    fn()
    g.restore()
  }
  const flock = (x, y, s, c = ink) => {
    for (const [a, b, k, r] of [
      [0, 0, 1, 12],
      [54, -18, 0.69, -9],
      [96, 5, 0.82, -19],
      [140, -16, 0.52, 11],
      [64, 25, 0.39, 8],
    ])
      move(x + a * s, y + b * s, s * k, r, () =>
        path('M-20 -7Q-8 -7 0 -1 Q7 -9 19 -9 Q7 -5 1 2 L-1 2 Q-9 -5 -20 -7', c),
      )
  }
  // Long, tapered incisions in the surface of the block.
  const cut = (x, y, a, b, t, c, bow = 0) => {
    const p = new Path2D(),
      dx = b - y,
      dy = x - a,
      mag = Math.hypot(dx, dy) || 1
    p.moveTo(x, y)
    const curve = (amount) => [(x + a) / 2 + (dx / mag) * amount, (y + b) / 2 + (dy / mag) * amount]
    p.quadraticCurveTo(...curve(bow + t), a, b)
    p.quadraticCurveTo(...curve(bow - t), x, y)
    path(p, c)
  }
  function swallow() {
    // Far wing and the long fork of the tail
    const far =
      'M115 146 Q163 112 228 87 Q305 50 409 51 Q343 64 302 88 Q286 96 270 107 L254 113 L258 115 L239 123 L240 126 L227 130 L229 133 Q190 146 162 158Z'
    path(far)
    area(far, () => {
      for (let i = 0; i < 27; i++)
        cut(
          155 + rand() * 42,
          134 + i * 1.1,
          410 - i * 6,
          45 + i * 3,
          0.5 + rand() * 0.9,
          paper,
          18,
        )
    })
    const tail =
      'M189 158 Q238 158 288 180 Q351 197 483 174 Q442 199 344 205 L338 211 L325 213 L325 218 L314 220 Q371 255 407 292 Q319 231 263 220 Q206 210 171 184Z'
    path(tail)
    for (let i = 0; i < 18; i++)
      cut(
        238 + rand() * 32,
        178 + i * 1.9,
        312 + rand() * 43,
        196 + i * 1.8,
        0.3 + rand() * 0.7,
        paper,
        around(8),
      )
    cut(285, 190, 465, 181, 1.2, paper, -14)
    cut(294, 196, 434, 192, 0.65, paper, -6)
    cut(294, 222, 393, 279, 1, paper, 9)
    for (let i = 0; i < 4; i++)
      cut(305 - i * 3, 198 + i * 4, 322 - i * 4, 198 + i * 5, 4, paper, -1)
    // Torso, face and pale underside
    const body =
      'M35 167 L61 154 Q78 129 113 135 Q149 137 188 149 Q235 161 286 184 L270 221 Q218 214 158 215 Q105 213 80 180 L67 169Z'
    path(body)
    const chest =
      'M78 171 Q94 176 112 162 Q139 146 182 172 Q211 190 264 218 Q228 212 172 213 Q102 214 78 171Z'
    path(chest, paper)
    area(chest, () => {
      for (let i = 0; i < 115; i++) {
        const x = 78 + rand() * 176,
          y = 201 + rand() * 22 + Math.min(0, (x - 132) * 0.47)
        cut(x - 12 - rand() * 22, y - 7 - rand() * 16, x + 16, y, rand() * 1.5, ink, -9)
      }
      for (let i = 0; i < 75; i++) {
        const x = 75 + rand() * 176,
          y = 153 + rand() * 20 + (x - 116) * 0.23
        cut(x, y, x + rand() * 24, y + rand() * 10, rand() * 1.5, ink, -6)
      }
    })
    for (let i = 0; i < 70; i++) {
      const x = 67 + rand() * 60
      const y = 139 + Math.pow((x - 95) / 9, 2) + rand() * 7
      cut(x, y, x + rand() * 23, y - 1, 0.25 + rand() * 0.85, paper, 4)
    }
    disk(85, 154, 5.5, paper)
    disk(85, 154, 4.7, ink)
    disk(84, 153, 1.5, paper)
    path('M42 165 L79 158 L60 163Z', paper)
    cut(84, 164, 122, 155, 1.5, paper, -4)
    // Swept near wing
    const wing =
      'M100 147 Q110 88 163 59 Q226 20 351 10 Q324 20 301 33 L308 32 L277 51 L283 50 L252 70 L261 69 L235 88 L241 89 L218 105 L222 106 L203 120 L205 123 L192 131 L197 134 L187 141 L194 146 L181 152 L189 158 L170 161 L180 168 L152 168 L135 162Z'
    path(wing)
    area(wing, () => {
      for (let i = 0; i < 14; i++) {
        let x = 159 - i * 3 + rand() * 12,
          y = 79 + i * 6.1
        let a = 364 - i * 15,
          b = 5 + i * 13.8
        cut(x, y, a, b, 1.5 + rand() * 0.7, paper, 22 - i)
        for (let j = 0; j < 5; j++) {
          const d = rand()
          cut(
            x + 12,
            y + around(5),
            x + 20 + (a - x - 20) * d,
            y + (b - y) * d + around(6),
            0.22 + rand() * 0.8,
            paper,
            12 * d,
          )
        }
      }
      for (let i = 0; i < 170; i++) {
        const x = 99 + rand() * 68,
          y = 155 - (x - 100) * 1.36 + around(32)
        cut(x, y, x + rand() * 18, y - rand() * 21, rand() * 1.55, paper, 7)
      }
      for (let i = 0; i < 10; i++)
        cut(96, 115 + 3 * i, 336 - i * 6, 6 + i * 2, 0.4 + rand() * 0.85, paper, 59 - 2 * i)
    })
    for (let i = 0; i < 12; i++)
      cut(
        110 + rand() * 23,
        143 + i * 1.3,
        125 + rand() * 26,
        168 + around(12),
        1 + rand() * 1.6,
        ink,
      )
  }
  function trees(count, base, amplitude, colour, scale = 1) {
    for (let i = 0; i < count; i++) {
      const x = rand() * 530,
        y = base + amplitude * Math.sin(x / 110),
        size = (0.1 + rand() * 0.95) * scale
      line(x, y + 8, x, y - 74 * size, colour, 1.9 * size)
      for (let j = 0; j < 45; j++) {
        const v = rand(),
          a = around((1 - v) * 20) * size
        cut(
          x,
          y - v * 72 * size,
          x + a,
          y + (0.5 - v * 72 + rand() * 9) * size,
          2 * size,
          colour,
          2,
        )
      }
    }
  }
  if (hero) {
    disk(331, 151, 117, red)
    for (let i = 0; i < 115; i++) {
      const x = 200 + rand() * 215,
        y = 167 + rand() * 107
      cut(x, y, x + rand() * 152, y - 3 + around(3), rand() * 3.4, '#faf8f2', -2)
    }
    for (let i = 0; i < 65; i++) {
      let y = 216 + rand() * 64
      cut(rand() * 230, y, 264 + rand() * 320, y - 23 + around(8), rand() * 0.88, '#6c665a', -7)
    }
    for (let i = 0; i < 18; i++) {
      const x = 375 + rand() * 123,
        y = 90 + rand() * 30
      cut(x, y, x + rand() * 114, y - 3, rand() * 1.7, x < 436 ? '#f5e3c6' : '#a49781')
    }
    move(8, 6, 1.02, -2, swallow)
    ;[
      [470, 99, 0.153, -21],
      [440, 41, 0.106, -10],
      [526, 144, 0.087, 22],
      [156, 215, 0.107, 14],
      [70, 248, 0.061, -17],
    ].forEach((args) => move(...args, swallow))
  } else if (name === 'Summit') {
    rect(0, 0, w, h, '#e8deca')
    disk(332, 103, 65, red)
    const cols = ['#c4b6a0', '#9a9784', '#616960', '#26342f']
    for (let layer = 0; layer < 4; layer++) {
      let y = 0
      const ridge = []
      for (let x = -10; x <= 535; x++) {
        y = 0.92 * y + around(3)
        const a = layer % 2 === 0 ? 210 : 365
        let top =
          128 +
          layer * 40 +
          Math.sin(x / 41 + layer * 2) * 17 +
          Math.cos(x / 9 + layer) * 4 +
          y -
          Math.max(0, 1 - Math.abs(x - a) / 120) * [64, 56, 53, 16][layer] -
          Math.pow((x - 276) / 260, 2) * (layer > 1 ? 92 : 20)
        ridge.push(top)
        line(x, top, x, 283, cols[layer], 1.8)
      }
      for (let j = 0; j < 3300; j++) {
        const x = Math.floor(rand() * 520),
          y = ridge[x + 10] + Math.pow(rand(), 1.5) * 65
        const dx = (x < 230 ? -1 : 1) * rand() * 27
        cut(
          x,
          y,
          x + dx,
          y + rand() * 34,
          rand() * 2,
          rand() > 0.75 ? '#131e24a0' : '#fff2d2ad',
          around(4),
        )
      }
    }
    trees(65, 265, 17, ink, 0.92)
    flock(61, 48, 0.51)
  } else if (name === 'Tide') {
    const blue = '#214a59',
      mist = '#abc0bf'
    rect(0, 0, w, h, mist)
    disk(151, 109, 58, paper)
    for (let i = 0; i < 100; i++) {
      const x = rand() * 490,
        y = 42 + rand() * 98
      cut(x, y, x + rand() * 114, y + around(2), rand() * 1.8, paper)
    }
    flock(284, 58, 0.74, blue)
    for (let j = 0; j < 8; j++) {
      const swell = (x) => (7 + j * 2.3) * Math.sin(x / 59 + j * 1.2) + 4 * Math.cos(x / 20 + j)
      const y = (x) => 125 + j * 20 + swell(x)
      for (let x = 0; x <= 522; x++) line(x, y(x), x, 305, [blue, '#426975', '#668a91'][j % 3], 1.8)
      for (let i = 0; i < 780; i++) {
        const x = rand() * 535,
          d = rand() * 66,
          v = rand() ** 2 * 25
        cut(
          x,
          y(x) + v,
          x + d,
          y(x + d) + v,
          rand() * 2.3,
          v < 4 || rand() > 0.42 ? '#f9f5dfdc' : '#103544',
          -2,
        )
      }
    }
    move(313, 124, 0.88, -3, () => {
      path('M-36 -8 L35 -8 L24 0 L-20 0 Z', ink)
      line(2, -81, 2, -6, ink, 2)
      path('M-27 -12 L-1 -78 L-1 -14 Z', paper)
      path('M6 -72 L31 -16 L6 -12Z', paper)
    })
  } else if (name === 'Orbit') {
    const gold = '#e6ad51',
      dark = '#272829'
    rect(0, 0, w, h, dark)
    for (let i = 0; i < 380; i++) disk(rand() * w, rand() * h, rand() * 1.35, paper)
    const star = (x, y, n) => {
      cut(x, y - n, x, y + n, n * 0.32, paper)
      cut(x - n * 0.7, y, x + n * 0.7, y, n * 0.34, paper)
    }
    star(103, 56, 20)
    star(388, 97, 12)
    star(326, 231, 9)
    star(415, 31, 6)
    star(104, 168, 6)
    const orbit = (a, b, deg, front) => {
      const p = new Path2D()
      p.ellipse(260, 135, a, b, deg, 0, front ? Math.PI : Math.PI * 2)
      path(p, paper, 1.25)
    }
    orbit(275, 81, -0.47)
    orbit(187, 52, 0.62)
    orbit(236, 34, -0.33)
    disk(260, 135, 90, gold)
    for (let i = 0; i < 2400; i++) {
      const angle = rand() * 2 * Math.PI,
        r = 90 * Math.sqrt(rand())
      const x = 260 + Math.cos(angle) * r,
        y = 135 + Math.sin(angle) * r
      if (x + 0.72 * y > 360 + around(60))
        cut(x, y, x + rand() * 4, y + rand() * 3, rand() * 2.5, dark)
    }
    orbit(275, 81, -0.47, true)
    orbit(187, 52, 0.62, true)
    orbit(236, 34, -0.33, true)
    disk(79, 205, 16, '#cd583c')
    disk(413, 53, 9, paper)
  } else if (name === 'Forest') {
    rect(0, 0, w, h, '#bac0ab')
    disk(230, 127, 88, paper)
    ;['#919f85', '#6a8473', '#436259', '#203f37', ink].forEach((c, i) => {
      const y = 167 + 30 * i
      rect(0, y + 15, 520, 170, c)
      trees(150, y, 16, c, 1.15 + i * 0.33)
    })
    flock(196, 85, 0.48)
  } else if (name === 'Passage') {
    rect(0, 0, w, h, '#dfaa7d')
    disk(258, 120, 92, paper)
    for (let i = 0; i < 320; i++) {
      const y = 150 + rand() * 130,
        x = rand() * 520
      cut(x, y, x + rand() * 124, y + around(4), rand() * 3.5, '#985036')
    }
    ;['#ba6545', '#873b2c', '#432b26', ink].forEach((c, i) => {
      const x = 142 - i * 57,
        y = 142 - i * 39
      path(
        'M' +
          x +
          ' 300 V' +
          y +
          'a' +
          (260 - x) +
          ' ' +
          (260 - x) +
          ' 0 0 1 ' +
          (520 - x * 2) +
          ' 0V300H520V0H0V300Z',
        c,
      )
    })
    flock(213, 84, 0.56)
  } else {
    rect(0, 0, w, h, '#f2dab1')
    disk(195, 123, 73, ink)
    ;['#d79b5d', '#c86539', '#933f2b', '#462d29'].forEach((c, i) => {
      for (let x = 0; x < 521; x++) {
        const y = 124 + i * 40 + 32 * Math.sin(x / 103 + i * 1.45)
        line(x, y, x, 280, c, 2)
        cut(x, y, x + 16, y + rand() * 60, rand() * 0.9, paper)
      }
    })
  }
  const pixels = g.getImageData(0, 0, el.width, el.height),
    data = pixels.data
  for (let j = 0; j < data.length; j += 4) {
    if (!data[j + 3]) continue
    const n = around(hero ? 22 : 29) + (rand() < 0.027 ? rand() * 128 : 0)
    for (let k = 0; k < 3; k++) data[j + k] += n
  }
  g.putImageData(pixels, 0, 0)
  cache.set(name, el)
  return el
}

export const Art = memo(function Art({ name }) {
  const ref = useRef()
  useEffect(() => {
    const canvas = ref.current,
      src = plate(name)
    canvas.width = src.width
    canvas.height = src.height
    canvas.getContext('2d').drawImage(src, 0, 0)
  }, [name])
  return <canvas className="art" ref={ref} aria-hidden="true" />
})
