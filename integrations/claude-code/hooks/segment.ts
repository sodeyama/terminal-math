// Splits a reply's Markdown into prose and display-math pieces.
//
// Display math is `$$…$$`, `\[…\]`, or a bare display environment
// (`\begin{equation}` … and the other names in DISPLAY_ENVIRONMENTS, starred
// too). Fenced code and inline code spans are never touched. A block that has
// not closed yet (the reply is still streaming) stays prose, so a formula is
// only typeset once its closing delimiter has arrived.

export type Piece = { kind: 'prose'; text: string } | { kind: 'math'; tex: string; source: string }

const DISPLAY_ENVIRONMENTS = [
  'equation', 'align', 'gather', 'multline', 'flalign', 'alignat', 'eqnarray', 'displaymath',
]

// Code fences and inline code spans, kept verbatim. An unclosed fence runs to
// the end, so math inside a streaming code block is never typeset.
const CODE = /(^|\n)(```|~~~)[^\n]*\n[\s\S]*?(?:\n\2[ \t]*(?=\n|$)|$)|`[^`\n]+`/g

const ENV = DISPLAY_ENVIRONMENTS.join('|')
const DISPLAY = new RegExp(
  String.raw`\$\$([\s\S]+?)\$\$|\\\[([\s\S]+?)\\\]|(\\begin\{(${ENV})(\*?)\}[\s\S]+?\\end\{\4\5\})`,
  'g',
)

/** Splits `text` into prose and display-math pieces, in order. */
export function split(text: string): Piece[] {
  const pieces: Piece[] = []
  let prose = ''
  const flush = () => {
    if (prose) pieces.push({ kind: 'prose', text: prose })
    prose = ''
  }
  let last = 0
  for (const code of text.matchAll(CODE)) {
    scanMath(text.slice(last, code.index), pieces, (chunk) => (prose += chunk), flush)
    prose += code[0]
    last = code.index + code[0].length
  }
  scanMath(text.slice(last), pieces, (chunk) => (prose += chunk), flush)
  flush()
  return pieces
}

function scanMath(
  text: string,
  pieces: Piece[],
  addProse: (chunk: string) => void,
  flush: () => void,
) {
  let last = 0
  for (const match of text.matchAll(DISPLAY)) {
    const tex = (match[1] ?? match[2] ?? match[3] ?? '').trim()
    if (!tex) continue
    addProse(text.slice(last, match.index))
    flush()
    pieces.push({ kind: 'math', tex, source: match[0] })
    last = match.index + match[0].length
  }
  addProse(text.slice(last))
}

/** True when `text` holds at least one closed display formula. */
export function hasDisplayMath(text: string): boolean {
  return split(text).some((piece) => piece.kind === 'math')
}
