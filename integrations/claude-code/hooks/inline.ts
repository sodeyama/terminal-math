// Inline `$…$` math as Unicode text (V1 shows inline math as text, D3).
//
// Pandoc's rule decides what is math: the opening `$` is not followed by a
// space, the closing `$` is not preceded by a space nor followed by a digit,
// so "$5 and $10" stays money. Code spans are left alone. Anything the table
// does not know is kept as written, minus the dollar signs.

const SYMBOLS: Record<string, string> = {
  alpha: 'α', beta: 'β', gamma: 'γ', delta: 'δ', epsilon: 'ϵ', varepsilon: 'ε', zeta: 'ζ',
  eta: 'η', theta: 'θ', vartheta: 'ϑ', iota: 'ι', kappa: 'κ', lambda: 'λ', mu: 'μ', nu: 'ν',
  xi: 'ξ', pi: 'π', varpi: 'ϖ', rho: 'ρ', varrho: 'ϱ', sigma: 'σ', varsigma: 'ς', tau: 'τ',
  upsilon: 'υ', phi: 'ϕ', varphi: 'φ', chi: 'χ', psi: 'ψ', omega: 'ω',
  Gamma: 'Γ', Delta: 'Δ', Theta: 'Θ', Lambda: 'Λ', Xi: 'Ξ', Pi: 'Π', Sigma: 'Σ',
  Upsilon: 'Υ', Phi: 'Φ', Psi: 'Ψ', Omega: 'Ω',
  infty: '∞', partial: '∂', nabla: '∇', hbar: 'ℏ', ell: 'ℓ', emptyset: '∅',
  sum: '∑', prod: '∏', int: '∫', iint: '∬', iiint: '∭', oint: '∮',
  pm: '±', mp: '∓', times: '×', div: '÷', cdot: '·', cdots: '⋯', ldots: '…', dots: '…',
  le: '≤', leq: '≤', ge: '≥', geq: '≥', ne: '≠', neq: '≠', approx: '≈', sim: '∼', simeq: '≃',
  equiv: '≡', propto: '∝', ll: '≪', gg: '≫',
  in: '∈', notin: '∉', subset: '⊂', subseteq: '⊆', supset: '⊃', supseteq: '⊇',
  cup: '∪', cap: '∩', forall: '∀', exists: '∃', neg: '¬', land: '∧', lor: '∨',
  to: '→', rightarrow: '→', leftarrow: '←', Rightarrow: '⇒', Leftarrow: '⇐',
  leftrightarrow: '↔', Leftrightarrow: '⇔', mapsto: '↦', implies: '⟹', iff: '⟺',
  langle: '⟨', rangle: '⟩', lfloor: '⌊', rfloor: '⌋', lceil: '⌈', rceil: '⌉',
  circ: '∘', star: '⋆', ast: '∗', perp: '⊥', parallel: '∥', angle: '∠', degree: '°',
  top: '⊤', intercal: '⊺', prime: '′', dagger: '†',
  lvert: '|', rvert: '|', vert: '|', mid: '|', lVert: '‖', rVert: '‖', Vert: '‖',
  quad: ' ', qquad: '  ', ',': ' ', ';': ' ', '!': '', ' ': ' ',
}

// Combining marks for accents over a single symbol.
const ACCENTS: Record<string, string> = {
  hat: '\u0302', bar: '\u0304', overline: '\u0304', tilde: '\u0303', vec: '\u20d7', dot: '\u0307', ddot: '\u0308',
}

const DOUBLE_STRUCK: Record<string, string> = { R: 'ℝ', N: 'ℕ', Z: 'ℤ', Q: 'ℚ', C: 'ℂ', P: 'ℙ', E: '𝔼' }

const SUPERSCRIPT: Record<string, string> = {
  ...pairs('0123456789+-=()', '⁰¹²³⁴⁵⁶⁷⁸⁹⁺⁻⁼⁽⁾'),
  ...pairs('abcdefghijklmnoprstuvwxyz', 'ᵃᵇᶜᵈᵉᶠᵍʰⁱʲᵏˡᵐⁿᵒᵖʳˢᵗᵘᵛʷˣʸᶻ'),
  ...pairs('ABDEGHIJKLMNOPRTUVW', 'ᴬᴮᴰᴱᴳᴴᴵᴶᴷᴸᴹᴺᴼᴾᴿᵀᵁⱽᵂ'),
  '⊤': 'ᵀ', '′': '′', '∗': '*', '*': '*',
}
const SUBSCRIPT: Record<string, string> = {
  ...pairs('0123456789+-=()', '₀₁₂₃₄₅₆₇₈₉₊₋₌₍₎'),
  ...pairs('aehijklmnoprstuvx', 'ₐₑₕᵢⱼₖₗₘₙₒₚᵣₛₜᵤᵥₓ'),
}

function pairs(from: string, to: string): Record<string, string> {
  const targets = [...to]
  return Object.fromEntries([...from].map((c, i) => [c, targets[i] ?? c]))
}

// Bold letters for \mathbf (upright) and \boldsymbol / \bm (italic), so
// vectors and matrices stay distinct from scalars in plain text.
function bold(text: string, italic: boolean): string {
  return [...text]
    .map((c) => {
      const code = c.codePointAt(0) ?? 0
      if (c >= 'A' && c <= 'Z') return String.fromCodePoint((italic ? 0x1d468 : 0x1d400) + code - 65)
      if (c >= 'a' && c <= 'z') return String.fromCodePoint((italic ? 0x1d482 : 0x1d41a) + code - 97)
      if (c >= '0' && c <= '9') return String.fromCodePoint(0x1d7ce + code - 48)
      return c
    })
    .join('')
}

// Commands taking one argument, and two, whose argument TeX lets you write
// without braces when it is one token (`\boldsymbol a`, `\frac12`).
const ONE_ARG = 'mathbb|Bbb|mathbf|mathrm|mathit|mathsf|mathcal|mathtt|text|textbf|textrm|operatorname|boldsymbol|bm|hat|bar|overline|tilde|vec|dot|ddot|sqrt'
const TWO_ARG = 'frac|dfrac|tfrac|binom'

// Wraps a bare one-token argument in braces: `\cmd x` → `\cmd{x}`.
function braceBareArguments(tex: string): string {
  const token = String.raw`([^\s{}\\^_&]|\\[A-Za-z]+)`
  let out = tex.replace(new RegExp(String.raw`\\(${ONE_ARG})(?![A-Za-z])\s*` + token, 'g'), '\\$1{$2}')
  for (let i = 0; i < 2; i++) {
    out = out.replace(
      new RegExp(String.raw`\\(${TWO_ARG})(?![A-Za-z])((?:\s*\{[^{}]*\})*)\s*` + token, 'g'),
      (whole, name: string, done: string, arg: string) =>
        (done.match(/\{/g) ?? []).length >= 2 ? whole : `\\${name}${done}{${arg}}`,
    )
  }
  return out
}

// Code spans and display math (`$$…$$`, or an unclosed `$$…` while a reply
// streams) are matched first so their dollars are never read as inline math;
// inline math never spans a backtick, so it cannot reach into a code span.
const INLINE = /(`[^`\n]+`|\$\$[\s\S]*?(?:\$\$|$))|\$(?!\$)(?=\S)((?:\\.|[^$\n\\`])+?)(?<=\S)\$(?!\d)/g

export type InlinePiece = { kind: 'text' | 'code'; text: string } | { kind: 'math'; tex: string }

/**
 * Splits Markdown prose into text, code spans (without their backticks), and
 * inline `$…$` math, by the same rules as {@link inlineToUnicode}.
 */
export function splitInline(markdown: string): InlinePiece[] {
  const pieces: InlinePiece[] = []
  let last = 0
  for (const match of markdown.matchAll(INLINE)) {
    const [whole, code, tex] = match
    const at = match.index ?? 0
    if (at > last) pieces.push({ kind: 'text', text: markdown.slice(last, at) })
    if (tex !== undefined) pieces.push({ kind: 'math', tex })
    else if (code?.startsWith('`')) pieces.push({ kind: 'code', text: code.slice(1, -1) })
    else pieces.push({ kind: 'text', text: whole })
    last = at + whole.length
  }
  if (last < markdown.length) pieces.push({ kind: 'text', text: markdown.slice(last) })
  return pieces
}

/** The inline `$…$` formulas of Markdown prose, in order. */
export function inlineMathOf(markdown: string): string[] {
  return splitInline(markdown).flatMap((piece) => (piece.kind === 'math' ? [piece.tex] : []))
}

/** Replaces inline `$…$` math in Markdown prose with Unicode text. */
export function inlineToUnicode(markdown: string): string {
  return markdown.replace(INLINE, (whole, code: string | undefined, tex: string | undefined) =>
    code !== undefined || tex === undefined ? whole : texToUnicode(tex),
  )
}

// Delimiters a matrix environment draws around its rows.
const MATRIX_FENCES: Record<string, [string, string]> = {
  matrix: ['', ''], pmatrix: ['(', ')'], bmatrix: ['[', ']'], Bmatrix: ['{', '}'],
  vmatrix: ['|', '|'], Vmatrix: ['‖', '‖'], smallmatrix: ['', ''],
}

/** A best-effort one-line Unicode rendering of a TeX formula. */
export function texToUnicode(tex: string): string {
  // Brace bare arguments, then known symbols, so fractions and roots see
  // one-character operands.
  let out = braceBareArguments(tex).replace(/\\([A-Za-z]+)(?![A-Za-z])/g, (whole, name: string) => SYMBOLS[name] ?? whole)
  out = environments(out)
  for (let pass = 0; pass < 4; pass++) {
    out = out
      .replace(/\^\{([^{}]*)\}|\^([^\s{}\\(])/g, (w, a: string | undefined, b: string | undefined) => script(a ?? b ?? '', SUPERSCRIPT, '^'))
      .replace(/_\{([^{}]*)\}|_([^\s{}\\(])/g, (w, a: string | undefined, b: string | undefined) => script(a ?? b ?? '', SUBSCRIPT, '_'))
      .replace(/\\(?:mathbb|Bbb)\{(\w)\}/g, (w, c: string) => DOUBLE_STRUCK[c] ?? c)
      .replace(/\\(hat|bar|overline|tilde|vec|dot|ddot)\{([^{}]{1,2})\}/g, (w, accent: string, base: string) =>
        `${base}${ACCENTS[accent] ?? ''}`)
      .replace(/\\(?:mathbf|textbf)\{([^{}]*)\}/g, (w, a: string) => bold(a, false))
      .replace(/\\(?:boldsymbol|bm)\{([^{}]*)\}/g, (w, a: string) => bold(a, true))
      .replace(/\\(?:mathrm|mathit|mathsf|mathcal|mathtt|text|textrm|operatorname)\{([^{}]*)\}/g, '$1')
      .replace(/\\[dt]?frac\{([^{}]*)\}\{([^{}]*)\}/g, (w, a: string, b: string) => `${group(a)}/${group(b)}`)
      .replace(/\\sqrt\{([^{}]*)\}/g, (w, a: string) => `√${group(a)}`)
      .replace(/\\binom\{([^{}]*)\}\{([^{}]*)\}/g, (w, a: string, b: string) => `C(${a}, ${b})`)
      .replace(/\\(?:left|right|big|Big|bigg|Bigg)(?=[()[\]|.]|\\[{}|])/g, '')
  }
  out = out
    .replace(/\\([,;! ])/g, (w, name: string) => SYMBOLS[name] ?? '')
    .replace(/\\\|/g, '‖')
    .replace(/\\([{}$%&#_])/g, '$1')
    .replace(/\\([A-Za-z]+)/g, '$1')
    .replace(/[{}]/g, '')
    .replace(/[ \t]{2,}/g, ' ')
  return out.trim()
}

// Flattens matrix, cases, and alignment environments onto one line: cells
// joined by spaces, rows by "; ", matrices inside their delimiters.
function environments(tex: string): string {
  return tex.replace(/\\begin\{(\w+)\*?\}(?:\{[^{}]*\})?([\s\S]*?)\\end\{\1\*?\}/g, (w, name: string, body: string) => {
    const rows = body
      .split(/\\\\(?:\[[^\]]*\])?/)
      .map((row) => row.trim())
      .filter(Boolean)
    if (name in MATRIX_FENCES) {
      const [open, close] = MATRIX_FENCES[name] ?? ['', '']
      return `${open}${rows.map((row) => row.split('&').map((cell) => cell.trim()).join('  ')).join('; ')}${close}`
    }
    if (name === 'cases') {
      return `{ ${rows.map((row) => row.split('&').map((cell) => cell.trim()).join(' if ')).join('; ')}`
    }
    return rows.map((row) => row.replace(/&/g, '')).join(';  ')
  })
}

// Superscript and subscript characters, and combining marks, belong to the
// atom before them.
const ATTACHED = new RegExp(
  `[\\u0300-\\u036f\\u20d0-\\u20ff${[...new Set([...Object.values(SUPERSCRIPT), ...Object.values(SUBSCRIPT)])].filter((c) => !'*′'.includes(c)).join('')}]`,
  'gu',
)

function group(text: string): string {
  // One atom (a number, or a symbol with its scripts) needs no parentheses;
  // anything longer does, so 1/(2a) never reads as (1/2)a.
  const trimmed = text.trim()
  const atoms = trimmed.replace(ATTACHED, '')
  return /^(\d+(\.\d+)?|.)$/u.test(atoms) ? trimmed : `(${trimmed})`
}

function script(text: string, table: Record<string, string>, mark: string): string {
  const chars = [...text]
  if (chars.every((c) => table[c])) return chars.map((c) => table[c]).join('')
  if (chars.length === 1 || /^\(.*\)$/.test(text)) return `${mark}${text}`
  return `${mark}(${text})`
}
