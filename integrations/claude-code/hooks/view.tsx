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
 * rendering as alt, which terminals without images show instead),
 * or the formula's source when it could not be drawn or the drawing's image
 * budget is spent. `prefix` keeps keys unique across several bodies.
 */
export function interleave(
  $: EngineInterface,
  e: RenderInput<'AssistantMessage' | 'Pane', 'terminal'>,
  pieces: readonly Piece[],
  outcomes: readonly Outcome[],
  options: { inline: boolean; budget: Budget; prefix: string },
): RenderNode[] {
  const { Box, Markdown, Image } = $.ui.resolve(e)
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
      nodes.push(<Markdown key={`p${key}`} text={piece.source} />)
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
          alt={texToUnicode(piece.tex).replace(/\s+/g, ' ').trim()}
        />
      </Box>,
    )
  })
  return nodes
}

/** The display formulas of `pieces`, in order. */
export function formulasOf(pieces: readonly Piece[]): string[] {
  return pieces.flatMap((piece) => (piece.kind === 'math' ? [piece.tex] : []))
}
