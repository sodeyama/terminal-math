import { expect, test } from 'claude-code/testing'
import type { TestBody } from 'claude-code/testing'


// A real 1x1 PNG, standing in for what `tmath mod-render` returns.
const PNG =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='

type Request = { v: number; items: { id: string; tex: string }[]; cell?: unknown }

const REPLY = {
  plugin: 'tmath',
  surface: 'terminal',
  component: 'AssistantMessage',
} as const

function reply(text: string) {
  return { ...REPLY, props: { text, isFirstOfReply: true } }
}

// Answers `tmath mod-render` the way the binary does; records each request.
function fakeTmath(on: Parameters<TestBody>[1], calls: Request[], refuse = new Set<string>(), cell = { w: 14, h: 30 }) {
  on('process.run', (_$, e) => {
    const request = JSON.parse(e.init?.stdin ?? '{}') as Request
    calls.push(request)
    expect(e.argv).toEqual(['tmath', 'mod-render'])
    const items = request.items.map((item) =>
      refuse.has(item.tex)
        ? { id: item.id, ok: false, code: 'invalid_latex' }
        : { id: item.id, ok: true, png: PNG, columns: 12, rows: 3, width_px: 168, height_px: 90 },
    )
    return {
      value: {
        exitCode: 0,
        stdout: JSON.stringify({ v: 1, geometry: { cell_w: cell.w, cell_h: cell.h, source: 'tty' }, items }),
        stderr: '',
        isStdoutTruncated: false,
        isStderrTruncated: false,
      },
    }
  })
}

test('display math is drawn as images from one batched call', async ($, on) => {
  const calls: Request[] = []
  fakeTmath(on, calls)
  const ui = await $.ui.mount(reply('Roots:\n\n$$x = \\frac{-b}{2a}$$\n\nand\n\n\\[E = mc^2\\]\n'))
  const images = await ui.findAll({ type: 'Image' })
  expect(images).toHaveLength(2)
  expect(images[0]?.props).toMatchObject({ columns: 12, rows: 3, alt: 'x = (-b)/(2a)' })
  // One empty call measures the cell from the tty, then one batch renders.
  expect(calls).toHaveLength(2)
  expect(calls[0]).toMatchObject({ items: [] })
  expect(calls[0]?.cell).toBeUndefined()
  expect(calls[1]?.items.map((item) => item.tex)).toEqual(['x = \\frac{-b}{2a}', 'E = mc^2'])
  expect(calls[1]?.cell).toEqual({ w: 14, h: 30 })
  await ui.unmount()
})

test('a second draw reuses the cache and the measured cell', async ($, on) => {
  const calls: Request[] = []
  fakeTmath(on, calls)
  const first = await $.ui.mount(reply('$$a^2 + b^2 = c^2$$'))
  await first.unmount()
  const second = await $.ui.mount(reply('$$a^2 + b^2 = c^2$$\n\n$$e^{i\\pi} = -1$$'))
  expect(await second.findAll({ type: 'Image' })).toHaveLength(2)
  // measure + first batch + second batch holding only the new formula
  expect(calls).toHaveLength(3)
  expect(calls[2]?.items.map((item) => item.tex)).toEqual(['e^{i\\pi} = -1'])
  expect(calls[2]?.cell).toEqual({ w: 14, h: 30 })
  await second.unmount()
})

test('code fences and unclosed formulas are left alone', async ($, on) => {
  const calls: Request[] = []
  fakeTmath(on, calls)
  for (const text of ['```\n$$x$$\n```\n', 'still streaming $$x = \\frac{1}{']) {
    const ui = await $.ui.mount(reply(text))
    expect(await ui.find({ type: 'Image' })).toBeUndefined()
    await ui.unmount()
  }
  expect(calls).toHaveLength(0)
})

test('a formula tmath refuses stays as its TeX source', async ($, on) => {
  const calls: Request[] = []
  fakeTmath(on, calls, new Set(['\\frac{1}{']))
  const ui = await $.ui.mount(reply('$$\\frac{1}{$$\n\n$$y = 2$$'))
  expect(await ui.findAll({ type: 'Image' })).toHaveLength(1)
  expect(await ui.find({ type: 'Markdown', text: /\\frac\{1\}\{/ })).toBeDefined()
  await ui.unmount()
})

test('a missing binary shows Unicode text and says so once', async ($, on) => {
  const toasts: string[] = []
  on('ui.toast', (_$, e) => {
    toasts.push(String(e.text ?? ''))
    return { value: undefined }
  })
  on('process.run', () => ({ deny: 'spawn tmath ENOENT' }))
  for (const [text, shown] of [['$$x^2 \\le \\alpha$$', 'x² ≤ α'], ['$$\\frac{1}{2a}$$', '1/(2a)']] as const) {
    const ui = await $.ui.mount(reply(text))
    expect(await ui.find({ type: 'Image' })).toBeUndefined()
    expect(await ui.find({ type: 'Text', text: shown })).toBeDefined()
    await ui.unmount()
  }
  expect(toasts.filter((text) => text.includes('unavailable') && text.includes('Unicode'))).toHaveLength(1)
})

test('a missing binary keeps TeX when Unicode text is turned off', { options: { inline_unicode: false } }, async ($, on) => {
  on('ui.toast', () => ({ value: undefined }))
  on('process.run', () => ({ deny: 'spawn tmath ENOENT' }))
  const ui = await $.ui.mount(reply('$$x^2$$'))
  expect(await ui.find({ type: 'Image' })).toBeUndefined()
  expect(await ui.find({ type: 'Text', text: 'x²' })).toBeUndefined()
  await ui.unmount()
})

test('a cell reported in logical points is rendered at twice the pixels', async ($, on) => {
  const calls: Request[] = []
  fakeTmath(on, calls, new Set(), { w: 7, h: 15 })
  const ui = await $.ui.mount(reply('$$a = b$$'))
  expect(await ui.findAll({ type: 'Image' })).toHaveLength(1)
  expect(calls[1]?.cell).toEqual({ w: 14, h: 30 })
  await ui.unmount()
})

test('with inline_images, inline math is drawn as images between the words', { options: { inline_images: true } }, async ($, on) => {
  const calls: Request[] = []
  fakeTmath(on, calls)
  const ui = await $.ui.mount(reply('The deviation $\\boldsymbol a_i$ and **bold** with `code`.\n\n$$y = 2$$\n\nNo math here.'))
  const images = await ui.findAll({ type: 'Image' })
  // One inline picture in the paragraph, one display picture.
  expect(images).toHaveLength(2)
  expect(calls[1]?.items.map((item) => [item.tex, (item as { display?: boolean }).display])).toEqual([
    ['y = 2', true],
    ['\\boldsymbol a_i', false],
  ])
  expect(await ui.find({ type: 'Text', text: 'bold' })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: 'code' })).toBeDefined()
  expect(await ui.find({ type: 'Markdown', text: 'No math here.' })).toBeDefined()
  await ui.unmount()
})

test('without inline_images, inline math stays Unicode text in the Markdown', async ($, on) => {
  const calls: Request[] = []
  fakeTmath(on, calls)
  const ui = await $.ui.mount(reply('The deviation $\\boldsymbol a_i$ is small.'))
  expect(await ui.find({ type: 'Image' })).toBeUndefined()
  expect(calls).toHaveLength(0)
  await ui.unmount()
})
