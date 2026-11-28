// Terminal Math for Claude Code: typesets the display math in Claude's
// replies with the local `tmath` binary and draws it inline as images.
//
// The mod is a thin adapter (AGENTS.md): rendering, limits, and fail-closed
// behavior live in `tmath mod-render`. It spawns nothing but that binary,
// writes no files, uses no network, and keeps rendered pictures in memory
// only. Whatever cannot be drawn stays as the original TeX text.

import type { Register } from 'claude-code'

import { renderAll, reset, unavailable, type Settings } from './client'
import { inlineToUnicode } from './inline'
import { split } from './segment'

// Claude Code's `Image` takes at most 2 MiB of source per drawn message.
const MESSAGE_IMAGE_BYTES = 2 * 1024 * 1024
// Cells kept free beside a formula: the reply gutter plus a margin.
const GUTTER_COLUMNS = 4

export const register: Register = (on, options) => {
  reset()
  const settings = settingsFrom(options)
  const inline = options.inline_unicode !== false
  let isToldMissing = false

  on('ui.render', { component: 'AssistantMessage' }, async ($, e, next) => {
    if (e.surface !== 'terminal') return next(e)
    const text = e.props.text
    const pieces = split(text)
    if (!pieces.some((piece) => piece.kind === 'math')) {
      if (!inline || !text.includes('$')) return next(e)
      return next({ ...e, props: { ...e.props, text: inlineToUnicode(text) } })
    }

    const viewportColumns = e.viewport?.columns ?? 80
    const columns = Math.max(10, viewportColumns - GUTTER_COLUMNS)
    const texs = pieces.flatMap((piece) => (piece.kind === 'math' ? [piece.tex] : []))
    const outcomes = await renderAll($, texs, settings, columns, viewportColumns)
    if (unavailable()) {
      if (!isToldMissing) {
        isToldMissing = true
        $.ui.toast(`Terminal Math: '${settings.binary} mod-render' is unavailable; math stays as TeX`)
      }
      return next(e)
    }

    const { Box, Text, Markdown, Image } = $.ui.resolve(e)
    let budget = MESSAGE_IMAGE_BYTES
    let mathIndex = 0
    const body = pieces.map((piece, i) => {
      if (piece.kind === 'prose') {
        const prose = piece.text.replace(/^\n+|\n+$/g, '')
        if (!prose.trim()) return null
        return <Markdown key={`p${i}`} text={inline ? inlineToUnicode(prose) : prose} />
      }
      const outcome = outcomes[mathIndex++]
      if (!outcome || !('png' in outcome) || outcome.bytes > budget) {
        return <Markdown key={`p${i}`} text={piece.source} />
      }
      budget -= outcome.bytes
      return (
        <Box key={`b${i}`} flexDirection="row" justifyContent="center" marginY={1}>
          <Image
            key={`m${i}`}
            source={{ png: outcome.png }}
            columns={outcome.columns}
            rows={outcome.rows}
            alt={piece.tex.replace(/\s+/g, ' ')}
          />
        </Box>
      )
    })

    // A tree drawn here replaces the engine's reply row, which opens with a
    // blank line and a "● " gutter on a reply's first block.
    return (
      <Box flexDirection="row" marginTop={1}>
        <Text>{e.props.isFirstOfReply ? '● ' : '  '}</Text>
        <Box flexDirection="column" flexGrow={1}>
          {body}
        </Box>
      </Box>
    )
  })
}

function settingsFrom(options: Record<string, unknown>): Settings {
  const number = (value: unknown, fallback: number, min: number, max: number) =>
    typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max ? value : fallback
  const color = typeof options.color === 'string' && /^#[0-9a-fA-F]{6}$/.test(options.color) ? options.color : '#e6e6e6'
  const binary = typeof options.tmath_path === 'string' && options.tmath_path.trim() ? options.tmath_path.trim() : 'tmath'
  const w = number(options.cell_width, 0, 0, 256)
  const h = number(options.cell_height, 0, 0, 256)
  return {
    binary,
    color,
    scale: number(options.scale, 1, 0.5, 3),
    weight: number(options.weight, 1, 0.5, 2),
    ...(w >= 1 && h >= 1 ? { cell: { w: Math.round(w), h: Math.round(h) } } : {}),
  }
}
