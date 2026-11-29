// Lays out prose whose inline `$…$` math is drawn as one-row images: each
// paragraph, list item, heading, or quote line becomes a wrapping row of
// short text runs and pictures, so a formula sits between the words.
//
// Only blocks that hold inline math are laid out here; every other block,
// and every table or fenced code block, stays a Markdown element.

import type { EngineInterface, RenderInput, RenderNode } from 'claude-code'

import { inlineToUnicode, splitInline } from './inline'

type Surface = RenderInput<'AssistantMessage' | 'Pane', 'terminal'>

/** Draws one inline formula: an Image, or text when it was not drawn. */
export type DrawMath = (tex: string, key: string) => RenderNode

// A block: Markdown left as is, or lines laid out as wrapping rows.
type Block = { kind: 'markdown'; text: string } | { kind: 'flow'; lines: Line[] }
type Line = { marker: string; indent: number; text: string; isHeading: boolean }

const FENCE = /^\s*(```|~~~)/
const LIST_ITEM = /^(\s*)([-*+]|\d+[.)])\s+(.*)$/
const HEADING = /^#{1,6}\s+(.*)$/
const QUOTE = /^>\s?(.*)$/
// Wide (CJK) characters wrap one by one; other text wraps at spaces.
const WIDE = '\\u2e80-\\u9fff\\uf900-\\ufaff\\uff00-\\uffef\\u3000-\\u303f'
const RUNS = new RegExp(`[${WIDE}]|[^\\s${WIDE}]+\\s*|\\s+`, 'gu')

/** The prose as Markdown elements and wrapping rows, in document order. */
export function flowProse(
  $: EngineInterface,
  e: Surface,
  markdown: string,
  drawMath: DrawMath,
  options: { inline: boolean; key: string },
): RenderNode[] {
  const { Box, Markdown, Text } = $.ui.resolve(e)
  const asText = (text: string) => (options.inline ? inlineToUnicode(text) : text)
  return blocksOf(markdown).map((block, b) => {
    const key = `${options.key}-${b}`
    const spacing = b > 0 ? 1 : 0
    if (block.kind === 'markdown') {
      return (
        <Box key={key} marginTop={spacing} flexDirection="column">
          <Markdown text={asText(block.text)} />
        </Box>
      )
    }
    return (
      <Box key={key} marginTop={spacing} flexDirection="column">
        {block.lines.map((line, l) => (
          <Box key={`${key}-${l}`} flexDirection="row" paddingLeft={line.indent}>
            {line.marker ? <Text>{line.marker}</Text> : null}
            <Box flexDirection="row" flexWrap="wrap" flexGrow={1} flexShrink={1}>
              {runsOf($, e, line, drawMath, `${key}-${l}`)}
            </Box>
          </Box>
        ))}
      </Box>
    )
  })
}

function runsOf($: EngineInterface, e: Surface, line: Line, drawMath: DrawMath, key: string): RenderNode[] {
  const { Text } = $.ui.resolve(e)
  const nodes: RenderNode[] = []
  const pieces = splitInline(line.text)
  // Japanese text needs no space beside a formula: the picture's own
  // margin already separates them.
  const wide = new RegExp(`[${WIDE}]`, 'u')
  pieces.forEach((piece, p) => {
    if (piece.kind !== 'text') return
    if (pieces[p + 1]?.kind === 'math' && wide.test(piece.text.trimEnd().slice(-1))) piece.text = piece.text.trimEnd()
    if (pieces[p - 1]?.kind === 'math' && wide.test(piece.text.trimStart().slice(0, 1))) piece.text = piece.text.trimStart()
  })
  pieces.forEach((piece, p) => {
    if (piece.kind === 'math') {
      nodes.push(drawMath(piece.tex, `${key}-m${p}`))
      return
    }
    if (piece.kind === 'code') {
      for (const [r, run] of (piece.text.match(RUNS) ?? []).entries()) {
        nodes.push(<Text key={`${key}-c${p}-${r}`} color="permission">{run}</Text>)
      }
      return
    }
    // **bold** inside the text; links keep their label.
    const text = piece.text.replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    text.split(/\*\*(.+?)\*\*/).forEach((part, i) => {
      const isBold = line.isHeading || i % 2 === 1
      for (const [r, run] of (part.match(RUNS) ?? []).entries()) {
        nodes.push(
          <Text key={`${key}-t${p}-${i}-${r}`} {...(isBold ? { weight: 'bold' as const } : {})}>
            {run}
          </Text>,
        )
      }
    })
  })
  return nodes
}

function blocksOf(markdown: string): Block[] {
  const blocks: Block[] = []
  let chunk: string[] = []
  let inFence = false
  const flush = () => {
    if (chunk.length > 0) blocks.push(blockOf(chunk))
    chunk = []
  }
  for (const raw of markdown.split('\n')) {
    if (FENCE.test(raw)) {
      if (!inFence) flush()
      chunk.push(raw)
      inFence = !inFence
      if (!inFence) {
        blocks.push({ kind: 'markdown', text: chunk.join('\n') })
        chunk = []
      }
      continue
    }
    if (inFence) {
      chunk.push(raw)
      continue
    }
    if (raw.trim() === '') flush()
    else chunk.push(raw)
  }
  if (inFence) blocks.push({ kind: 'markdown', text: chunk.join('\n') })
  else flush()
  return blocks
}

// A block holding no inline math, or a table, stays Markdown.
function blockOf(lines: string[]): Block {
  const text = lines.join('\n')
  const hasMath = splitInline(text).some((piece) => piece.kind === 'math')
  if (!hasMath || lines.some((line) => line.trimStart().startsWith('|'))) return { kind: 'markdown', text }
  const out: Line[] = []
  for (const raw of lines) {
    const item = LIST_ITEM.exec(raw)
    const heading = HEADING.exec(raw)
    const quote = QUOTE.exec(raw)
    if (item) {
      const marker = /\d/.test(item[2] ?? '') ? `${item[2]} ` : '• '
      out.push({ marker, indent: Math.min(8, (item[1] ?? '').length), text: item[3] ?? '', isHeading: false })
    } else if (heading) {
      out.push({ marker: '', indent: 0, text: heading[1] ?? '', isHeading: true })
    } else if (quote) {
      out.push({ marker: '▎ ', indent: 0, text: quote[1] ?? '', isHeading: false })
    } else {
      const previous = out[out.length - 1]
      // A wrapped line continues the paragraph or the list item above it.
      if (previous && !previous.isHeading) previous.text = joinLines(previous.text, raw.trim())
      else out.push({ marker: '', indent: 0, text: raw.trim(), isHeading: false })
    }
  }
  return { kind: 'flow', lines: out }
}

function joinLines(before: string, after: string): string {
  const wide = new RegExp(`[${WIDE}]`, 'u')
  const touching = wide.test(before.slice(-1)) && wide.test(after.slice(0, 1))
  return touching ? `${before}${after}` : `${before} ${after}`
}
