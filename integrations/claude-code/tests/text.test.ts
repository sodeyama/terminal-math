import { expect, test } from 'claude-code/testing'

import { inlineToUnicode, texToUnicode } from '../hooks/inline'
import { split } from '../hooks/segment'

test('the segmenter finds every display form and keeps code verbatim', () => {
  const pieces = split(
    'a\n$$x$$\nb `$$no$$` c\n\\[y\\]\n\\begin{align*}z &= 1\\end{align*}\n```\n$$no$$\n```\n',
  )
  expect(pieces.filter((piece) => piece.kind === 'math').map((piece) => (piece.kind === 'math' ? piece.tex : '')))
    .toEqual(['x', 'y', '\\begin{align*}z &= 1\\end{align*}'])
  expect(pieces.map((piece) => (piece.kind === 'prose' ? piece.text : piece.source)).join('')).toBe(
    'a\n$$x$$\nb `$$no$$` c\n\\[y\\]\n\\begin{align*}z &= 1\\end{align*}\n```\n$$no$$\n```\n',
  )
})

test('inline math becomes Unicode and money stays money', () => {
  expect(inlineToUnicode('so $E = mc^2$ and $\\alpha_1 \\le \\beta$')).toBe('so E = mc² and α₁ ≤ β')
  expect(inlineToUnicode('costs $5 and $10 today')).toBe('costs $5 and $10 today')
  expect(inlineToUnicode('keep `$x$` as code')).toBe('keep `$x$` as code')
  // Display math, closed or still streaming, is not inline math.
  expect(inlineToUnicode('a $x$ b\n\n$$y = 1$$')).toBe('a x b\n\n$$y = 1$$')
  expect(inlineToUnicode('a $x$ b\n\n$$y = \\frac{1}{')).toBe('a x b\n\n$$y = \\frac{1}{')
  expect(texToUnicode('\\frac{a+b}{2} \\in \\mathbb{R}')).toBe('(a+b)/2 ∈ ℝ')
  expect(texToUnicode('\\hat{H} \\lvert\\Psi\\rvert^2')).toBe('H\u0302 |Ψ|²')
  expect(inlineToUnicode('the $\\hat{p} = -i\\hbar\\nabla$ term')).toBe('the p\u0302 = -iℏ∇ term')
  expect(texToUnicode('x = \\frac{-b \\pm \\sqrt{b^2 - 4ac}}{2a}')).toBe('x = (-b ± √(b² - 4ac))/(2a)')
  expect(texToUnicode('\\begin{bmatrix} 1 & 0 \\\\ 0 & 1 \\end{bmatrix}')).toBe('[1 0; 0 1]')
  expect(texToUnicode('\\int_{-\\infty}^{\\infty} e^{-x^2}\\,dx')).toBe('∫_(-∞)^∞ e^(-x²) dx')
})

test('bare arguments, bold vectors, and letter scripts read as math', () => {
  // The forms Claude often writes: arguments without braces.
  expect(texToUnicode('\\boldsymbol a_i=\\boldsymbol x_i^{(j)}-\\bar{\\boldsymbol x}^{(j)}')).toBe('𝒂ᵢ=𝒙ᵢ⁽ʲ⁾-𝒙̄⁽ʲ⁾')
  expect(texToUnicode('y_i-\\bar y=\\boldsymbol w^{\\mathsf T}\\boldsymbol a_i')).toBe('yᵢ-y\u0304=𝒘ᵀ𝒂ᵢ')
  expect(texToUnicode('\\boldsymbol w^{\\mathsf T}\\left(\\frac1{n_1-1}\\sum\\boldsymbol a_i\\boldsymbol a_i^{\\mathsf T}\\right)\\boldsymbol w'))
    .toBe('𝒘ᵀ(1/(n₁-1)∑𝒂ᵢ𝒂ᵢᵀ)𝒘')
  expect(texToUnicode('\\hat{\\boldsymbol w}=S^{-1}\\boldsymbol d')).toBe('𝒘̂=S⁻¹𝒅')
  expect(texToUnicode('\\frac12 + \\frac a b + \\sqrt2 + \\binom n k')).toBe('1/2 + a/b + √2 + C(n, k)')
  expect(texToUnicode('\\mathbf{x}^\\top \\mathbb R^n')).toBe('𝐱ᵀ ℝⁿ')
  // Inline math never reaches into a code span.
  expect(inlineToUnicode('costs $5 and $10, code `$x$`, math $\\boldsymbol a_i$ ok')).toBe(
    'costs $5 and $10, code `$x$`, math 𝒂ᵢ ok',
  )
})
