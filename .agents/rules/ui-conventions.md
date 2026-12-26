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
