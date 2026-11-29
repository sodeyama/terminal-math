// Draws prose and typeset display math interleaved, in document order: the
// shared body of the inline reply row and of the math pane.

import type { EngineInterface, RenderInput, RenderNode } from 'claude-code'

import type { Outcome } from './client'
import { inlineToUnicode, texToUnicode } from './inline'
import type { Piece } from './segment'

// Claude Code's `Image` takes at most 2 MiB of source per drawing.
export const DRAWING_IMAGE_BYTES = 2 * 1024 * 1024

export type Budget = { bytes: number }

// Display math sits flush with the prose, indented a little like LaTeX's
// fleqn layout, instead of centered across the width.
const DISPLAY_INDENT = 2

/**
 * Prose as Markdown and each formula as an indented Image (a Unicode
 * rendering as alt, which terminals without images show instead). A formula
 * that was not drawn (no binary, an error, a timeout, or the drawing's image
 * budget is spent) is shown as its Unicode rendering when `inline` is on,
 * else as its source; one tmath rejected as invalid LaTeX keeps its source.
 * `prefix` keeps keys unique across several bodies.
 */
export function interleave(
  $: EngineInterface,
  e: RenderInput<'AssistantMessage' | 'Pane', 'terminal'>,
  pieces: readonly Piece[],
  outcomes: readonly Outcome[],
  options: { inline: boolean; budget: Budget; prefix: string },
): RenderNode[] {
  const { Box, Markdown, Image, Text } = $.ui.resolve(e)
  let mathIndex = 0
  const nodes: RenderNode[] = []
  pieces.forEach((piece, i) => {
    const key = `${options.prefix}${i}`
    if (piece.kind === 'prose') {
      const prose = piece.text.replace(/^\n+|\n+$/g, '')
      if (prose.trim()) nodes.push(<Markdown key={`p${key}`} text={options.inline ? inlineToUnicode(prose) : prose} />)
      return
    }
    const outcome = outcomes[mathIndex++]
    if (!outcome || !('png' in outcome) || outcome.bytes > options.budget.bytes) {
      const isInvalid = outcome !== undefined && 'code' in outcome && outcome.code === 'invalid_latex'
      if (!options.inline || isInvalid) {
        nodes.push(<Markdown key={`p${key}`} text={piece.source} />)
        return
      }
      nodes.push(
        <Box key={`b${key}`} flexDirection="row" paddingLeft={DISPLAY_INDENT} marginY={1}>
          <Text key={`u${key}`}>{unicodeOf(piece.tex)}</Text>
        </Box>,
      )
      return
    }
    options.budget.bytes -= outcome.bytes
    nodes.push(
      <Box key={`b${key}`} flexDirection="row" paddingLeft={DISPLAY_INDENT} marginY={1}>
        <Image
          key={`m${key}`}
          source={{ png: outcome.png }}
          columns={outcome.columns}
          rows={outcome.rows}
          alt={unicodeOf(piece.tex)}
        />
      </Box>,
    )
  })
  return nodes
}

function unicodeOf(tex: string): string {
  return texToUnicode(tex).replace(/\s+/g, ' ').trim()
}

/** The display formulas of `pieces`, in order. */
export function formulasOf(pieces: readonly Piece[]): string[] {
  return pieces.flatMap((piece) => (piece.kind === 'math' ? [piece.tex] : []))
}
