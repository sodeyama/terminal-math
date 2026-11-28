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
  sum: '∑', prod: '∏', int: '∫', oint: '∮', sqrt: '√',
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

const INLINE = /(`[^`\n]+`)|\$(?!\$)(?=\S)((?:\\.|[^$\n\\])+?)(?<=\S)\$(?!\d)/g

/** Replaces inline `$…$` math in Markdown prose with Unicode text. */
export function inlineToUnicode(markdown: string): string {
  return markdown.replace(INLINE, (whole, code: string | undefined, tex: string | undefined) =>
    code !== undefined || tex === undefined ? whole : texToUnicode(tex),
  )
}

/** A best-effort Unicode rendering of a short TeX formula. */
export function texToUnicode(tex: string): string {
  let out = tex
  for (let pass = 0; pass < 3; pass++) {
    out = out
      .replace(/\\(?:mathbb|Bbb)\{(\w)\}/g, (w, c: string) => DOUBLE_STRUCK[c] ?? c)
      .replace(/\\(hat|bar|overline|tilde|vec|dot|ddot)\{(\\?[A-Za-z]+)\}/g, (w, accent: string, base: string) =>
        `${base.startsWith('\\') ? (SYMBOLS[base.slice(1)] ?? base.slice(1)) : base}${ACCENTS[accent] ?? ''}`)
      .replace(/\\(?:mathbf|mathrm|mathit|mathsf|text|textbf|operatorname|boldsymbol)\{([^{}]*)\}/g, '$1')
      .replace(/\\frac\{([^{}]*)\}\{([^{}]*)\}/g, (w, a: string, b: string) => `${group(a)}/${group(b)}`)
      .replace(/\\sqrt\{([^{}]*)\}/g, (w, a: string) => `√${group(a)}`)
      .replace(/\\(?:left|right|big|Big|bigg|Bigg)(?=[()[\]|.]|\\[{}|])/g, '')
  }
  out = out
    .replace(/\\([A-Za-z]+|[,;! ])/g, (w, name: string) => SYMBOLS[name] ?? name)
    .replace(/\\([{}$%&#_])/g, '$1')
    .replace(/\^\{([^{}]*)\}|\^(\S)/g, (w, a: string | undefined, b: string | undefined) => script(a ?? b ?? '', SUPERSCRIPT, '^'))
    .replace(/_\{([^{}]*)\}|_(\S)/g, (w, a: string | undefined, b: string | undefined) => script(a ?? b ?? '', SUBSCRIPT, '_'))
    .replace(/[{}]/g, '')
  return out
}

function group(text: string): string {
  // A lone number or symbol needs no parentheses; anything longer does,
  // so 1/(2a) never reads as (1/2)a.
  return /^(\d+(\.\d+)?|[A-Za-z]|[^\x00-\x7f])$/.test(text) ? text : `(${text})`
}

function script(text: string, table: Record<string, string>, mark: string): string {
  const chars = [...text]
  return chars.every((c) => table[c]) ? chars.map((c) => table[c]).join('') : `${mark}(${text})`
}
