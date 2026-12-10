---
name: debate
description: A reconciliation ledger for two AI claims — aluminium ground, instrument-black chrome, one measured ruling sheet.
colors:
  aluminium-ground: "#f1efe9"
  instrument-black: "#16191c"
  hairline: "#d8d5ce"
  ink: "#15181b"
  ink-dim: "#5f6368"
  on-dark: "#e8e6e1"
  status-agree: "#1e7a5a"
  status-conflict: "#b3261e"
  status-pending: "#8a5300"
  status-unreachable: "#5b6167"
  live-turn: "#f2a900"
typography:
  page-title:
    fontFamily: "Archivo, ui-sans-serif, system-ui, sans-serif"
    fontSize: "32px"
    fontWeight: 700
    lineHeight: 1.1
    letterSpacing: "-0.02em"
  room-title:
    fontFamily: "Archivo, ui-sans-serif, system-ui, sans-serif"
    fontSize: "20px"
    fontWeight: 700
    lineHeight: 1.2
    letterSpacing: "normal"
  body:
    fontFamily: "Archivo, ui-sans-serif, system-ui, sans-serif"
    fontSize: "15px"
    fontWeight: 400
    lineHeight: 1.5
    letterSpacing: "normal"
  row:
    fontFamily: "Archivo, ui-sans-serif, system-ui, sans-serif"
    fontSize: "13px"
    fontWeight: 400
    lineHeight: 1.5
    letterSpacing: "normal"
  meta:
    fontFamily: "Commit Mono, ui-monospace, SFMono-Regular, monospace"
    fontSize: "12px"
    fontWeight: 400
    lineHeight: 1.5
    letterSpacing: "normal"
    fontFeature: "tabular-nums"
  micro:
    fontFamily: "Commit Mono, ui-monospace, SFMono-Regular, monospace"
    fontSize: "11px"
    fontWeight: 400
    lineHeight: 1.5
    letterSpacing: "normal"
    fontFeature: "tabular-nums"
  button:
    fontFamily: "Archivo, ui-sans-serif, system-ui, sans-serif"
    fontSize: "14px"
    fontWeight: 600
    lineHeight: 1.4
    letterSpacing: "normal"
rounded:
  control: "2px"
  dot: "50%"
spacing:
  xs: "4px"
  sm: "8px"
  gutter: "12px"
  md: "16px"
  lg: "24px"
  xl: "32px"
  xxl: "48px"
  row: "28px"
  strip: "56px"
components:
  button-primary:
    backgroundColor: "{colors.ink}"
    textColor: "{colors.aluminium-ground}"
    rounded: "{rounded.control}"
    padding: "8px 16px"
    typography: "{typography.button}"
  button-ghost:
    backgroundColor: "transparent"
    textColor: "{colors.ink}"
    rounded: "{rounded.control}"
    padding: "8px 16px"
    typography: "{typography.button}"
  input-text:
    backgroundColor: "{colors.aluminium-ground}"
    textColor: "{colors.ink}"
    rounded: "{rounded.control}"
    padding: "8px 12px"
    typography: "{typography.body}"
  join-toggle:
    backgroundColor: "transparent"
    textColor: "{colors.ink-dim}"
    rounded: "{rounded.control}"
    padding: "2px 8px"
    typography: "{typography.micro}"
  service-strip:
    backgroundColor: "{colors.instrument-black}"
    textColor: "{colors.on-dark}"
    padding: "0 24px"
    height: "56px"
---

# Design System: debate

## Overview

**Creative North Star: "The Calibration Ledger"**

The room is a measurement record, not a conversation. Two claims arrive from two sides, and the page holds them against one another on a single ruled sheet: same key, same baseline, one spine down the middle. The material is the measurement and calibration print tradition — aluminium-toned paper, hairline rulings, tabular figures, status stamped in a fixed notation. "High-tech" here is the precision of the instrument record, not the glow of the instrument panel.

The ground stays light so the record can be read for minutes at a time. Instrument black is chrome, not a mode: the service strip, the verdict drawer, and the scrim behind it. Density is high and even. Every assertion row is the same height and the same type size; a conclusion earns no larger stage than the fact it rests on. Evidence codes sit in the row that uses them. Nothing important is one hover away.

Motion is scarce by design. Exactly one thing moves — a row settling into agreement — and its path is short enough to read as a mechanical click rather than an animation. **Key Characteristics:** aluminium ground with black chrome; two-channel status (symbol + colour, plus hatch for conflict); a central reconciliation spine; one fixed row rhythm; self-hosted Archivo and Commit Mono; no shadows, no glow, no instrument bezel.

## Colors

A paper-and-ink palette with four status inks; the only warm accent is the amber dot that marks a live room.

### Primary
- **Instrument Black** (#16191C): the service strip, the verdict modal body, and the scrim behind it. Never the page background.
- **Ink** (#15181B): primary text and the fill of primary buttons. A near-neighbour of Instrument Black, deliberately separate: one is a surface, one is a stroke.

### Secondary
- **Status Agree** (#1E7A5A): the filled ■, the settled notch, the joined presence label.
- **Status Conflict** (#B3261E): the ▲ mark and the 45° hatch tint. The only status with a second, non-colour channel.
- **Status Pending** (#8A5300): the ○ mark for pending and single-sided rows. Adapted from a lighter amber to clear 4.5:1 on the ground.
- **Status Unreachable** (#5B6167): the ! mark, the inactive dot, and overruled row text. Adapted from a lighter grey for the same reason.

### Tertiary
- **Live Turn** (#F2A900): an 8px dot beside the turn label only while a side actually holds the turn. Muted in the lobby, in terminal states, and while waiting for a decision. Not a general accent, not text, not a fill for anything larger than a dot.

### Neutral
- **Aluminium Ground** (#F1EFE9): page ground, column ground, input ground, event chip ground.
- **Hairline** (#D8D5CE): every 1px divider — board rules, row rules, column heads, legend, timeline, input strokes.
- **Ink Dim** (#5F6368): secondary text, labels, row metadata, timeline copy.
- **On Dark** (#E8E6E1): all text inside the service strip and the verdict modal.

### Named Rules
**The Instrument Black Rule.** #16191C is a surface with a job — service strip, verdict modal, modal scrim. It never becomes the page. There is no dark mode and no dark-by-default state.

**The Two-Channel Status Rule.** Every status is symbol plus colour: ■ 一致, ▲ 冲突, ○ 待定, ! 不可达, — 未采纳. Conflict adds a 45° hairline hatch so it survives greyscale and colour-blind reading. Colour alone never carries a status.

**The Amber Liveness Rule.** #F2A900 is the live-turn dot beside the turn label, and nothing else. It is never text, never a button or link colour, and never the sole indicator: the label names the actual state (等待 / P 该说话 / R 该说话 / 已锁定 / 需要裁决), and the dot is muted whenever no side holds the turn.

## Typography

**Display Font:** Archivo (self-hosted variable woff2, weights 400/600/700)
**Body Font:** Archivo (same file)
**Label/Mono Font:** Commit Mono (self-hosted variable woff2, 100–900)

**Character:** Archivo is the readable human record; Commit Mono is the machine's hand — room id, keys, codes, times, legend and service state. The pairing is a printed log with typed annotations in the margin.

### Hierarchy
- **Page Title** (700, 32px, 1.1, −0.02em): the create page's single heading; 26px under 600px. `text-wrap: balance`.
- **Room Title** (700, 20px, 1.2): the topic in the record head; wraps anywhere rather than truncating.
- **Body** (400, 15px, 1.5): default page and form text; the create lede caps at 60ch.
- **Row** (400, 13px): every assertion, in both columns, at one size.
- **Meta** (400, 12px, tabular): room id, round, turn, elapsed, role labels at 13px/600, presence, keys, evidence codes, timeline.
- **Micro** (400, 11px, tabular): legend, demo badge, event chips, join toggle.

### Named Rules
**The Fixed Row Size Rule.** Assertion text is 13px on a 28px rhythm in every row. Importance is carried by the status mark, never by type size, weight, or colour of the prose.

**The Tabular Record Rule.** Identifiers, values, times, keys and codes set in Commit Mono with tabular numerals. Prose sets in Archivo. A number never appears in the sans face.

**The Self-Hosted Rule.** Both faces ship as local woff2 with their licences beside them. No hosted font stylesheet, no third-party font request at runtime.

## Layout

A 56px instrument-black service strip spans the viewport. The room below it is capped at 1600px and padded 24px; the record head sits on a 64px minimum row holding room id, topic, demo badge, turn label, round, elapsed time, and the terminal actions (记录 when settled, 结束 while operable). The board is two equal columns separated by a 1px spine at 50%, each column keeping a 12px gutter on its spine side. Column heads are 32px tall with a hairline underline.

Rows repeat on a 28px height with 1px hairline separators. Within a row the field order is fixed: status mark, kind letter (F/N/C), key, assertion, evidence codes. The legend sits immediately below the board behind its own hairline. The timeline is a 48px single-line horizontal scroller pinned to the bottom by `margin-top: auto`; its 6px scrollbar is drawn in hairline grey.

The create page is a 720px column centred with a 64px top margin; the form is a 20px-gap grid with 3-column and 2-column rows that collapse to one column under 900px.

Under 900px the board stacks: the spine and notches disappear, the 12px gutters become 0, rows grow from fixed 28px to `min-height: 28px` and wrap their fields onto a second line instead of truncating. Under 600px page padding drops to 16px and the create title to 26px.

### Named Rules
**The Spine Rule.** The board is always two equal columns sharing one 1px spine. Same-keyed rows occupy the same position in both columns so the eye can read across; neither column is allowed to win width.

**The One Page Rule.** Verdict, evidence and timeline live on the room page. The only navigation away is the explicit export link.

## Elevation & Depth

There are no shadows anywhere in the build. Depth is conveyed by three things only: the instrument-black modal body floating on a `rgba(22, 25, 28, 0.72)` scrim, the hairline separation of surfaces, and the tonal step from ground to black chrome. Cards, toolbars and the join panel are all flat.

### Named Rules
**The Flat-By-Default Rule.** No `box-shadow`, no gradient, no glass. A panel earns separation with a 1px hairline or by sitting on the black scrim — never with a drop shadow.

## Shapes

Controls, chips, event pills and the modal use a 2px radius — enough to read as manufactured, not enough to read as a pill. The join panel is square-cornered (zero radius); only its command block keeps that 2px control radius. The only circles are the 8px status dots. The only perfect square is the 6px signature notch, centred on the spine edge of every row. Conflict rows carry a 45° repeating hairline hatch at 6px pitch; the legend swatch uses a denser 4px pitch so it reads at 20×10px.

### Named Rules
**The Two-Corner Rule.** 2px on controls, chips, event pills and the modal; 50% on dots; square on panels. No other radius enters the system.

## Components

### Service Strip
A 56px instrument-black bar, 24px side padding. The wordmark sets in Archivo 700 at 15px with 0.04em tracking. At the far right an 8px dot plus a Commit Mono 12px label states the service: muted while connecting, green when online, ochre when the stream breaks. The label always carries the meaning; the dot is the second channel.

### Buttons
- **Shape:** 2px radius, 1px border matching the fill.
- **Primary:** ink fill, aluminium text, 8px × 16px padding, Archivo 600 14px. Hover underlines with a 3px offset; active translates 1px down; disabled drops to 45% opacity and loses the underline.
- **Ghost:** transparent fill, ink text and 1px ink border; hover adds a 6% ink wash. Used for 记录, 结束, 关闭 and the modal's secondary action.
- **Small variants:** record-head actions shrink to 4px × 10px at 12px; the column-head 接入命令 toggle is 2px × 8px in 11px mono with a hairline border and dim text.

### Board Rows (Signature)
Each side is an ordered list under a 32px column head. A row is one 28px line: a 20px centred status cell, a 20px uppercase kind cell, a 44px key cell that ellipsis-truncates, the assertion text taking the remaining width with ellipsis, then one or more `⌗ CODE` evidence chips in 11px mono with a hairline border. The status cell's glyph is the notation — ■ ▲ ○ ! — not an icon.

A 6px square notch is absolutely positioned on the spine edge of every row: 1px hairline border, transparent fill. When the row's status settles, the matching status colour fills the notch (agree), outlines it (conflict, unreachable), or leaves it hollow (pending). When a row becomes agreed while on screen, both sides' content retracts 2px toward the spine and the mark fades up, over 140ms `cubic-bezier(.2,.8,.2,1)`. Nothing else on the page animates.

### Join Card
A square panel with a 1px hairline, 16px padding, 16px top margin, sitting under an unjoined column head. It explains the handoff in one dim line, shows the command in a 12px/1.6 mono block on white with a hairline, and offers one 复制 primary button. Once the side joins, the card is removed from view and the same command becomes reachable from the column head's 接入命令 toggle.

### Legend
An 11px mono line under the board, separated by a hairline, listing the five marks and one hatch swatch at 4px pitch. It is the only place the notation is explained; rows never repeat the words.

### Timeline
A 48px single-line footer with a 12px mono stream of `▏ HH:MM:SS event` entries. Human-triggered events set in ink 600, everything else in dim. Event pills on the board use the same 11px mono on a hairline-bordered 2px-radius chip.

### Verdict Modal
A fixed centred overlay: 72%-opaque instrument-black scrim, a `min(640px, 100%)` black body with 28px padding and 2px radius. Heading 18px; each disputed key is a fieldset with a 1px on-dark hairline and a 12px Commit Mono legend; 14px radio options; a 13px textarea that appears only when a lower-level choice needs a reason; a 13px error line mixed from conflict red and on-dark. The one action row carries 导出 and 关闭; the primary submit is on-dark fill with black text. All focus rings inside are on-dark.

### Create Form
A centred 720px column. Labels are 13px dim with a 4px gap above their control; text inputs are ground-filled, hairline-stroked, 2px radius, 8px × 12px padding; focus is a 2px ink outline at −1px offset. The submit is the primary button with a ▸ glyph.

## Do's and Don'ts

### Do:
- **Do** keep the page on the aluminium ground (#F1EFE9) and reserve instrument black (#16191C) for the service strip, verdict modal and scrim.
- **Do** encode every status twice: the fixed glyph (■ ▲ ○ ! —) plus colour, with the 45° hatch additionally marking conflict.
- **Do** keep every assertion row at 13px text on the 28px rhythm, with the fields in the order mark / kind / key / assertion / evidence.
- **Do** show evidence codes inside the row that cites them, at 11px mono with the `⌗` prefix.
- **Do** use 1px hairlines (#D8D5CE) for every separator, and 2px radius on controls, chips and the modal; the join panel stays square-cornered.
- **Do** set metadata, keys, codes and times in Commit Mono with tabular numerals.
- **Do** animate only a resolving row — 2px retract, notch hollow to solid, 140ms `cubic-bezier(.2,.8,.2,1)` — and remove that motion under `prefers-reduced-motion`.
- **Do** self-host Archivo and Commit Mono as woff2.
- **Do** use standard web controls (button, input, textarea, radio, fieldset) and style only type, colour, density and the spine.

### Don't:
- **Don't** introduce an instrument bezel, knobs, an LCD, simulated dials, neon glow, or a dark-by-default page.
- **Don't** use #F2A900 as text, as a link colour, or as the only sign of room state; it is an 8px dot beside a text label.
- **Don't** scale type by row importance or promote a conclusion above the facts it rests on.
- **Don't** add shadows, gradients, glass or blur; the only depth cue is the modal scrim.
- **Don't** collapse evidence into a drawer, a tooltip-only affordance, or a second page.
- **Don't** add a second textual status badge; the glyph and the spine notch are the two channels of one mark, not two announcements.
- **Don't** replace the fixed status glyphs with an icon set or emoji; ■ ▲ ○ ! — are the notation, and `⌗` is the evidence marker.
- **Don't** load fonts from a CDN or ship an icon font.
