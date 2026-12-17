// Ariadne design tokens: the single source for tokens.json, tokens.css and tokens-preview.html.
// Colour values come from .pHive/brand/brand-system.yaml (brand roles) and ui/app/globals.css plus the
// component-scoped tokens in ui/app/components/{graph,ScreenshotOverlay}.css (unchanged roles).
// status: keep = same name and value as globals.css; changed = same name, new value; new = new name.

export const colorGroups = [
  ['surface', 'Surfaces'],
  ['text', 'Text'],
  ['line', 'Lines and borders'],
  ['brand', 'Brand: Rose Madder, the thread'],
  ['pantheon', 'Pantheon family: brass and verdigris'],
  ['action', 'Actions, links, selection, focus'],
  ['status', 'Status (badges): base, background, text'],
  ['data', 'Data palettes: relative, score and their inks'],
  ['graph', 'Graph and screenshot overlay'],
];

// [key, group, light, dark, status, usage]
export const colors = [
  ['paper', 'surface', '#eaecec', '#14171a', 'keep', 'Page background.'],
  ['paper-raised', 'surface', '#f4f5f5', '#1b1f22', 'keep', 'Panels, cards, tables, topbar, inputs.'],

  ['ink', 'text', '#1e2225', '#e7e9ea', 'keep', 'Body text, headings, icons, logo ink strokes.'],
  ['ink-soft', 'text', '#454c51', '#b6bcc0', 'keep', 'Secondary text, descriptions.'],
  ['steel-text', 'text', '#5a636c', '#98a1a8', 'keep', 'Uppercase mono labels, eyebrows, captions, table headers, disabled text.'],

  ['steel', 'line', '#6b7580', '#838d95', 'keep', 'Non-text UI lines: table header rule, tag border, disabled dashed border, no-value outline.'],
  ['steel-faint', 'line', '#b7bfc4', '#3a4046', 'keep', 'Faint decorative steel (Pantheon baseline). Decorative only.'],
  ['hair', 'line', '#c7cdd0', '#30363b', 'keep', 'Decorative 1px dividers. Never the only boundary of a control.'],
  ['field-border', 'line', '#6b7580', '#838d95', 'keep', 'Input and control boundaries (3:1).'],

  ['madder', 'brand', '#932c66', '#e48dbf', 'new', 'Non-text: the thread line, active-tab underline, primary button fill, logo thread and node.'],
  ['madder-text', 'brand', '#932c66', '#e48dbf', 'new', 'Rose Madder text: links, active-tab label, "the way through" emphasis. Same value as madder; separate role, as brass / brass-text.'],
  ['madder-soft', 'brand', '#f5e2ec', '#2d1c27', 'new', 'Madder Wash: current step of a guided route, brand callouts. Not selection (that is verdigris-soft).'],
  ['on-madder', 'brand', '#ffffff', '#14171a', 'new', 'Text and icons on a madder fill.'],

  ['brass', 'pantheon', '#a8783a', '#c99a5c', 'keep', 'Non-text only: focus ring, outline-button border, notice rule, eyebrow hairline.'],
  ['brass-text', 'pantheon', '#7d5622', '#c99a5c', 'keep', 'Brass text: Pantheon cross-links ("Open in Portunus"), outline-button label.'],
  ['on-brass-text', 'pantheon', '#ffffff', '#14171a', 'new', 'Text on a brass-text fill (Pantheon solid button, if one is kept).'],
  ['verdigris', 'pantheon', '#4c7a72', '#6fa89d', 'keep', 'Verdigris fill / line (non-text).'],
  ['verdigris-text', 'pantheon', '#3c665f', '#6fa89d', 'keep', 'Secondary links, "on this route" markers, selection text.'],
  ['verdigris-soft', 'pantheon', '#dbe6e3', '#202b29', 'keep', 'Selected row, details side panel.'],

  ['btn-solid-bg', 'action', '#932c66', '#e48dbf', 'changed', 'Solid primary button fill. Was brass-text (#7d5622 / #c99a5c); now Rose Madder per the brand.'],
  ['btn-solid-ink', 'action', '#ffffff', '#14171a', 'keep', 'Label on the solid primary button (= on-madder).'],
  ['link', 'action', '#932c66', '#e48dbf', 'new', 'Default link colour (= madder-text). globals.css a {} uses brass-text today.'],
  ['link-pantheon', 'action', '#7d5622', '#c99a5c', 'new', 'Cross-links to other Pantheon gods (= brass-text).'],
  ['tab-active', 'action', '#932c66', '#e48dbf', 'new', 'Active tab underline and label (= madder). .tab[aria-current] uses brass today.'],
  ['thread', 'action', '#932c66', '#e48dbf', 'new', 'The highlighted route: graph route, guide next-step ring, crawl progress line.'],
  ['selection-bg', 'action', '#dbe6e3', '#202b29', 'new', 'Selected row / item background (= verdigris-soft).'],
  ['focus-ring-color', 'action', '#a8783a', '#c99a5c', 'new', 'Focus ring (= brass), the same on every Pantheon god.'],

  ['ok', 'status', '#3e8464', '#62b18c', 'keep', 'Done / pass, non-text (icon, line).'],
  ['ok-bg', 'status', '#e3ede7', '#1d2b24', 'keep', 'Done badge background.'],
  ['ok-text', 'status', '#2c6449', '#62b18c', 'keep', 'Done badge text.'],
  ['warn', 'status', '#b8842a', '#d6a94d', 'keep', 'Warning, non-text.'],
  ['warn-bg', 'status', '#f1e6d2', '#2c2517', 'keep', 'Cancel-requested / unfinished / stale badge background.'],
  ['warn-text', 'status', '#7a5510', '#d6a94d', 'keep', 'Warning badge text.'],
  ['request', 'status', '#3d6fa8', '#7ba3d0', 'keep', 'Running / in flight, non-text.'],
  ['request-bg', 'status', '#dde6ef', '#1c2733', 'keep', 'Running badge background.'],
  ['request-text', 'status', '#2f5a8c', '#7ba3d0', 'keep', 'Running badge text.'],
  ['neutral-state', 'status', '#7c848b', '#9aa2a8', 'keep', 'Queued / cancelled, non-text.'],
  ['neutral-state-bg', 'status', '#e4e6e8', '#23272a', 'keep', 'Queued / cancelled / not-measured badge background.'],
  ['neutral-text', 'status', '#565e65', '#9aa2a8', 'keep', 'Neutral badge text.'],
  ['crit', 'status', '#b4453c', '#d97b72', 'keep', 'Critical / failed, non-text. Always with an icon and a word.'],
  ['crit-bg', 'status', '#f2e0de', '#2c1e1c', 'keep', 'Failed badge background.'],
  ['crit-text', 'status', '#9a342c', '#d97b72', 'keep', 'Failed badge text, error messages.'],

  ['relative-q1', 'data', '#7caae5', '#195090', 'keep', 'Relative (within-set quantile) Q1, blue ramp. Ink: scale-ink-a.'],
  ['relative-q2', 'data', '#5c93d9', '#2e69b2', 'keep', 'Relative Q2. Ink: scale-ink-a.'],
  ['relative-q3', 'data', '#2f70bf', '#4f8bd6', 'keep', 'Relative Q3. Ink: scale-ink-b.'],
  ['relative-q4', 'data', '#115096', '#77abec', 'keep', 'Relative Q4. Ink: scale-ink-b.'],
  ['relative-q5', 'data', '#013368', '#a5cafb', 'keep', 'Relative Q5. Ink: scale-ink-b.'],
  ['score-1', 'data', '#e3905f', '#7c3e15', 'keep', 'Score step 1, orange ramp. Ink: scale-ink-a.'],
  ['score-2', 'data', '#d47539', '#a24e10', 'keep', 'Score step 2. Ink: scale-ink-a.'],
  ['score-3', 'data', '#ae520a', '#cb6d30', 'keep', 'Score step 3. Ink: scale-ink-b.'],
  ['score-4', 'data', '#813a02', '#e88e59', 'keep', 'Score step 4. Ink: scale-ink-b.'],
  ['score-5', 'data', '#552400', '#fdb48c', 'keep', 'Score step 5. Ink: scale-ink-b.'],
  ['scale-ink-a', 'data', '#1e2225', '#ffffff', 'keep', 'Text on data steps 1-2.'],
  ['scale-ink-b', 'data', '#ffffff', '#14171a', 'keep', 'Text on data steps 3-5.'],

  ['graph-node-fill', 'graph', '#dfe3e5', '#3a4249', 'keep', 'Neutral graph node fill (no colour-by). From components/graph.css.'],
  ['graph-edge-performed', 'graph', '#0072b2', '#56b4e9', 'keep', 'Okabe-Ito blue, solid line: a performed edge.'],
  ['graph-edge-inferred', 'graph', '#d55e00', '#e69f00', 'keep', 'Okabe-Ito vermillion / orange, dashed line: an inferred edge.'],
  ['ov-ink', 'graph', '#1e2225', '#1e2225', 'keep', 'Screenshot-overlay outline ink. Theme-independent: it sits on screenshot pixels.'],
  ['ov-halo', 'graph', '#ffffff', '#ffffff', 'keep', 'Screenshot-overlay 1px halo. Theme-independent.'],
];

// Contrast pairs: [kind, fg, bg, note]. text >= 4.5, ui >= 3.
export const pairs = [
  ['text', 'ink', 'paper'], ['text', 'ink', 'paper-raised'], ['text', 'ink', 'verdigris-soft'], ['text', 'ink', 'madder-soft'],
  ['text', 'ink-soft', 'paper'], ['text', 'ink-soft', 'paper-raised'], ['text', 'ink-soft', 'verdigris-soft'], ['text', 'ink-soft', 'madder-soft'],
  ['text', 'steel-text', 'paper'], ['text', 'steel-text', 'paper-raised'], ['text', 'steel-text', 'verdigris-soft'], ['text', 'steel-text', 'madder-soft'],
  ['text', 'madder-text', 'paper'], ['text', 'madder-text', 'paper-raised'], ['text', 'madder-text', 'madder-soft'], ['text', 'madder-text', 'verdigris-soft', 'link in a selected row'],
  ['text', 'on-madder', 'madder', 'solid primary button (btn-solid-ink on btn-solid-bg)'],
  ['text', 'brass-text', 'paper'], ['text', 'brass-text', 'paper-raised'], ['text', 'brass-text', 'verdigris-soft'], ['text', 'on-brass-text', 'brass-text'],
  ['text', 'verdigris-text', 'paper'], ['text', 'verdigris-text', 'paper-raised'], ['text', 'verdigris-text', 'verdigris-soft'],
  ['text', 'ok-text', 'ok-bg', 'badge'], ['text', 'ok-text', 'paper-raised'],
  ['text', 'warn-text', 'warn-bg', 'badge'], ['text', 'warn-text', 'paper-raised'],
  ['text', 'request-text', 'request-bg', 'badge'], ['text', 'request-text', 'paper-raised'],
  ['text', 'neutral-text', 'neutral-state-bg', 'badge'], ['text', 'neutral-text', 'paper-raised'],
  ['text', 'crit-text', 'crit-bg', 'badge'], ['text', 'crit-text', 'paper'], ['text', 'crit-text', 'paper-raised'],
  ['text', 'scale-ink-a', 'relative-q1'], ['text', 'scale-ink-a', 'relative-q2'], ['text', 'scale-ink-b', 'relative-q3'], ['text', 'scale-ink-b', 'relative-q4'], ['text', 'scale-ink-b', 'relative-q5'],
  ['text', 'scale-ink-a', 'score-1'], ['text', 'scale-ink-a', 'score-2'], ['text', 'scale-ink-b', 'score-3'], ['text', 'scale-ink-b', 'score-4'], ['text', 'scale-ink-b', 'score-5'],
  ['text', 'ov-ink', 'ov-halo', 'overlay tag'],
  ['ui', 'madder', 'paper', 'thread line, active tab'], ['ui', 'madder', 'paper-raised'], ['ui', 'madder', 'madder-soft', 'current-step rule'], ['ui', 'madder', 'verdigris-soft', 'thread across a selected row'],
  ['ui', 'focus-ring-color', 'paper'], ['ui', 'focus-ring-color', 'paper-raised'], ['ui', 'focus-ring-color', 'verdigris-soft'], ['ui', 'focus-ring-color', 'madder-soft'],
  ['ui', 'field-border', 'paper'], ['ui', 'field-border', 'paper-raised'],
  ['ui', 'steel', 'paper'], ['ui', 'steel', 'paper-raised'],
  ['ui', 'brass', 'paper-raised', 'outline-button border'],
  ['ui', 'ink', 'graph-node-fill', 'node outline'],
  ['ui', 'graph-edge-performed', 'paper-raised'], ['ui', 'graph-edge-inferred', 'paper-raised'], ['ui', 'thread', 'graph-node-fill', 'route over a node'],
];

export const typography = {
  families: {
    display: { name: 'Jost', stack: ["Jost", "Futura", "Century Gothic", "Avenir Next", "sans-serif"], css: '--font-display', status: 'changed' },
    body: { name: 'Source Sans 3', stack: ["Source Sans 3", "-apple-system", "Segoe UI", "Helvetica", "Arial", "sans-serif"], css: '--font-body', status: 'changed' },
    mono: { name: 'Source Code Pro', stack: ["Source Code Pro", "ui-monospace", "SF Mono", "Cascadia Code", "Roboto Mono", "Consolas", "monospace"], css: '--font-mono', status: 'changed' },
  },
  weights: [['regular', 400], ['medium', 500], ['semibold', 600], ['bold', 700]],
  // [name, px, role]
  scale: [
    ['xs', 12, 'Floor. Mono labels, eyebrows, legends.'],
    ['sm', 13, 'Data cells, captions, badges.'],
    ['base', 15, 'Body (the UI base size).'],
    ['lg', 18, 'Lead paragraph, panel titles.'],
    ['xl', 22, 'Page title (h1, Jost uppercase).'],
    ['2xl', 28, 'Section display.'],
    ['3xl', 36, 'Marketing headline.'],
    ['4xl', 48, 'Hero (README banner, release page).'],
  ],
  lineHeights: [['body', 1.5], ['display', 1.2], ['tight', 1.15]],
  tracking: [['label', '0.1em', 'Uppercase mono eyebrows and labels.'], ['tab', '0.08em', 'Uppercase mono tabs, buttons, table headers.'], ['display', '0.02em', 'Jost uppercase titles.'], ['none', '0em', 'Body text.']],
  // composite styles: [name, family, sizeKey, weight, lineHeight, tracking, transform, usage]
  styles: [
    ['label', 'mono', 'xs', 500, 'body', 'label', 'uppercase', 'Eyebrows, dt labels, legends.'],
    ['tab', 'mono', 'xs', 500, 'body', 'tab', 'uppercase', 'Tabs, mono buttons, table headers.'],
    ['data', 'body', 'sm', 400, 'body', 'none', 'none', 'Table cells, captions (tabular-nums).'],
    ['code', 'mono', 'sm', 400, 'body', 'none', 'none', 'Raw values, selectors, routes.'],
    ['body', 'body', 'base', 400, 'body', 'none', 'none', 'Reading text.'],
    ['lead', 'body', 'lg', 400, 'body', 'none', 'none', 'Lead paragraph, panel titles.'],
    ['title', 'display', 'xl', 500, 'display', 'display', 'uppercase', 'Page title (h1).'],
    ['section', 'display', '2xl', 600, 'display', 'display', 'uppercase', 'Section display.'],
    ['headline', 'display', '3xl', 700, 'display', 'display', 'uppercase', 'Marketing headline.'],
    ['hero', 'display', '4xl', 700, 'display', 'display', 'uppercase', 'Hero.'],
  ],
};

export const spacing = [['1', 4], ['2', 8], ['3', 12], ['4', 16], ['6', 24], ['8', 32], ['12', 48], ['16', 64]];
export const radius = [['none', 0, 'Panels, tables, tabs, inputs, relative chips (Pantheon default).'], ['small', 2, 'Buttons, tooltips.'], ['medium', 4, 'Cards, dialogs.'], ['large', 8, 'Marketing surfaces only.'], ['full', 9999, 'Score pills, badges, node dots.']];
export const strokes = [['hair', 1, 'Dividers, panel and table borders.'], ['thread', 2, 'The thread in the UI.'], ['thread-marketing', 3, 'The thread in marketing.'], ['accent', 3, 'Active-tab underline, notice and current-step left rule.']];

// shadows: [name, light layers, dark layers, usage]; layer = [x, y, blur, spread, hex8]
export const shadows = [
  ['none', [], [], 'Default. Panels, tables and cards are flat with a hair border (Pantheon).'],
  ['sticky', [[0, 1, 0, 0, '#c7cdd0ff']], [[0, 1, 0, 0, '#30363bff']], 'Edge of a sticky table header or pinned compare column.'],
  ['popover', [[0, 4, 12, 0, '#1e222524']], [[0, 4, 12, 0, '#0000008c']], 'Menus, tooltips, graph node popover. Always with a hair border.'],
  ['dialog', [[0, 12, 32, 0, '#1e222533']], [[0, 12, 32, 0, '#000000a6']], 'Dialogs and drawers. Always with a hair border.'],
];

export const motion = {
  durations: [['instant', 0, 'No animation.'], ['fast', 120, 'Hover, press, focus colour changes.'], ['base', 200, 'Tabs, disclosure, popover in/out.'], ['slow', 320, 'Panel and drawer slide, thread draw on a short route.'], ['sweep', 1600, 'Indeterminate progress sweep (job-sweep, linear, infinite).'], ['fold', 2800, 'The logo fold, start to settle.']],
  easings: [['standard', [0.2, 0, 0, 1], 'Most UI movement.'], ['enter', [0, 0, 0.2, 1], 'Elements entering (decelerate).'], ['exit', [0.4, 0, 1, 1], 'Elements leaving (accelerate).'], ['linear', [0, 0, 1, 1], 'Progress sweep only.'], ['fold', [0.65, 0, 0.35, 1], 'The logo fold (ease-in-out cubic, as ariadne-fold.html).']],
  // logo fold phases from logo/ariadne-fold.html: [name, delay, duration, what]
  fold: [['tangle', 0, 600, 'The tangle wiggles.'], ['leg-left', 500, 900, 'Left leg folds straight.'], ['leg-right', 900, 900, 'Right leg folds straight.'], ['clip', 1300, 700, 'The A is clipped to its frame.'], ['thread', 1400, 1100, 'The thread pulls through as the crossbar.'], ['node', 2450, 300, 'The node dot pops in at the thread end.']],
};

export const breakpoints = [['phone', 390, 'Reference phone width (iPhone 12-16). Design target for the smallest layout.'], ['split', 720, 'Split pane. At or below: one column, 44px touch targets (the existing max-width: 720px).'], ['tablet', 1024, 'Small laptop / tablet landscape. Two-column detail layouts collapse below this.'], ['desktop', 1440, 'Desktop reference width; content max width.']];

export const zIndex = [['base', 0, 'Normal flow.'], ['raised', 1, 'Sticky table header, pinned compare column, overlay outline.'], ['raised-top', 2, 'Selected overlay outline above its siblings.'], ['sticky', 10, 'Sticky topbar.'], ['dropdown', 100, 'Menus, selects.'], ['popover', 200, 'Tooltips, graph popovers.'], ['dialog', 300, 'Dialogs, drawers and their scrim.'], ['toast', 400, 'Transient notices.'], ['skip-link', 500, 'Skip link: always on top when focused.']];

export const focus = { width: 2, offset: 2, style: 'solid' };
