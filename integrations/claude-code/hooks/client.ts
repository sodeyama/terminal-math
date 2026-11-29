// Talks to `tmath mod-render`: one call per drawn message batches every
// formula missing from the memory cache; concurrent draws share in-flight
// work; nothing is written to disk.

import type { EngineInterface } from 'claude-code'

export type Picture = { png: string; columns: number; rows: number; bytes: number }
export type Outcome = Picture | { code: string }
/** One formula to draw: display math, or inline math fitted to one row. */
export type Formula = { tex: string; display: boolean }

export type Settings = {
  binary: string
  color: string
  scale: number
  weight: number
  cell?: { w: number; h: number }
}

type Cell = { w: number; h: number }

const CACHE_LIMIT = 400
const CACHE_BYTES = 48 * 1024 * 1024
const MAX_ITEMS = 64
const TIMEOUT_MS = 10_000

const cache = new Map<string, Outcome>()
let cachedBytes = 0
const inflight = new Map<string, Promise<Outcome>>()
// Measured once per terminal width; a resize re-measures.
let measured: { columns: number; cell: Cell } | undefined
let isUnavailable = false

/** True once the binary failed to start in this session. */
export function unavailable(): boolean {
  return isUnavailable
}

/** Forgets everything (tests, and a settings change through a reload). */
export function reset(): void {
  cache.clear()
  inflight.clear()
  cachedBytes = 0
  measured = undefined
  measuring = undefined
  isUnavailable = false
}

/**
 * Renders the formulas, reusing cached and in-flight results. `columns` is
 * the drawable width in cells; `viewportColumns` keys the cell measurement.
 */
export async function renderAll(
  $: EngineInterface,
  formulas: readonly Formula[],
  settings: Settings,
  columns: number,
  viewportColumns: number,
): Promise<Outcome[]> {
  if (isUnavailable) return formulas.map(() => ({ code: 'unavailable' }))
  const measuredCell = settings.cell ?? (await measure($, settings, viewportColumns))
  if (!measuredCell) return formulas.map(() => ({ code: isUnavailable ? 'unavailable' : 'bad_response' }))
  const cell = oversampled(measuredCell)
  const keyOf = (formula: Formula) =>
    JSON.stringify([formula.tex, formula.display, cell.w, cell.h, settings.color, settings.scale, settings.weight, columns])

  const unique = new Map(formulas.map((formula) => [keyOf(formula), formula]))
  const missing = [...unique.values()].filter((formula) => !cache.has(keyOf(formula)) && !inflight.has(keyOf(formula)))
  for (let start = 0; start < missing.length; start += MAX_ITEMS) {
    const chunk = missing.slice(start, start + MAX_ITEMS)
    const batch = callTmath($, chunk, settings, cell, columns).then((result) => result.outcomes)
    chunk.forEach((formula, i) => {
      const key = keyOf(formula)
      const one = batch.then((outcomes) => outcomes[i] ?? { code: 'bad_response' })
      inflight.set(key, one)
      void one.then((outcome) => {
        inflight.delete(key)
        remember(key, outcome)
      })
    })
  }
  return Promise.all(
    formulas.map((formula) => {
      const key = keyOf(formula)
      return cache.get(key) ?? inflight.get(key) ?? Promise.resolve({ code: 'bad_response' })
    }),
  )
}

// A cell under 24 px tall is almost always reported in logical points (tmux
// on a Retina display): render it at twice the pixels. The picture covers
// the same columns and rows, so only its sharpness changes.
const LOGICAL_CELL_HEIGHT = 24

function oversampled(cell: Cell): Cell {
  const factor = cell.h < LOGICAL_CELL_HEIGHT ? 2 : 1
  return { w: cell.w * factor, h: cell.h * factor }
}

let measuring: Promise<Cell | undefined> | undefined

/**
 * The terminal's cell in device pixels, measured by `tmath mod-render` from
 * the Claude Code tty once per terminal width (an empty request), so every
 * cache key names a concrete cell.
 */
async function measure($: EngineInterface, settings: Settings, viewportColumns: number): Promise<Cell | undefined> {
  if (measured?.columns === viewportColumns) return measured.cell
  measuring ??= callTmath($, [], settings, undefined, 80)
    .then(({ cell }) => {
      if (cell) measured = { columns: viewportColumns, cell }
      return cell
    })
    .finally(() => {
      measuring = undefined
    })
  return measuring
}

async function callTmath(
  $: EngineInterface,
  formulas: readonly Formula[],
  settings: Settings,
  cell: Cell | undefined,
  columns: number,
): Promise<{ outcomes: Outcome[]; cell?: Cell }> {
  const request = {
    v: 1,
    items: formulas.map((formula, i) => ({ id: String(i), tex: formula.tex, display: formula.display })),
    ...(cell ? { cell } : {}),
    fg: settings.color,
    max_columns: Math.max(1, Math.min(255, columns)),
    em_scale: settings.scale,
    weight: settings.weight,
  }
  let stdout: string
  try {
    const run = await $.process.run([settings.binary, 'mod-render'], {
      stdin: JSON.stringify(request),
      timeoutMs: TIMEOUT_MS,
    })
    stdout = run.stdout
  } catch {
    // The binary is missing or did not finish: stop asking this session.
    isUnavailable = true
    return { outcomes: formulas.map(() => ({ code: 'unavailable' })) }
  }
  type Item = { id: string; ok: boolean; png?: string; columns?: number; rows?: number; code?: string }
  let response: { v?: number; error?: string; geometry?: { cell_w: number; cell_h: number }; items?: Item[] }
  try {
    response = JSON.parse(stdout)
  } catch {
    return { outcomes: formulas.map(() => ({ code: 'bad_response' })) }
  }
  if (response.error || !Array.isArray(response.items)) {
    return { outcomes: formulas.map(() => ({ code: response.error ?? 'bad_response' })) }
  }
  const geometry = response.geometry
  const measuredCell = geometry ? { w: geometry.cell_w, h: geometry.cell_h } : undefined
  const byId = new Map(response.items.map((item) => [item.id, item]))
  const outcomes = formulas.map((_, i): Outcome => {
    const item = byId.get(String(i))
    if (!item) return { code: 'bad_response' }
    if (!item.ok || !item.png || !item.columns || !item.rows) return { code: item.code ?? 'bad_response' }
    return { png: item.png, columns: item.columns, rows: item.rows, bytes: Math.floor((item.png.length * 3) / 4) }
  })
  return { outcomes, ...(measuredCell ? { cell: measuredCell } : {}) }
}

function remember(key: string, outcome: Outcome) {
  // A refused formula is not cached as long: drop failures past the limit first.
  cache.delete(key)
  cache.set(key, outcome)
  if ('png' in outcome) cachedBytes += outcome.png.length
  while (cache.size > CACHE_LIMIT || cachedBytes > CACHE_BYTES) {
    const oldest = cache.keys().next()
    if (oldest.done) break
    const dropped = cache.get(oldest.value)
    if (dropped && 'png' in dropped) cachedBytes -= dropped.png.length
    cache.delete(oldest.value)
  }
}
