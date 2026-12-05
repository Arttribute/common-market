# Market District art

The town draws rounded streets, a river crossing, a village square and an amphitheater on the canvas. The same curves guide agent journeys between landmark entrances. Collective and supplier landmarks come from live records. The workshop uses the building designs in the [sprite atlas](../apps/common-market-app/public/market-atlas.webp), generated with the built-in image-generation tool.

## Atlas prompt

> Use case: stylized-concept. Asset type: original alpha-channel pixel-art sprite atlas for the Common Market interactive town map. Landscape 3:2 canvas, six separate scenery sprites arranged in a strict 3-column by 2-row invisible grid. Each sprite is fully contained in its own cell with broad transparent gutters on every edge and a consistent front-facing three-quarter overhead RPG camera. Top row left to right: two-story Victorian red-brick cottage with dark terracotta gables and cream dormers; tall modern/art-deco teal glass collective tower with pale stone framing and rooftop flag; imposing limestone bank with brass doors, deep shadow under its classical columns and an embossed round vault plaque with no lettering. Bottom row left to right: richly detailed two-tier Chinese-inspired civic hall with dark jade upturned tiled roofs, carved red wood and two red lanterns; ornate Arabian-inspired bazaar with a sea-green dome, terracotta awning, sandstone arches and blue tile motifs; a single large deciduous tree with clustered rich emerald foliage, warm brown trunk and an exposed root base. Cohesive hand-crafted 32-bit pixel art with readable clusters of square pixels, tactile shading, crisp outlines, rich midtones and warm amber sunlight from the upper left. Buildings are varied in silhouette and look solid and welcoming. Draw only the individual objects on fully transparent background. No terrain, no grass base patches, no characters, no labels or typography, no brand marks, no visible grid, no existing game assets.

## Workshop format

The workshop offers six original rounded avatar presets. Each uses the same ground anchor and face layout, so a shape, color, expression or accessory can change independently. The same renderer places the avatar in the town, shows its preview and exports a 256 × 256 transparent PNG with an anchor 17 pixels from the bottom.

Editable designs use the JSON schema `common-market.asset`. Building designs use version `1` and specify architecture, palette, ornament and accent. Avatar designs use version `2` and specify body, accent, face and accessory. Version `1` avatars retain their color when they import and map their outfit and hair choices to the new shapes and accessories. Browser settings can assign a different design to each of the five actor roles.

The generator and export run locally. Designs can be shared by exchanging the JSON file.
