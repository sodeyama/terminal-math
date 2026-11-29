# Configuration

`tmath render` and `tmath watch` read optional settings from one TOML file. The file is
never required and never written by `tmath` or the installer; create it by hand when you
want to change a default. The Claude Code mod has its own settings; see
[Claude Code mod](claude-code-mod.md#settings).

## Location

```text
$XDG_CONFIG_HOME/tmath/config.toml
```

When `XDG_CONFIG_HOME` is unset, the path is `~/.config/tmath/config.toml`.

## Example

```toml
# Typeset font size (pt) when no CLI flag or terminal auto-fit applies. Range: 10–24.
font_size_pt = 16.0

# Embedded CJK font slug. Currently supported: "m-plus-2".
cjk_font = "m-plus-2"

# Caps terminal auto-fit content width to font_size_pt × this value. Range: 10–60.
max_content_width_font_multiple = 28.0
```

## Keys

| Key | Type | Default | Description |
|-----|------|---------|-------------|
| `font_size_pt` | number | auto-fit / 14 | Typeset font size (10–24 pt) |
| `cjk_font` | string | `"m-plus-2"` | Embedded CJK font slug |
| `max_content_width_font_multiple` | number | `28` | Caps auto-fit width as `font_size_pt × multiple` (10–60) |

**Font size precedence** (highest first): `tmath render --font-size` / `tmath watch
--font-size` → `TMATH_FONT_SIZE_PT` → `config.toml` → terminal auto-fit → fixed
default.

An explicit `--content-width` is never capped by `max_content_width_font_multiple`; the cap
only narrows the auto-fit width.

## Environment variables

| Variable | Effect |
|---|---|
| `TMATH_FONT_SIZE_PT` | Font size override between the CLI flag and the config file |
| `TMATH_TMUX_TRANSPORT` | Inside tmux, force the `passthrough` (default) or `client-tty` graphics route |

## Invalid and unknown keys

A missing file is the normal case and is silent. A file that cannot be read or parsed, a value
of the wrong type or out of range, or an unknown key logs one warning that names only the key
(never its value) and is otherwise ignored; the other keys still apply. The `[agent]` table
written by releases before the product refocus is ignored without a warning.

## Privacy

The config file holds only small numeric and name settings. It never stores document text,
formulas, or rendered bytes.
