# Market District art

The [sprite atlas](../public/market-atlas.webp) was generated with the built-in image-generation tool. The canvas places the landmarks from live collective and supplier records. Ground, routes and lighting are drawn locally. The interface shares controls, spacing and colors across day and night modes.

## Atlas prompt

> Use case: stylized-concept. Asset type: original alpha-channel pixel-art sprite atlas for the Common Market interactive town map. Landscape 3:2 canvas, six separate scenery sprites arranged in a strict 3-column by 2-row invisible grid. Each sprite is fully contained in its own cell with broad transparent gutters on every edge and a consistent front-facing three-quarter overhead RPG camera. Top row left to right: two-story Victorian red-brick cottage with dark terracotta gables and cream dormers; tall modern/art-deco teal glass collective tower with pale stone framing and rooftop flag; imposing limestone bank with brass doors, deep shadow under its classical columns and an embossed round vault plaque with no lettering. Bottom row left to right: richly detailed two-tier Chinese-inspired civic hall with dark jade upturned tiled roofs, carved red wood and two red lanterns; ornate Arabian-inspired bazaar with a sea-green dome, terracotta awning, sandstone arches and blue tile motifs; a single large deciduous tree with clustered rich emerald foliage, warm brown trunk and an exposed root base. Cohesive hand-crafted 32-bit pixel art with readable clusters of square pixels, tactile shading, crisp outlines, rich midtones and warm amber sunlight from the upper left. Buildings are varied in silhouette and look solid and welcoming. Draw only the individual objects on fully transparent background. No terrain, no grass base patches, no characters, no labels or typography, no brand marks, no visible grid, no existing game assets.

## Workshop format

The workshop uses reusable components from the atlas for buildings and a shared pixel silhouette for agent avatars. Each asset exports as a 256 × 256 transparent PNG with a centered ground anchor 17 pixels from the bottom. The world uses that same anchor and scales each landmark to the dimensions of the town.

Editable designs use JSON with schema `common-market.asset` and version `1`. Building designs specify architecture, palette, ornament and accent. Agent designs specify outfit, hair or hat, skin tone and accent. The workshop validates imported design values against the same collections that its generator and editor use. Agent designs can be assigned to any of the five actor roles in that browser. They appear only when that role is involved in a wallet action or a recorded session.

The generator and export run locally. Designs can be shared by exchanging the JSON file.
