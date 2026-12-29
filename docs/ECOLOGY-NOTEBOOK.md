# Ecology notebook

December 28, 2026 · Ticket D07. This is the content ledger for the optional
journal notebook. It records observation prompts for all ten protocol
habitats, the player-facing answers, assumptions, metaphor breaks, and the
science pages reviewed for those answers. **It is not a completed subject
review, classroom certification, or field survey of the game map.**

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
- **Sources** — public pages fetched for this ledger on 2026-12-28.

Protocol habitat notes remain the one-line field notes already shown in the
journal. The notebook expands those notes. It does not change combat,
weather or spawn rules.

## Review status

Web review for this ticket checks that the journal can open the notebook,
that all ten prompts are listed, that locked regions hide answers, and that
play continues with the notebook closed.

Subject review is still open. No named ecologist, hydrologist, volcanologist
or atmospheric scientist has signed these answers. Treat the ledger as a
source-checked draft until that review happens.

## Habitats

### Clover Downs (`neutral_arena`)

- **Prompt:** Why can grasses keep growing after grazers bite the blades, and why does open ground matter for that growth?
- **Answer:** Open grassland gets abundant sunlight. Grass leaves gather that light. During vegetative growth, the growing point of many grasses stays at or near the soil, and a growth zone sits at the base of each leaf. Grazing that removes upper leaf tissue can leave those growth zones intact, so the plant can keep extending leaves. Repeated close grazing can still weaken a stand if too little leaf area remains.
- **Assumptions:** This describes many forage grasses in vegetative growth, not every grassland plant. Enough leaf area, water and rest still matter. Clover Downs does not simulate grazing animals or a light meter.
- **Metaphor break:** `neutral_arena` is a combat label, not an ecological class. Bloom, Zephyr, Volt and Lux here are fictional spirits. Walking the meadow does not measure photosynthesis.
- **Sources:**
  - National Park Service, “A Complex Prairie Ecosystem,” Tallgrass Prairie National Preserve. https://www.nps.gov/tapr/learn/nature/a-complex-prairie-ecosystem.htm
  - Oregon State University Forage Information System, “Discuss how grasses regrow.” https://forages.oregonstate.edu/nfgc/eo/onlineforagecurriculum/instructormaterials/availabletopics/management/regrowth
  - Colorado State University Extension, “Grass Growth and Response to Grazing.” https://extension.colostate.edu/resource/grass-growth-and-response-to-grazing/

### Elderwood (`ancient_rainforest`)

- **Prompt:** How do leaves move water from the soil back into the air?
- **Answer:** Roots take up liquid water from the soil. That water moves through plant tissues. Leaves then release water vapor into the air through stomata. This process is transpiration. USGS describes it as one part of evapotranspiration, together with evaporation from soil and water surfaces.
- **Assumptions:** Transpiration rates change with plant type, soil moisture, sunlight, humidity, temperature and wind. A plastic-bag demonstration can show condensed vapor; it is not a forest water budget.
- **Metaphor break:** Elderwood is a game forest. `ancient_rainforest` is a biome label. The map does not compute stomatal conductance or rainfall recycling. Bloom, Umbra and Lux are fictional.
- **Sources:**
  - U.S. Geological Survey Water Science School, “Evapotranspiration and the Water Cycle.” https://www.usgs.gov/water-science-school/science/evapotranspiration-and-water-cycle
  - U.S. Geological Survey, “Glossary of Water Cycle Terms.” https://www.usgs.gov/glossary/glossary-water-cycle-terms

### Bluewater (`deep_ocean_trench`)

- **Prompt:** Why does swimming fast cost more energy than moving at the same speed through air?
- **Answer:** Water is much denser than air. USGS gives liquid water a density of about 1 gram per cubic centimeter near 4 °C. NASA’s drag equation says drag rises with fluid density and with the square of speed. At the same size, shape and speed, denser water therefore produces much more drag than air, so swimming faster costs extra energy.
- **Assumptions:** The comparison assumes similar shape and speed. Real swimming also involves viscosity, buoyancy, surface waves, and how the body pushes water. Density also changes with temperature and dissolved salt.
- **Metaphor break:** Bluewater is swimable game water, not a measured ocean trench. `deep_ocean_trench` overstates depth. Swim speed is halved as a game rule, not a hydrodynamic simulation. Rillfin is fictional.
- **Sources:**
  - U.S. Geological Survey Water Science School, “Water Density.” https://www.usgs.gov/water-science-school/science/water-density
  - NASA Glenn Research Center, “Drag Equation.” https://www1.grc.nasa.gov/beginners-guide-to-aeronautics/drag-equation/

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
- **Answer:** USGS uses magma for molten rock that is underground and lava for molten rock that breaks through Earth’s surface. Magma can contain crystals, rock fragments and dissolved gases. After lava cools, it solidifies into igneous rock.
- **Assumptions:** The magma/lava distinction is about location, not a different substance family. Eruption style still depends on composition, gas and viscosity.
- **Metaphor break:** Ember Basin is walkable game terrain, not a magma chamber with measured temperature or pressure. Ember and Stone are fictional. Standing here does not expose the explorer to molten rock.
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

- **Prompt:** What sets the angles between a crystal’s faces?
- **Answer:** A mineral has an orderly internal atomic structure. USGS teaching material describes crystals as built from repeating atomic building blocks, and notes that preferred crystal shapes follow that arrangement. Crystal form is one of the physical properties controlled by atomic structure and composition.
- **Assumptions:** Well-formed faces need space to grow. Many mineral grains in rock never show textbook faces. Impurities, twinning and breakage can hide the ideal shape.
- **Metaphor break:** Glass Hollow is illustrated game scenery, not a mineral specimen drawer. Ferro, Lux and Umbra are fictional. The cavern does not identify real minerals or measure interfacial angles.
- **Sources:**
  - U.S. Geological Survey Mineral Resources Program, “Minerals and Uses Activity.” https://www.usgs.gov/programs/mineral-resources-program/minerals-and-uses-activity
  - U.S. Geological Survey Open-File Report 94-636, Teacher’s Guide and Geologic Field Trip Guide, Little Spokane River-Dartford Area. https://pubs.usgs.gov/of/1994/0636/report.pdf

### Storm Ridge (`thunderhead_storm`)

- **Prompt:** How can ice particles inside a storm cloud help separate electric charge?
- **Answer:** NOAA’s National Severe Storms Laboratory reports that graupel can collide with smaller ice particles. The particles can take opposite electric charges. Updrafts lift the lighter ice higher than the graupel, which helps separate charge regions. Lightning is the later discharge when the electric field overcomes air’s insulation. NSSL also notes that the exact charging details are still debated.
- **Assumptions:** Ice, supercooled water and strong updrafts are part of the usual thunderstorm picture. Not every cloud with ice produces lightning. Charge sign can change with temperature inside the storm.
- **Metaphor break:** Storm Ridge weather is a host time-and-weather cosmetic, not a lightning simulation. Volt combat uses a game chart, not atmospheric electricity. Zephyr and Frost are fictional.
- **Sources:**
  - NOAA National Severe Storms Laboratory, “Severe Weather 101: Lightning Basics.” https://www.nssl.noaa.gov/education/svrwx101/lightning/
  - NOAA JetStream, “How Lightning is Created.” https://www.noaa.gov/jetstream/lightning/how-lightning-is-created

### Rime Shelf (`tundra_shelf`)

- **Prompt:** Why does fresh snow warm less in sunlight than bare ground?
- **Answer:** Fresh snow reflects much of the sunlight that reaches it. The National Snow and Ice Data Center reports that clean fresh snow can reflect about 80 to 90 percent of incoming sunlight, while trees, plants and soil typically reflect far less. Reflected sunlight does not heat the surface the way absorbed sunlight does.
- **Assumptions:** Albedo falls as snow ages, clumps, or collects dust and soot. The 80–90 percent figure is for clean fresh snow, not every snow surface. Air temperature and wind still matter.
- **Metaphor break:** Rime Shelf is a game tundra. Snow albedo is not a combat stat. Frost, Zephyr and Umbra are fictional. The map does not compute a surface energy balance.
- **Sources:**
  - National Snow and Ice Data Center, “Why Snow Matters.” https://nsidc.org/learn/parts-cryosphere/snow/why-snow-matters
  - National Snow and Ice Data Center, “albedo.” https://nsidc.org/learn/cryosphere-glossary/albedo

### High Aerie (`near_vacuum_expanse`)

- **Prompt:** Why does air pressure fall as you climb?
- **Answer:** Air pressure comes from molecules striking a surface. NOAA explains that as elevation increases, the number of molecules above you decreases, air density falls, and air pressure decreases. About half of the atmosphere’s molecules sit within the first 18,000 feet.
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

## Remaining gaps

- Independent subject review of all ten answers.
- A classroom reading-level pass.
- Optional later unlock tied to meeting a local spirit; current unlock is
  the recorded region visit, which matches the journal’s visited habitats.
