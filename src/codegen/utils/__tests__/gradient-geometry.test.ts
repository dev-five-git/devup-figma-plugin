import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { paintToCSS } from '../paint-to-css'

type Transform = [[number, number, number], [number, number, number]]
interface Drawn {
  css: string
  /** The largest difference with Figma of the position between the two colors, from 0 to 1. */
  error: number
}

const originalFigma = (globalThis as { figma?: unknown }).figma

beforeAll(() => {
  ;(globalThis as { figma?: unknown }).figma = {
    util: { rgba: (v: unknown) => v },
  } as unknown as typeof figma
})

afterAll(() => {
  ;(globalThis as { figma?: unknown }).figma = originalFigma
})

const clamp = (value: number) => Math.min(1, Math.max(0, value))

/** Where each point of the box is between the two colors, in Figma. */
function inFigma(type: string, [[a, b, c], [d, e, f]]: Transform) {
  return (x: number, y: number) => {
    const along = a * x + b * y + c
    if (type === 'GRADIENT_LINEAR') return along
    return 2 * Math.hypot(along - 0.5, d * x + e * y + f - 0.5)
  }
}

/** The same in the CSS, as a browser draws it. */
function inCss(css: string, width: number, height: number) {
  const numbers = (css.replace(/#\w+/g, '').match(/-?[\d.]+/g) ?? []).map(
    Number,
  )
  if (css.startsWith('linear')) {
    const [degrees, from, to] = numbers
    const angle = (degrees * Math.PI) / 180
    const [dx, dy] = [Math.sin(angle), -Math.cos(angle)]
    const length = Math.abs(width * dx) + Math.abs(height * dy)
    return (x: number, y: number) => {
      const across = (x - 0.5) * width * dx + (y - 0.5) * height * dy
      return ((across / length + 0.5) * 100 - from) / (to - from)
    }
  }
  const [radiusX, radiusY, centerX, centerY, from, to] = numbers
  return (x: number, y: number) =>
    (Math.hypot((x * 100 - centerX) / radiusX, (y * 100 - centerY) / radiusY) *
      100 -
      from) /
    (to - from)
}

async function draw(
  type: 'GRADIENT_LINEAR' | 'GRADIENT_RADIAL',
  gradientTransform: Transform,
  width: number,
  height: number,
): Promise<Drawn> {
  const css = await paintToCSS(
    {
      type,
      visible: true,
      opacity: 1,
      gradientTransform,
      gradientStops: [
        { position: 0, color: { r: 1, g: 0, b: 0, a: 1 } },
        { position: 1, color: { r: 0, g: 0, b: 1, a: 1 } },
      ],
    } as unknown as GradientPaint,
    { width, height } as unknown as SceneNode,
    true,
  )
  if (css === null) throw new Error('no gradient')
  const [figma, browser] = [
    inFigma(type, gradientTransform),
    inCss(css, width, height),
  ]
  let error = 0
  for (let i = 0; i <= 20; i++) {
    for (let j = 0; j <= 20; j++) {
      const [x, y] = [i / 20, j / 20]
      error = Math.max(
        error,
        Math.abs(clamp(figma(x, y)) - clamp(browser(x, y))),
      )
    }
  }
  return { css, error }
}

const turned: Transform = [
  [Math.SQRT1_2, Math.SQRT1_2, 0.5 - Math.SQRT1_2],
  [-Math.SQRT1_2, Math.SQRT1_2, 0.5],
]

describe('linear gradients are where Figma draws them', () => {
  test.each([
    ['a square', turned, 400, 400, '135deg, #F00 14.64%, #00F 85.36%'],
    ['a wide box', turned, 400, 100, '165.96deg, #F00 14.64%, #00F 85.36%'],
    ['a tall box', turned, 100, 400, '104.04deg, #F00 14.64%, #00F 85.36%'],
    [
      'a phone screen',
      [
        [0.94, 0.34, -0.14],
        [-0.34, 0.94, 0.2],
      ],
      390,
      844,
      '99.49deg, #F00 10.94%, #00F 89.06%',
    ],
    [
      'to the right',
      [
        [1, 0, 0],
        [0, 1, 0],
      ],
      400,
      100,
      '90deg, #F00 0%, #00F 100%',
    ],
    [
      'to the left',
      [
        [-1, 0, 1],
        [0, -1, 1],
      ],
      400,
      100,
      '-90deg, #F00 0%, #00F 100%',
    ],
    [
      'down',
      [
        [0, 1, 0],
        [-1, 0, 1],
      ],
      400,
      100,
      '-180deg, #F00 0%, #00F 100%',
    ],
    [
      'up',
      [
        [0, -1, 1],
        [1, 0, 0],
      ],
      400,
      100,
      '0deg, #F00 0%, #00F 100%',
    ],
  ] as [string, Transform, number, number, string][])(
    '%s',
    async (_, transform, width, height, expected) => {
      const { css, error } = await draw(
        'GRADIENT_LINEAR',
        transform,
        width,
        height,
      )
      expect(css).toBe(`linear-gradient(${expected})`)
      expect(error).toBeLessThan(0.002)
    },
  )
})

test('a gradient along a line, which has no height, keeps its direction', async () => {
  const { css } = await draw(
    'GRADIENT_LINEAR',
    [
      [1, 0, 0],
      [0, 1, 0],
    ],
    400,
    0,
  )
  expect(css).toBe('linear-gradient(90deg, #F00 0%, #00F 100%)')
})

describe('radial gradients are where Figma draws them', () => {
  test.each([
    [
      'an ellipse',
      [
        [1, 0, 0],
        [0, 2, -0.5],
      ],
      '50% 25% at 50% 50%',
    ],
    ['a circle that is turned', turned, '50% 50% at 50% 50%'],
    [
      'an ellipse on its side',
      [
        [0, 1, 0],
        [-2, 0, 1.5],
      ],
      '25% 50% at 50% 50%',
    ],
  ] as [string, Transform, string][])('%s', async (_, transform, expected) => {
    const { css, error } = await draw('GRADIENT_RADIAL', transform, 400, 100)
    expect(css).toBe(`radial-gradient(${expected}, #F00 0%, #00F 100%)`)
    expect(error).toBeLessThan(0.002)
  })
})
