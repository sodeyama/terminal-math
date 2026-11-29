// Terminal Math for Claude Code: typesets the display math in Claude's
// replies with the local `tmath` binary and draws it as images, inline in
// the transcript, in a math pane beside it, or both.
//
// The mod is a thin adapter (AGENTS.md): rendering, limits, and fail-closed
// behavior live in `tmath mod-render`. It spawns nothing but that binary,
// writes no files, uses no network, and keeps rendered pictures and pane
// replies in memory only. Whatever cannot be drawn stays as the TeX text.

import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import type { PaneReply } from '../types'
import { renderAll, reset, unavailable, type Settings } from './client'
import { inlineMathOf, inlineToUnicode } from './inline'
import { split } from './segment'
import { DRAWING_IMAGE_BYTES, formulasOf, interleave } from './view'

const PANE = 'tmath-math'
// The pane's slash command. Where the tmath skill already owns /tmath, the
// registration is refused and the command.run hook below answers it instead.
const COMMAND = 'tmath'
// Cells kept free beside a formula: the reply gutter plus a margin.
const GUTTER_COLUMNS = 4
// Finished replies the pane keeps, newest first.
const PANE_REPLIES = 20
// The dock width the pane asks for (the surface caps it at 45%).
const PANE_COLUMNS = 72

// Change the tag when PaneReply changes: it declines what an earlier version
// stored, which outlives a reload.
const replies = atom({ plugin: 'tmath', key: 'replies' } as const, [] as PaneReply[], { shape: 'replies-1' })

type Display = 'inline' | 'pane' | 'both'

// Near-white ink and a 0.72 edge-coverage gamma: the values tmath's renderer
// measured to match the brightness of terminal text on a dark background
// (thin antialiased strokes otherwise read faded next to the terminal font).
const DEFAULT_COLOR = '#f5f9fd'
const DEFAULT_WEIGHT = 0.72

export const register: Register = (on, options) => {
  reset()
  const settings = settingsFrom(options)
  const inline = options.inline_unicode !== false
  const inlineImages = options.inline_images === true
  const display: Display = options.display === 'pane' || options.display === 'both' ? options.display : 'inline'
  const drawsInline = display !== 'pane'
  const drawsPane = display !== 'inline'
  const told = { isMissing: false }

  on('session.start', async ($, e, next) => {
    const started = await next(e)
    await $.command
      .register({ name: COMMAND, description: 'Show replies with typeset math in a pane' })
      .catch(() => undefined)
    return started
  })

  on('command.run', { command: COMMAND }, async ($) => {
    const opened = await $.ui.open({ id: PANE, title: 'Math', columns: PANE_COLUMNS })
    return { text: opened.isPlaced ? 'Math pane opened.' : 'The math pane waits for a wider terminal.' }
  })

  // Keep each finished main-loop reply that holds math for the pane (shown
// on its own with display = pane or both, or on /tmath in any mode).
  on('turn.complete', async ($, e, next) => {
    const result = await next(e)
    if (e.agentId || e.reason !== 'answer') return result
    if (!split(result.text).some((piece) => piece.kind === 'math')) return result
    await update($, replies, (list) =>
      [{ id: e.turnId, text: result.text }, ...list.filter((reply) => reply.id !== e.turnId)].slice(0, PANE_REPLIES),
    )
    // Unasked, the surface seats it only on a wide terminal; /tmath opens it anywhere.
    if (drawsPane) void $.ui.open({ id: PANE, title: 'Math', columns: PANE_COLUMNS })
    return result
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e, next) => {
    if (e.surface !== 'terminal') return next(e)
    const { Box, Text } = $.ui.resolve(e)
    const list = await read($, replies)
    if (list.length === 0) {
      return <Text dimColor>Replies with display math appear here, newest first.</Text>
    }
    const columns = Math.max(10, e.props.bodyColumns - 2)
    const viewportColumns = e.viewport?.columns ?? 80
    const parsed = list.map((reply) => split(reply.text))
    const outcomes = await renderAll($, parsed.flatMap((pieces) => formulasOf(pieces, inlineImages)), settings, columns, viewportColumns)
    tellIfMissing($, told, settings.binary, inline)
    const budget = { bytes: DRAWING_IMAGE_BYTES }
    let offset = 0
    return (
      <Box flexDirection="column">
        {parsed.map((pieces, r) => {
          const own = outcomes.slice(offset, (offset += formulasOf(pieces, inlineImages).length))
          return (
            <Box key={`r${r}`} flexDirection="column" marginBottom={1}>
              <Text dimColor>{r === 0 ? '── latest reply ──' : `── ${r} earlier ──`}</Text>
              {interleave($, e, pieces, own, { inline, inlineImages, budget, prefix: `r${r}-` })}
            </Box>
          )
        })}
      </Box>
    )
  })

  on('ui.render', { component: 'AssistantMessage' }, async ($, e, next) => {
    if (e.surface !== 'terminal') return next(e)
    const text = e.props.text
    const pieces = split(text)
    const hasMath = pieces.some((piece) => piece.kind === 'math')
    const hasInlineMath = inlineImages && inlineMathOf(text).length > 0
    if ((!hasMath && !hasInlineMath) || !drawsInline) {
      if (!inline || !text.includes('$') || hasMath) return next(e)
      return next({ ...e, props: { ...e.props, text: inlineToUnicode(text) } })
    }

    const viewportColumns = e.viewport?.columns ?? 80
    const columns = Math.max(10, viewportColumns - GUTTER_COLUMNS)
    const outcomes = await renderAll($, formulasOf(pieces, inlineImages), settings, columns, viewportColumns)
    tellIfMissing($, told, settings.binary, inline)
    // Without the binary there is nothing to draw; Unicode text still beats
    // raw TeX unless the person turned it off.
    if (unavailable() && !inline) return next(e)

    const { Box, Text } = $.ui.resolve(e)
    const body = interleave($, e, pieces, outcomes, { inline, inlineImages, budget: { bytes: DRAWING_IMAGE_BYTES }, prefix: '' })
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

// Says once per session that the binary could not run.
function tellIfMissing($: EngineInterface, told: { isMissing: boolean }, binary: string, inline: boolean) {
  if (!unavailable() || told.isMissing) return
  told.isMissing = true
  const shown = inline ? 'math is shown as Unicode text' : 'math stays as TeX'
  $.ui.toast(`Terminal Math: '${binary} mod-render' is unavailable; ${shown}`)
}

function settingsFrom(options: Record<string, unknown>): Settings {
  const number = (value: unknown, fallback: number, min: number, max: number) =>
    typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max ? value : fallback
  const color = typeof options.color === 'string' && /^#[0-9a-fA-F]{6}$/.test(options.color) ? options.color : DEFAULT_COLOR
  const binary = typeof options.tmath_path === 'string' && options.tmath_path.trim() ? options.tmath_path.trim() : 'tmath'
  const w = number(options.cell_width, 0, 0, 256)
  const h = number(options.cell_height, 0, 0, 256)
  return {
    binary,
    color,
    scale: number(options.scale, 1, 0.5, 3),
    weight: number(options.weight, DEFAULT_WEIGHT, 0.5, 2),
    ...(w >= 1 && h >= 1 ? { cell: { w: Math.round(w), h: Math.round(h) } } : {}),
  }
}
