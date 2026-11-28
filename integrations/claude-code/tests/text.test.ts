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
  expect(texToUnicode('\\frac{a+b}{2} \\in \\mathbb{R}')).toBe('(a+b)/2 ∈ ℝ')
  expect(texToUnicode('\\hat{H} \\lvert\\Psi\\rvert^2')).toBe('H\u0302 |Ψ|²')
  expect(inlineToUnicode('the $\\hat{p} = -i\\hbar\\nabla$ term')).toBe('the p\u0302 = -iℏ∇ term')
})
