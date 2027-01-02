---
name: Central Brain
description: A lit status board for AI workers, where red always means that something needs you.
colors:
  navy: "#0d1b3e"
  navy-2: "#1a2c5b"
  navy-line: "#3a4f85"
  on-navy: "#f3f6fc"
  on-navy-2: "#b4c1de"
  yellow: "#ffcf1a"
  yellow-2: "#ffe070"
  dark-ink: "#0c1530"
  need: "#ff5a3c"
  run: "#4fcf8b"
  stuck: "#8fb4ff"
  idle: "#94a6cf"
  idle-fill: "#31446f"
  done: "#7488b8"
  done-fill: "#1c2c58"
  on-done-fill: "#ccd7ef"
  ground: "#e8edf5"
  ground-dark: "#080f22"
  surface: "#ffffff"
  surface-dark: "#121d3b"
  sunk: "#eef2f8"
  sunk-dark: "#0b142b"
  line: "#c2cddf"
  line-dark: "#2c3d6b"
  edge: "#76859f"
  edge-dark: "#6e82b4"
  ink: "#0f1830"
  ink-dark: "#edf2fb"
  ink-2: "#465372"
  ink-2-dark: "#aebbd8"
  need-ink: "#b3290e"
  need-ink-dark: "#ff8f76"
  run-ink: "#0a6638"
  run-ink-dark: "#6fdca1"
  stuck-ink: "#2450b0"
  stuck-ink-dark: "#a5c3ff"
  pri: "#0d1b3e"
  pri-dark: "#ffcf1a"
  pri-hover: "#24376b"
  pri-hover-dark: "#ffe070"
  on-pri: "#ffffff"
  on-pri-dark: "#0c1530"
  focus: "#1d5fe0"
  focus-dark: "#8fb4ff"
typography:
  display:
    fontFamily: "Overpass, system-ui, sans-serif"
    fontSize: "1.75rem"
    fontWeight: 800
    lineHeight: 1.2
  headline:
    fontFamily: "Overpass, system-ui, sans-serif"
    fontSize: "1.4375rem"
    fontWeight: 800
    lineHeight: 1.2
  title:
    fontFamily: "Overpass, system-ui, sans-serif"
    fontSize: "1.1875rem"
    fontWeight: 700
    lineHeight: 1.2
  body:
    fontFamily: "Overpass, system-ui, sans-serif"
    fontSize: "1rem"
    fontWeight: 400
    lineHeight: 1.45
    fontFeature: "tnum"
  label:
    fontFamily: "Overpass, system-ui, sans-serif"
    fontSize: "0.8125rem"
    fontWeight: 600
    lineHeight: 1.45
  tile-count:
    fontFamily: "Overpass, system-ui, sans-serif"
    fontSize: "1.4375rem"
    fontWeight: 900
    lineHeight: 1.2
  tile-text:
    fontFamily: "Overpass, system-ui, sans-serif"
    fontSize: "0.875rem"
    fontWeight: 700
    lineHeight: 1.2
  code:
    fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace"
    fontSize: "0.8125rem"
    fontWeight: 400
    lineHeight: 1.5
rounded:
  r: "4px"
spacing:
  tile-gap: "4px"
  control-gap: "8px"
  card-gap: "12px"
  card-pad: "16px"
  page-phone: "16px"
  page: "28px"
components:
  button-primary:
    backgroundColor: "{colors.pri}"
    textColor: "{colors.on-pri}"
    rounded: "{rounded.r}"
    padding: "9px 18px"
    height: "46px"
  button-primary-hover:
    backgroundColor: "{colors.pri-hover}"
  button-primary-dark:
    backgroundColor: "{colors.pri-dark}"
    textColor: "{colors.on-pri-dark}"
  button-secondary:
    backgroundColor: "transparent"
    textColor: "{colors.ink}"
    rounded: "{rounded.r}"
    padding: "9px 18px"
    height: "46px"
  button-secondary-hover:
    backgroundColor: "{colors.sunk}"
  button-new-goal:
    backgroundColor: "{colors.yellow}"
    textColor: "{colors.dark-ink}"
    rounded: "{rounded.r}"
    padding: "9px 18px"
    height: "46px"
  button-new-goal-hover:
    backgroundColor: "{colors.yellow-2}"
  field:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.ink}"
    rounded: "{rounded.r}"
    padding: "10px 12px"
    height: "46px"
  side-item:
    textColor: "{colors.on-navy}"
    rounded: "{rounded.r}"
    padding: "8px 10px"
    height: "44px"
  side-item-hover:
    backgroundColor: "{colors.navy-2}"
  side-item-current:
    backgroundColor: "{colors.on-navy}"
    textColor: "{colors.dark-ink}"
  needs-count:
    backgroundColor: "{colors.need}"
    textColor: "{colors.dark-ink}"
    rounded: "{rounded.r}"
    padding: "0 14px"
    height: "44px"
  decision-card:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.ink}"
    rounded: "{rounded.r}"
    padding: "16px"
  state-label-needs:
    backgroundColor: "{colors.need}"
    textColor: "{colors.dark-ink}"
    rounded: "{rounded.r}"
    padding: "5px 12px 5px 8px"
  tile-needs:
    backgroundColor: "{colors.need}"
    textColor: "{colors.dark-ink}"
    typography: "{typography.tile-text}"
    padding: "8px 9px 7px"
    height: "104px"
  tile-running:
    backgroundColor: "{colors.run}"
    textColor: "{colors.dark-ink}"
  tile-stuck:
    backgroundColor: "{colors.stuck}"
    textColor: "{colors.dark-ink}"
  tile-idle:
    backgroundColor: "{colors.idle-fill}"
    textColor: "#ffffff"
  tile-done:
    backgroundColor: "{colors.done-fill}"
    textColor: "{colors.on-done-fill}"
  toast:
    backgroundColor: "{colors.ink}"
    textColor: "{colors.ground}"
    rounded: "{rounded.r}"
    padding: "12px 16px"
  toast-bad:
    backgroundColor: "{colors.yellow}"
    textColor: "{colors.dark-ink}"
---

# Design System: Central Brain

## Overview

**Creative North Star: "The Lit Status Board"**

Central Brain looks like a control panel with lamps. The panel is midnight navy. The controls are safety yellow. Each goal lights up in the flat colour of its state. One look shows which goal stopped for you, and you answer it in the same place.

The system has two overviews of the same data. A phone shows a board of filled tiles. A wide screen shows a ring for each state, and a line for each goal that branches from the ring. Both use the same state rules, the same icons and the same words.

The navy panels and the state colours stay the same in light and dark themes. Only the reading surfaces change: page ground, cards, fields and body text. The product is a work tool. Its visuals and its words come from panels, lamps and lines, and from no other theme.

**Key Characteristics:**
- Navy panels, yellow controls, flat state colours.
- Red is reserved for what needs the user.
- Each state has a colour, an icon and a word.
- One sans family carries all text except code.
- Flat surfaces with 4px corners and no drop shadows.
- Success criteria appear as points on a line.

## Colors

The palette is a dark navy base, one yellow accent and a small set of state colours. In the frontmatter, a `-dark` suffix gives the dark-theme value of the CSS variable with the same base name.

### Primary
- **Midnight Navy** (#0d1b3e): The sidebar, the home overview, the phone tab bar and the user's own chat messages in the light theme. It is also the primary button in the light theme.
- **Raised Navy** (#1a2c5b): Hover on navy, and the search field in the sidebar.
- **Navy Line** (#3a4f85): Dividers and quiet outlines on navy.
- **Panel White** (#f3f6fc): Main text on navy, the current sidebar item and the points of met criteria on navy.
- **Panel Mist** (#b4c1de): Secondary text on navy.

### Secondary
- **Safety Yellow** (#ffcf1a): The New goal button, the phone header, the selected filter, the current tab, notices and text selection. It is the primary button in the dark theme.
- **Pale Yellow** (#ffe070): Hover on yellow buttons.
- **Dark Ink** (#0c1530): All text on yellow, red, green and blue fills.

### Tertiary
- **Needs-You Red** (#ff5a3c): Goals, counts and cards that wait for the user.
- **Running Green** (#4fcf8b): A worker runs.
- **Stuck Blue** (#8fb4ff): A blocked goal, a failed worker or a failed criterion.
- **Idle Slate** (#94a6cf) and **Idle Fill** (#31446f): No worker runs. The first value draws lines, the second fills tiles and state labels. The fill is a literal in the CSS, not a variable.
- **Finished Slate** (#7488b8) and **Finished Fill** (#1c2c58): The first value draws lines for done, failed and cancelled goals. The second fills done tiles only, with text in #ccd7ef. The fill is a literal in the CSS.
- **State inks** (`need-ink`, `run-ink`, `stuck-ink`): State colours for text, criteria lines and points on page surfaces. Each has a light and a dark value.

### Neutral
- **Ground** (#e8edf5, dark #080f22): The page behind cards and text.
- **Surface** (#ffffff, dark #121d3b): Cards, fields and evidence boxes.
- **Sunk** (#eef2f8, dark #0b142b): Commands inside cards, and hover on secondary buttons.
- **Line** (#c2cddf, dark #2c3d6b): Dividers.
- **Edge** (#76859f, dark #6e82b4): Borders of buttons and fields.
- **Ink** (#0f1830, dark #edf2fb) and **Second Ink** (#465372, dark #aebbd8): Main and secondary text.
- **Focus Blue** (#1d5fe0, dark #8fb4ff): The focus outline on page surfaces. On navy the outline is yellow. On yellow it is Dark Ink.

### Named Rules
**The Red Means You Rule.** Red appears only where the user must act, or on a detail of that request such as high risk. Errors and failed checks never use red. A failed check is blue, and an error message is yellow.

**The Three Signals Rule.** A state always shows a colour, an icon and a word. Remove the colour, and the state must still be clear.

**The Dark Ink Rule.** Text on yellow, red, green and blue fills is always Dark Ink (#0c1530), never white.

## Typography

**Display, Body and Label Font:** Overpass (with system-ui, sans-serif), one variable file in `web/fonts/`, weights 400 to 900.
**Code Font:** ui-monospace (with SFMono-Regular, Menlo, monospace).

Overpass is sturdy and clear at small sizes. Weight and size set the order of importance. All text uses tabular numbers, so counts line up. The font face overrides the ascent (95%) and descent (31%) to centre capitals in buttons and rows.

### Hierarchy
- **Display** (800, 1.75rem, 1.2): The page title, and the goal title on wide screens.
- **Headline** (800, 1.4375rem, 1.2): Section headings, and the goal title on a phone.
- **Title** (700, 1.1875rem, 1.2): Decision titles and questions. State headings, the brand name and the phone header use the same size at 800.
- **Body** (400, 1rem, 1.45): All reading text. Buttons use 700, field labels use 600.
- **Label** (600, 0.8125rem, 1.45): Times, facts, sidebar headings and tab names. Plain facts use 400.
- **Tile Count** (900, 1.4375rem, 1.2): The criteria count on a tile. This is the only use of 900.
- **Tile Text** (700, 0.875rem, 1.2): The goal title on a tile, at most two lines. The state word uses 800. Evidence and the phone filters use the same size. Evidence is 400 with a line height of 1.45.
- **Code** (400, 0.8125rem, 1.5): Commands and code blocks only.

### Named Rules
**The Sentence Case Rule.** All interface text uses sentence case. No label uses capitals or extra letter spacing for effect.

## Layout

A fixed shell holds all pages: a 248px navy sidebar and a flexible main area. Page padding is 28px on wide screens and 16px on a phone. Controls sit 8px apart, and cards sit 12px apart. Spacing values are literals in the CSS, not variables.

- **860px and below:** The sidebar becomes a drawer (86vw, at most 330px). A yellow header stays at the top, and a 64px tab bar stays at the bottom. Goals appear as tiles in a grid with columns of at least 118px and gaps of 4px. Decisions follow the board.
- **861px and above:** Goals appear as rings and lines. Each row is 76px high. Below 1180px, decisions sit above the overview.
- **1100px and above:** The goal page has two columns. Decisions and activity use the left one. The contract uses the right one (400px, gap 48px).
- **1180px and above:** The home page has a decision column on the right (384px). It starts at the top edge. When a notice bar shows, it starts below the bar.

The goal page is at most 1240px wide. The list of decisions is at most 720px, and the new goal form is at most 600px. On the goal page, the message box stays at the bottom edge and replaces the phone tab bar. Fixed bars add the safe-area insets of the phone.

### Named Rules
**The Waiting First Rule.** What waits for the user comes first in every group order. On the phone, the board shows at most 6 tiles while decisions wait, so the first decision stays on the first screen.

**The 44 Rule.** Main controls, the evidence toggle and the goal links in decision cards are at least 44px high. Buttons and fields are at least 46px high.

## Elevation & Depth

The system is flat. It has no drop shadows, gradients or blur. Depth comes from tone: navy panels, page ground, card surface and sunk code boxes. A 2px red border, not a shadow, lifts a decision card.

An inset outline (`inset 0 0 0 2px`) marks failed and cancelled goals, so they look unlit. A flat scrim (`rgb(4 9 22 / .6)`) sits behind the open drawer.

### Named Rules
**The Flat Lamp Rule.** A lit state is one flat fill. It has no glow and no gradient.

## Shapes

Corners are nearly square (4px) on buttons, fields, cards, labels and toasts. Board tiles have square corners and 4px gaps, so they read as one panel. Circles belong to the state rings, the criteria points and the small red dot on the Needs you tab.

Lines are 6px thick. A goal line leaves the vertical line of its group at 45 degrees and then runs level. Control borders are 1.5px. Icons are drawn on a 20px grid with 2px strokes and square ends, and they take the colour of the text.

## Components

### Buttons
Buttons are solid, plain and easy to hit.
- **Shape:** 4px corners, at least 46px high, padding 9px 18px, weight 700, 1.5px border.
- **Primary:** Navy with white text in the light theme. Yellow with Dark Ink in the dark theme. Hover uses `pri-hover`.
- **Secondary:** Transparent with an Edge border. Hover adds the Sunk fill and an Ink border.
- **New goal:** Yellow in both themes, because it sits on navy.
- **Text button:** Underlined, weight 700, no border.
- **States:** Press moves the button down by 1px. Focus shows a 3px outline with a 2px offset. Disabled uses 55% opacity. Colour changes take 0.15s.

### Filters
Filters are text with a 4px underline. The selected filter has Panel White text and a yellow line. Hover shows a Navy Line underline. Each filter shows its goal count. On the page ground (Memory), the filters use ink colours and a Primary underline, and wrap on a phone.

### State Labels
A state label is a flat block with an icon and a word, weight 800. Needs you, running and stuck use their state fill with Dark Ink. Idle and done use Idle Fill with white. Failed and cancelled use only an inset outline.

### Decision Card
The decision card is the most important surface. It has a 2px red border, a Surface fill, 16px padding (14px on a phone) and 12px gaps. The title comes first, then the goal, the tool and the risk. The full request follows in a Sunk code box. Allow and Deny share one row. An optional note opens in place. A question shows its recommended answer and an Accept button.

### Inputs / Fields
Fields use the Surface fill, a 1.5px Edge border, 4px corners and at least 46px of height. The label sits above the field at weight 600. Hover makes the border Ink. Focus uses the common outline. Messages about missing input appear in a toast.

### Navigation
- **Sidebar:** Items are 44px high. The current item is Panel White with Dark Ink. A red block shows what waits, and a plain number shows the total.
- **Phone tabs:** Six items (Board, Needs you, Audit, Memory, Find, New) with an icon above a word. The current tab is yellow. A 10px red dot marks Needs you while a decision waits.
- **Phone header:** Yellow in both themes, with the decision count in a Dark Ink block.

### State Tile
A tile is one lit cell of the phone board: 104px high, flat fill, square corners. It shows the criteria count and the icon at the top, the goal title in the middle and the state word at the bottom. Failed and cancelled tiles are navy with an inset outline.

### Criteria Line
The criteria line is the signature component. Each point is one success criterion.
- **Overview row:** A 6px line in the state colour with 16px points. Met points are filled Panel White. Open points are hollow. The line is at full strength up to the last met point, and at 60% after it. A row shows at most 24 points. The count in words is always next to it.
- **Goal page:** The line is vertical with 26px points. The line and the open points use the state inks. The line is at full strength after a met point, and at 40% after any other point. A met point is filled with Ink and has a check. A failed point is filled with `stuck-ink` and has a cross in the Ground colour. The claim, the verdict and the evidence sit beside each point.

### Memory Entry
A flat row between 1px lines, at most 720px wide. The first line has the type icon and word, then the project and the date. The entry text is 600; reasons and fixes follow with a bold label. Text longer than four lines is cut, and **Show all** opens it. A failure shows Solved (green, check) or Not solved (blue, stuck icon), never red.

### Notices and Toasts
A toast is an Ink block with Ground text. An error toast is yellow with an alert icon. Only the newest toast shows. A bar at the top reports a lost connection or new activity, and it offers one action.

### Motion
A goal that changes state fades in over 0.24s. A toast fades in over 0.18s. The phone drawer slides for 0.2s. Loading blocks pulse slowly between 12% and 26% opacity. With reduced motion, all of these stop.

## Do's and Don'ts

### Do:
- **Do** keep Needs-You Red (#ff5a3c) for items that wait for the user.
- **Do** show a colour, an icon and a word for every state.
- **Do** use Dark Ink (#0c1530) on yellow, red, green and blue fills.
- **Do** use the state inks for coloured text, lines and points on page surfaces. The bright state colours are for fills, borders and text on navy.
- **Do** place evidence directly below the claim that it proves.
- **Do** show the full request above Allow and Deny.
- **Do** keep main controls at least 44px high, and show the 3px focus outline.
- **Do** use the same terms everywhere: goal, criterion, evidence, worker, decision.

### Don't:
- **Don't** use red for errors, failed checks or decoration.
- **Don't** add drop shadows, gradients, glow or blur.
- **Don't** use more than 4px of corner radius. Circles are only for rings, points and the red dot.
- **Don't** set interface text in the code font. It is for commands and code.
- **Don't** add a second type family for headings.
- **Don't** add continuous motion to a running goal. A worker that runs is quiet.
- **Don't** borrow words or images from another subject to explain the lines. Name what they show: goals, states and criteria.
