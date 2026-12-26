# UI & Frontend Engineering Guardrails (Regular Text Generator)

Always follow these non-negotiable conventions when adding or editing UI in `src/`:

1. **Never invent CSS class names from memory**:
   - Before using any existing class name in TSX (such as primary generate CTA `.generate-btn-wrap` / `.generate-btn` / `.kbd-badge`, checkboxes `.preserve-check` / `.preserve-check-box` / `.preserve-check-label`, close buttons, or segmented tabs `.mini-segment` / `.mini-seg-btn`), verify its exact selector exists in `src/styles/theme.css` or copy directly from a sibling component.
   - Any brand-new class name MUST have a matching rule added to `src/styles/theme.css` in the same change.
   - Never ship unstyled/white native `<button>` elements; `:where(button)` reset in `theme.css` is only a fallback, never a substitute for explicit dark-neon styling.

2. **Portal all floating menus, dropdowns, and modals to `document.body`**:
   - Never render dropdowns or popovers inline inside `.panel-card` (which creates its own stacking context and gets clipped/covered by neighboring columns). Always use `createPortal(..., document.body)` with `position: fixed` and high `z-index` (`>= 1400`).

3. **Prevent accidental modal dismissal on drag-release outside**:
   - Never close a modal/fullscreen overlay with a bare `onClick={() => close()}` on the backdrop.
   - Always track `backdropDownRef.current = e.target === e.currentTarget` in `onPointerDown`, and only close in `onClick` when `backdropDownRef.current && e.target === e.currentTarget`.

4. **Zero-lag overlays & menus**:
   - Never stack `backdrop-filter: blur(...)` over large interactive SVGs/canvases.
   - Context menus (`.var-context-menu`) must use `transition: none` on hover items and `contain: layout style paint` so hover highlights track the cursor instantaneously.

5. **Always isolate BOTH single-line `@` and multi-line `@* ... *@` note streams in every chart processor**:
   - Any chart parser, transformer, organizer, or BPM/division converter (`chartBpmConvert`, `chartDivApprox`, `chartOrganizer`, `aqConverter`, `beatSwap`, `fakeOverflowFix`, `argConverter`, `noteMonitorSim`) MUST isolate **both** single-line `@...` (line-start `@`, excluding `@*`, `@NULL`, `@RRGGBB`/`@RRGGBBAA`) and multi-line `@* ... *@` overlay streams independently from the main stream before rewriting slots.
   - **Hard invariants**:
     - `@` MUST ALWAYS remain at column 0 of its line — NEVER emit `{div}` or `(BPM)` before `@` (e.g. `{32}@,` is always a bug).
     - NEVER emit a bare comma immediately after `@` without an explicit `{div}` (e.g. `@,` is always a bug); the first slot of every converted overlay stream must emit an explicit `{div}` and must NOT emit `(BPM)` inside the overlay stream.
     - Always re-wrap overlay streams via `formatNoteStreamBlock(body, maxCharsPerLine)` from `src/core/alphaSyntax.ts`.
     - When copying effects across note streams, copy ONLY note-category (`音符`) effects (`isNoteCategoryAlphaTag`), never global `显示` / `滤镜` / `媒体` effects.

6. **Multi-theme fidelity (Neon Dark/Light & MajdataAlpha Edit Dark/Light)**:
   - Never add hardcoded dark backgrounds (`#080b14`, `#0e1320`, `rgba(15, 22, 38, ...)`) or hardcoded white text (`#f8fafc`) without ensuring matching light-mode and MajdataAlpha Edit overrides exist in `src/styles/themes.css`.
   - In `alpha-dark` and `alpha-light` themes, keep ALL UI chrome strictly monochrome slate + steel-blue (`#8DBDEB` / `#356B9C`) with `3-4px` corners — no neon cyan-pink gradients or green/purple accent buttons.
