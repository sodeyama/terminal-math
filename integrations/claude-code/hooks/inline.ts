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
  lvert: '|', rvert: '|', vert: '|', mid: '|', lVert: '‖', rVert: '‖', Vert: '‖',
  quad: ' ', qquad: '  ', ',': ' ', ';': ' ', '!': '', ' ': ' ',
}

// Combining marks for accents over a single symbol.
const ACCENTS: Record<string, string> = {
  hat: '\u0302', bar: '\u0304', overline: '\u0304', tilde: '\u0303', vec: '\u20d7', dot: '\u0307', ddot: '\u0308',
}

const DOUBLE_STRUCK: Record<string, string> = { R: 'ℝ', N: 'ℕ', Z: 'ℤ', Q: 'ℚ', C: 'ℂ', P: 'ℙ', E: '𝔼' }

const SUPERSCRIPT: Record<string, string> = {
  '0': '⁰', '1': '¹', '2': '²', '3': '³', '4': '⁴', '5': '⁵', '6': '⁶', '7': '⁷', '8': '⁸',
  '9': '⁹', '+': '⁺', '-': '⁻', '=': '⁼', '(': '⁽', ')': '⁾', n: 'ⁿ', i: 'ⁱ', T: 'ᵀ',
}
const SUBSCRIPT: Record<string, string> = {
  '0': '₀', '1': '₁', '2': '₂', '3': '₃', '4': '₄', '5': '₅', '6': '₆', '7': '₇', '8': '₈',
  '9': '₉', '+': '₊', '-': '₋', '=': '₌', '(': '₍', ')': '₎', a: 'ₐ', e: 'ₑ', i: 'ᵢ', j: 'ⱼ',
  k: 'ₖ', n: 'ₙ', t: 'ₜ', x: 'ₓ',
}

// Code spans and display math (`$$…$$`, or an unclosed `$$…` while a reply
// streams) are matched first so their dollars are never read as inline math.
const INLINE = /(`[^`\n]+`|\$\$[\s\S]*?(?:\$\$|$))|\$(?!\$)(?=\S)((?:\\.|[^$\n\\])+?)(?<=\S)\$(?!\d)/g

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
  // Known symbols first, so fractions and roots see one-character operands.
  let out = tex.replace(/\\([A-Za-z]+)(?![A-Za-z])/g, (whole, name: string) => SYMBOLS[name] ?? whole)
  out = environments(out)
  for (let pass = 0; pass < 4; pass++) {
    out = out
      .replace(/\^\{([^{}]*)\}|\^([^\s{}\\(])/g, (w, a: string | undefined, b: string | undefined) => script(a ?? b ?? '', SUPERSCRIPT, '^'))
      .replace(/_\{([^{}]*)\}|_([^\s{}\\(])/g, (w, a: string | undefined, b: string | undefined) => script(a ?? b ?? '', SUBSCRIPT, '_'))
      .replace(/\\(?:mathbb|Bbb)\{(\w)\}/g, (w, c: string) => DOUBLE_STRUCK[c] ?? c)
      .replace(/\\(hat|bar|overline|tilde|vec|dot|ddot)\{([^{}]{1,2})\}/g, (w, accent: string, base: string) =>
        `${base}${ACCENTS[accent] ?? ''}`)
      .replace(/\\(?:mathbf|mathrm|mathit|mathsf|mathcal|text|textbf|textrm|operatorname|boldsymbol)\{([^{}]*)\}/g, '$1')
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
const ATTACHED = /[\u0300-\u036f\u20d0-\u20ff⁰¹²³⁴⁵⁶⁷⁸⁹⁺⁻⁼⁽⁾ⁿⁱᵀ₀₁₂₃₄₅₆₇₈₉₊₋₌₍₎ₐₑᵢⱼₖₙₜₓ]/g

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
  return chars.length === 1 ? `${mark}${text}` : `${mark}(${text})`
}
