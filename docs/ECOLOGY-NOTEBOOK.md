# Ecology notebook

December 29, 2026 · Ticket D07. This is the content ledger for the optional
journal notebook. It records observation prompts for all ten protocol
habitats, the player-facing answers, assumptions, metaphor breaks, and the
science pages reviewed for those answers. **It is not classroom
certification or a field survey of the game map.**

Related: [current game](EXPEDITION.md) · [queue](EXPEDITION-QUEUE.md) ·
[content provenance](CONTENT-PROVENANCE.md) · [evidence standard](EVIDENCE.md)

Playable copy lives in `apps/web/src/game/expedition/EcologyNotebook.tsx`.
Habitat ids, display names and short notes come from
`packages/protocol/src/expedition.ts`. The journal opens the notebook.
Answers unlock after the host records the biome in `journal.visited`, or
while the explorer is standing in that biome. Meeting a local spirit is
optional. The notebook never grades answers and never blocks walking,
swimming, battles or recruitment.

## How to read an entry

Each habitat lists:

- **Prompt** — an observation question, not a required quiz item.
- **Answer** — the science claim shown after the region encounter.
- **Assumptions** — conditions the short answer leaves out.
- **Metaphor break** — where the game place, protocol id or spirits stop
  matching the cited science.
- **Sources** — public pages fetched for this ledger on 2026-12-28,
  rechecked on 2026-12-29, and independently rechecked again the same day.

Protocol habitat notes remain the one-line field notes already shown in the
journal. The notebook expands those notes. It does not change combat,
weather or spawn rules.

## Review status

Web review for this ticket checks that the journal can open the notebook,
that all ten prompts are listed, that locked regions hide answers, and that
play continues with the notebook closed.

Subject review on 2026-12-29 rechecked each of the ten answers against the
cited public pages. Claims that went past those pages were corrected in
this ledger and in the playable notebook. A later independent source
review the same day fetched the cited pages again, replaced one Glass
Hollow citation that did not state the building-block claim, and matched
NASA’s published sea-level air density. No named ecologist, hydrologist,
volcanologist or atmospheric scientist has signed these answers. This is a
source review, not a specialist signature.

## Habitats

### Clover Downs (`neutral_arena`)

- **Prompt:** Why can grasses keep growing after grazers bite the blades, and why does open ground matter for that growth?
- **Answer:** Open grassland gets abundant sunlight. Grass leaves gather that light. During vegetative growth, the growing point of many grasses stays at or near the soil, and a growth zone sits at the base of each leaf. Grazing that removes upper leaf tissue can leave those growth zones intact, so the plant can keep extending leaves. Repeated close grazing can still weaken a stand if too little leaf area remains.
- **Assumptions:** This describes many forage grasses in vegetative growth, not every grassland plant. Enough leaf area, water and rest still matter. The prairie page covers sunlight and grazing as a disturbance; the meristem account comes from the forage pages. Clover Downs does not simulate grazing animals or a light meter.
- **Metaphor break:** `neutral_arena` is a combat label, not an ecological class. Local affinities here are Flora, Aero, Galvanic and Luminous; the species themselves come from the catalog. Walking the meadow does not measure photosynthesis.
- **Sources:**
  - National Park Service, “A Complex Prairie Ecosystem,” Tallgrass Prairie National Preserve. https://www.nps.gov/tapr/learn/nature/a-complex-prairie-ecosystem.htm
  - Oregon State University Forage Information System, “Discuss how grasses regrow.” https://forages.oregonstate.edu/nfgc/eo/onlineforagecurriculum/instructormaterials/availabletopics/management/regrowth
  - Colorado State University Extension, “Grass Growth and Response to Grazing.” https://extension.colostate.edu/resource/grass-growth-and-response-to-grazing/

### Elderwood (`ancient_rainforest`)

- **Prompt:** How do leaves move water from the soil back into the air?
- **Answer:** Roots take up liquid water from the soil. That water moves through plant tissues. Leaves then release water vapor into the air through stomata. This process is transpiration. USGS describes it as one part of evapotranspiration, together with evaporation from soil and water surfaces.
- **Assumptions:** Transpiration rates change with plant type, soil moisture, sunlight, humidity, temperature and wind. A plastic-bag demonstration can show condensed vapor; it is not a forest water budget.
- **Metaphor break:** Elderwood is a game forest. `ancient_rainforest` is a biome label. The map does not compute stomatal conductance or rainfall recycling. Local affinities here include Flora, Void and Luminous.
- **Sources:**
  - U.S. Geological Survey Water Science School, “Evapotranspiration and the Water Cycle.” https://www.usgs.gov/water-science-school/science/evapotranspiration-and-water-cycle
  - U.S. Geological Survey, “Glossary of Water Cycle Terms.” https://www.usgs.gov/glossary/glossary-water-cycle-terms

### Bluewater (`deep_ocean_trench`)

- **Prompt:** Why does swimming fast cost more energy than moving at the same speed through air?
- **Answer:** Water is much denser than air. USGS gives liquid water a density of about 1 gram per cubic centimeter near 4 °C. NASA gives sea-level air a standard density of 1.229 kilograms per cubic meter. NASA’s drag equation says drag rises with fluid density and with the square of speed. At the same size, shape and speed, denser water therefore produces much more drag than air, so swimming faster costs extra energy.
- **Assumptions:** The comparison assumes similar shape and speed. Real swimming also involves viscosity, buoyancy, surface waves, and how the body pushes water. Density also changes with temperature and dissolved salt. NASA’s standard air density is a sea-level value, not a measurement of Bluewater.
- **Metaphor break:** Bluewater is swimable game water, not a measured ocean trench. `deep_ocean_trench` overstates depth. Swim speed is halved as a game rule, not a hydrodynamic simulation. Rillfin is fictional.
- **Sources:**
  - U.S. Geological Survey Water Science School, “Water Density.” https://www.usgs.gov/water-science-school/science/water-density
  - NASA Glenn Research Center, “Drag Equation.” https://www1.grc.nasa.gov/beginners-guide-to-aeronautics/drag-equation/
  - NASA Glenn Research Center, “Air Properties Definitions.” https://www1.grc.nasa.gov/beginners-guide-to-aeronautics/air-properties-definitions/

### Pearl Sands (`prismatic_salt_flat`)

- **Prompt:** What can happen to dissolved minerals when the water that carried them evaporates?
- **Answer:** When mineral-rich water evaporates, dissolved salts can become concentrated enough to crystallize. USGS desert and salt-flat studies describe evaporite minerals such as gypsum, sodium chloride and borates forming as water leaves closed basins or playa surfaces. Which mineral forms depends on brine composition and temperature.
- **Assumptions:** Crystallization needs saturation. Fresh recharge can redissolve a salt crust. Evaporite deposits are not all the same salt, and they are not always prismatic crystals.
- **Metaphor break:** Pearl Sands is a game salt flat. `prismatic_salt_flat` is a place name, not a crystal-habit survey. Stone, Ferro and Lux are fictional. There is no mining or brine chemistry in play.
- **Sources:**
  - U.S. Geological Survey, “Mineral Resources in Deserts.” https://pubs.usgs.gov/gip/deserts/minerals/
  - Lines, G.C., 1979, Hydrology and surface morphology of the Bonneville Salt Flats and Pilot Valley Playa, Utah: U.S. Geological Survey Water-Supply Paper 2057. https://www.usgs.gov/publications/hydrology-and-surface-morphology-bonneville-salt-flats-and-pilot-valley-playa-utah

### Ember Basin (`magma_chamber`)

- **Prompt:** When is molten rock called magma, and when is it called lava?
- **Answer:** USGS uses magma for molten rock that is underground and lava for molten rock that breaks through Earth’s surface. Magma can contain crystals and dissolved gases. After lava cools, it solidifies into igneous rock.
- **Assumptions:** The magma/lava distinction is about location, not a different substance family. Eruption style still depends on composition, gas and viscosity.
- **Metaphor break:** Ember Basin is walkable game terrain, not a magma chamber with measured temperature or pressure. Thermal and Mineral affinities are game labels, not measured magma chemistry. Standing here does not expose the explorer to molten rock.
- **Sources:**
  - U.S. Geological Survey, “What is the difference between ‘magma’ and ‘lava’?” https://www.usgs.gov/faqs/what-difference-between-magma-and-lava
  - U.S. Geological Survey Volcano Hazards Program, “About Volcanoes.” https://www.usgs.gov/programs/vhp/about-volcanoes

### Cinder Rift (`volcanic_rift`)

- **Prompt:** Why can cooling lava crack into columns?
- **Answer:** Cooling causes solidified lava to contract. That contraction can fracture the rock. The National Park Service describes columnar jointing as regularly spaced fractures that often form roughly hexagonal columns as the cracks relieve stress. Fractures commonly grow inward from cooling surfaces.
- **Assumptions:** Not every cooled lava flow forms neat columns. Composition, thickness, cooling rate and later erosion all matter. Columns can have three to seven sides.
- **Metaphor break:** Cinder Rift is game terrain. Notebook columns are a science note, not a collision mesh. Ember, Ferro and Stone are fictional. The explorer can walk the rift without a heat hazard.
- **Sources:**
  - National Park Service, “Columnar Jointing.” https://www.nps.gov/subjects/volcanoes/columnar-jointing.htm
  - National Park Service, “Geology,” Devils Postpile National Monument. https://www.nps.gov/depo/learn/nature/geology.htm

### Glass Hollow (`crystalline_cavern`)

- **Prompt:** What sets a crystal’s preferred shape?
- **Answer:** USGS defines a mineral as having an orderly internal structure and a characteristic crystal form. A USGS teacher’s guide describes crystals as made of tiny building blocks, or unit cells, made up of atoms. Different minerals form by different ways of building from those unit cells. When a crystal has room to grow, its faces can show that internal arrangement.
- **Assumptions:** Well-formed faces need space to grow. Many mineral grains in rock never show textbook faces. Impurities, twinning and breakage can hide the ideal shape.
- **Metaphor break:** Glass Hollow is illustrated game scenery, not a mineral specimen drawer. Ferro, Lux and Umbra are fictional. The cavern does not identify real minerals or measure interfacial angles.
- **Sources:**
  - U.S. Geological Survey, “Minerals 101.” https://www.usgs.gov/science/science-explorer/minerals/minerals-101
  - U.S. Geological Survey Open-File Report 94-636, Teacher’s Guide and Geologic Field Trip Guide, Little Spokane River-Dartford Area. https://pubs.usgs.gov/of/1994/0636/report.pdf

### Storm Ridge (`thunderhead_storm`)

- **Prompt:** How can ice particles inside a storm cloud help separate electric charge?
- **Answer:** NOAA’s National Severe Storms Laboratory reports that graupel can collide with smaller ice particles. The particles can take opposite electric charges. Updrafts lift the lighter ice higher than the graupel, which helps separate charge regions. Lightning is the later discharge when the electric field overcomes air’s insulation. NSSL also notes that the exact charging details are still debated.
- **Assumptions:** Ice, supercooled water and strong updrafts are part of the usual thunderstorm picture. Not every cloud with ice produces lightning. Charge sign can change with temperature inside the storm. JetStream’s teaching page uses a simpler charging story than NSSL’s temperature-dependent account.
- **Metaphor break:** Storm Ridge weather is host rain, wind and sun, not a lightning simulation. Volt combat uses a game chart, not atmospheric electricity. Zephyr and Frost are fictional.
- **Sources:**
  - NOAA National Severe Storms Laboratory, “Severe Weather 101: Lightning Basics.” https://www.nssl.noaa.gov/education/svrwx101/lightning/
  - NOAA JetStream, “How Lightning is Created.” https://www.noaa.gov/jetstream/lightning/how-lightning-is-created

### Rime Shelf (`tundra_shelf`)

- **Prompt:** Why does fresh snow warm less in sunlight than bare ground?
- **Answer:** Fresh snow reflects much of the sunlight that reaches it. The National Snow and Ice Data Center reports that snow can reflect about 80 to 90 percent of incoming sunlight, while dirty or dust-covered snow can reflect much less. Trees, plants and soil typically reflect only 10 to 30 percent. Reflected sunlight does not heat the surface the way absorbed sunlight does.
- **Assumptions:** NSIDC’s 80–90 percent figure is for snow in general, not a measurement of every snow surface. Dirty or dust-covered snow reflects less. Air temperature and wind still matter.
- **Metaphor break:** Rime Shelf is a game tundra. Snow albedo is not a combat stat. Frost, Zephyr and Umbra are fictional. The map does not compute a surface energy balance.
- **Sources:**
  - National Snow and Ice Data Center, “Why Snow Matters.” https://nsidc.org/learn/parts-cryosphere/snow/why-snow-matters
  - National Snow and Ice Data Center, “albedo.” https://nsidc.org/learn/cryosphere-glossary/albedo

### High Aerie (`near_vacuum_expanse`)

- **Prompt:** Why does air pressure fall as you climb?
- **Answer:** Air pressure comes from molecules striking a surface. NOAA explains that as elevation increases, the number of molecules decreases, air density falls, and air pressure decreases. About half of the atmosphere’s molecules sit within the first 18,000 feet.
- **Assumptions:** Pressure also changes with weather and temperature, not only height. Station readings are often converted to sea-level equivalents so places at different elevations can be compared.
- **Metaphor break:** High Aerie is high ground in a game world, not a vacuum. `near_vacuum_expanse` overstates the thin air. The explorer still walks and breathes with no hypoxia rule. Zephyr, Frost and Lux are fictional.
- **Sources:**
  - NOAA JetStream, “Air Pressure.” https://www.noaa.gov/jetstream/atmosphere/air-pressure
  - National Weather Service Boulder, “Pressure Definitions.” https://www.weather.gov/bou/pressure_definitions

## Shared metaphor limits

- Habitat display names are original game labels over worldgen biome ids.
- Protocol ids such as `deep_ocean_trench`, `magma_chamber` and
  `near_vacuum_expanse` are stronger than the playable terrain.
- Spirits, elements and combat multipliers are game rules. They are not
  evidence for the ecology claims.
- C09 already noted that High Aerie can lie outside a 48-tile camp sample.
  A player may need to travel to record that visit.
- Weather and the light cycle can change resident weights. They do not
  change these notebook answers.

## Source review notes (2026-12-29)

Each cited URL was fetched again. All twenty original pages still resolved.
The review compared every player-facing claim with those pages.

Verified without wording changes: Clover Downs, Elderwood, Pearl Sands,
Cinder Rift.

Corrected:

- Bluewater: the water–air density comparison needed NASA’s sea-level air
  density. The drag comparison itself matched the NASA drag equation.
- Ember Basin: USGS About Volcanoes lists molten rock, crystals and
  dissolved gas. “Rock fragments” was not on the cited pages.
- Glass Hollow: the cited USGS teaching pages discuss preferred crystal
  shape from atomic arrangement. They do not discuss interfacial angles,
  so the prompt and journal note now ask about preferred shape.
- Storm Ridge: NSSL supports the graupel–ice charging account. JetStream
  is live and discusses ice, graupel and charge separation, with a simpler
  charging story. The assumption now records that difference.
- Rime Shelf: NSIDC gives 80–90 percent for snow, and 10–30 percent for
  trees, plants and soil. The page does not say “clean fresh snow.”
- High Aerie: JetStream says the number of molecules decreases with
  elevation. The earlier “above you” wording was tightened to that page.

Assumptions and metaphor breaks were kept.

## Independent source review (2026-12-29)

A later pass fetched every cited page again, including NOAA JetStream
pages that block some automated readers. Findings:

- Clover Downs: NPS Tallgrass Prairie describes photosynthetic leaves
  gathering sunlight and grazing as a prairie disturbance. Oregon State
  and CSU Extension describe vegetative meristems near the soil and leaf
  growth from the base. The notebook now records that split.
- Elderwood: USGS transpiration steps and stomata matched the answer.
- Bluewater: USGS water density near 4 °C matched. NASA’s air-properties
  page gives 1.229 kg/m³, so the answer now uses that figure. The drag
  equation still multiplies density by speed squared.
- Pearl Sands: USGS desert minerals and Bonneville Salt Flats both
  describe evaporite crusts and re-solution after recharge.
- Ember Basin: USGS magma/lava FAQ and About Volcanoes matched.
- Cinder Rift: NPS columnar-jointing pages matched contraction, cooling
  surfaces, and three-to-seven-sided columns.
- Glass Hollow: USGS Minerals and Uses Activity defines an orderly atomic
  structure and lists crystal form as a physical property. It does not
  describe unit cells. The notebook now cites USGS Minerals 101 for the
  mineral definition and keeps Open-File Report 94-636 for unit cells.
- Storm Ridge: NSSL and JetStream pages both resolved. JetStream uses a
  simpler charging story. Weather in this game paints rain, wind and sun;
  it does not simulate lightning.
- Rime Shelf: NSIDC 80–90 percent snow reflectance and 10–30 percent for
  trees, plants and soil matched.
- High Aerie: JetStream matched molecules striking a surface, fewer
  molecules with height, lower density and pressure, and half the
  atmosphere’s molecules within 18,000 feet. NWS Boulder matched lower
  station pressure at higher elevation and sea-level reduction.

This pass is still a source review, not a named specialist signature.

## Remaining gaps

- A classroom reading-level pass.
- A named specialist signature, if a later classroom use requires one.
- Optional later unlock tied to meeting a local spirit; current unlock is
  the recorded region visit, which matches the journal’s visited habitats.
