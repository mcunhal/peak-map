# Lettering: click to place, and perspective

Date: 2026-12-12
Status: design, awaiting approval

## Intent

Two changes to the Lettering (text items):

1. **Place by clicking on the sheet.** The user clicks where the text should go. No coordinates to type, and no lat/lon: the position is a spot on the paper, in millimetres.
2. **Perspective that matches the view.** By default a text item is foreshortened by the same tilt as the compass, so lettering lies on the map the way the compass does. The user can override the tilt per item.

## Goals

- Click "place on sheet" on a text item, click the sheet, and the text lands there.
- In a tilted view the lettering is squashed vertically by the look-down angle. In the 90° map view nothing changes.
- A per-item perspective setting: "follow the view" (default) or a fixed angle.
- Old text items, presets and saved URLs behave exactly as before.

## Non-goals

- Heading rotation. The text follows the **tilt only**; it never turns with the map heading.
- True keystone perspective (far end of a line narrower than the near end). The compass doesn't do it either, and at plotted label sizes it would not be visible.
- Dragging text after placing it. To move a label, click "place on sheet" again.

## Approaches considered

- **A. Per-item perspective (chosen).** Each item has `perspective`: follow the view, or an angle in degrees (90 = face-on, no squash). A title can stay flat while ground labels lie along the terrain.
- B. One global lettering perspective. Simpler, but a flat title and tilted labels can't coexist.
- C. True keystone perspective. More realistic, but inconsistent with the compass and invisible at this size.

## Design

### Perspective

The squash factor is the compass's own:

```
squash = max(0.35, sin(lookDown))      // lookDown in degrees, 90 = straight down
```

- `perspective` on an item: `null`/absent = follow the view (use the render's `lookDown`); a number = use that angle instead.
- In `placeText` the text is **rotated first, then squashed vertically** about the anchor, so a rotated label foreshortens as if it lay on the ground. With rotation 0 the order makes no difference.
- The squash applies to both the polylines and the clear-paper cut-out rings, so the cut-out still hugs the lettering.
- The floor of 0.35 is shared with the compass; it should be one exported constant, not a copy.
- `lookDown` reaches `addTextToLayers` from the worker. The camera view already has the pitch (`camera.pitch`, which is `lookDown`); the map view passes 90.

### Click placement

- A click stores `at: {x, y}` on the item: millimetres from the **drawable area's top-left corner**.
- When `at` is set it replaces the anchor point of the drawable area; the item's `anchor` then picks which point of the text block lands on the click. Clicked items default to `anchor: 'center'`.
- `dx`/`dy` stay as small nudges from that spot.
- Items without `at` use `anchor` + `dx`/`dy` exactly as today.
- The preview canvas draws the page linearly over the target rectangle (`lastTarget`), independent of the map camera. So a click converts to drawable millimetres with plain arithmetic:
  `x = (clientX - target.left) / target.width * drawable.width`, same for y. This holds in both the map and the camera view.
- A new pick mode on the sheet, separate from the symbol "click on the map" pick: the preview canvas stays visible and takes the click, the map underneath is not touched. Escape or a second click on the button cancels.
- UI: each text item gets a "place on sheet" link and a perspective control (follow view / angle). Adding text can start in place mode directly.

### Compatibility

- New fields are optional (`at`, `perspective`); missing means today's behaviour. No migration.
- Presets and URL state carry the new fields through the existing `textItems` copy.
- The default for old items is "follow the view", so a saved tilted-view poster will change slightly: its text becomes foreshortened. To keep an old poster identical, set perspective to 90 on its items. This is the requested default, but it is a visible change and worth a line in the notes.

## Touch points

- `src/core/text.js`: squash in `placeText`; `at` support; `lookDown` through `textLayers`/`addTextToLayers`.
- `src/core/compass.js`: export the squash floor/function so text and compass share it.
- `src/worker/render.worker.js`: pass `lookDown` at both `addTextToLayers` calls.
- `src/main.js` and `src/App.vue`: sheet pick mode, "place on sheet" action, perspective control.
- `src/paramInfo.js`, `AGENTS.md`/README: document the new fields.
- Tests: `src/core/text.test.js` (squash, rotate-then-squash order, `at` placement, old items unchanged, cut-outs follow the squash).

## Verification

- Unit tests above.
- In the app: place a title on the sheet in the map view and in the camera view; confirm it lands under the cursor in both. In the camera view confirm lettering is foreshortened like the compass and a perspective of 90 keeps it flat.
- Export an SVG and check that the cut-outs still clear the map behind the squashed text.
