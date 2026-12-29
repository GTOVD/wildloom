"use client";

import { habitats, species, type Kind } from "@wildloom/protocol";

export type NotebookSource = { title: string; href: string };

export type NotebookEntry = {
  id: string;
  prompt: string;
  answer: string;
  assumptions: string;
  metaphorBreaks: string;
  sources: NotebookSource[];
};

/** Player-facing ecology notes. Answers stay hidden until the host records a visit. */
export const ECOLOGY_NOTEBOOK: NotebookEntry[] = [
  {
    id: "neutral_arena",
    prompt: "Why can grasses keep growing after grazers bite the blades, and why does open ground matter for that growth?",
    answer: "Open grassland gets abundant sunlight. Grass leaves are the surfaces that gather that light. During vegetative growth, the growing point of many grasses stays at or near the soil, and a growth zone sits at the base of each leaf. Grazing that removes upper leaf tissue can leave those growth zones intact, so the plant can keep extending leaves. Repeated close grazing can still weaken a stand if too little leaf area remains.",
    assumptions: "This describes many forage grasses in vegetative growth, not every grassland plant. Enough leaf area, water and rest still matter. The prairie page covers sunlight and grazing as a disturbance; the meristem account comes from the forage pages. Clover Downs does not simulate grazing animals or a light meter.",
    metaphorBreaks: "The protocol id neutral_arena is a combat label, not an ecological class. Bloom, Zephyr, Volt and Lux here are fictional spirits. Walking the meadow does not measure photosynthesis.",
    sources: [
      { title: "NPS · A Complex Prairie Ecosystem", href: "https://www.nps.gov/tapr/learn/nature/a-complex-prairie-ecosystem.htm" },
      { title: "Oregon State University · How grasses regrow", href: "https://forages.oregonstate.edu/nfgc/eo/onlineforagecurriculum/instructormaterials/availabletopics/management/regrowth" },
      { title: "CSU Extension · Grass Growth and Response to Grazing", href: "https://extension.colostate.edu/resource/grass-growth-and-response-to-grazing/" },
    ],
  },
  {
    id: "ancient_rainforest",
    prompt: "How do leaves move water from the soil back into the air?",
    answer: "Roots take up liquid water from the soil. That water moves through plant tissues. Leaves then release water vapor into the air through tiny pores called stomata. This process is transpiration. USGS describes it as one part of evapotranspiration, together with evaporation from soil and water surfaces.",
    assumptions: "Transpiration rates change with plant type, soil moisture, sunlight, humidity, temperature and wind. A plastic-bag demonstration can show condensed vapor; it is not a forest water budget.",
    metaphorBreaks: "Elderwood is a game forest with fictional Bloom, Umbra and Lux spirits. The protocol id ancient_rainforest is a biome label. The map does not compute stomatal conductance or rainfall recycling.",
    sources: [
      { title: "USGS · Evapotranspiration and the Water Cycle", href: "https://www.usgs.gov/water-science-school/science/evapotranspiration-and-water-cycle" },
      { title: "USGS · Glossary of Water Cycle Terms", href: "https://www.usgs.gov/glossary/glossary-water-cycle-terms" },
    ],
  },
  {
    id: "deep_ocean_trench",
    prompt: "Why does swimming fast cost more energy than moving at the same speed through air?",
    answer: "Water is much denser than air. USGS gives liquid water a density of about 1 gram per cubic centimeter near 4 °C. NASA gives sea-level air a standard density of 1.229 kilograms per cubic meter. NASA’s drag equation says drag rises with fluid density and with the square of speed. At the same size, shape and speed, denser water therefore produces much more drag than air, so swimming faster costs extra energy.",
    assumptions: "The comparison assumes similar shape and speed. Real swimming also involves viscosity, buoyancy, waves at the surface, and how the body pushes water. Density also changes with temperature and dissolved salt. NASA’s standard air density is a sea-level value, not a measurement of Bluewater.",
    metaphorBreaks: "Bluewater is a swimable game river or lake, not a measured ocean trench. The protocol id deep_ocean_trench overstates depth. Swim speed is halved as a game rule, not a hydrodynamic simulation. Rillfin is fictional.",
    sources: [
      { title: "USGS · Water Density", href: "https://www.usgs.gov/water-science-school/science/water-density" },
      { title: "NASA Glenn · Drag Equation", href: "https://www1.grc.nasa.gov/beginners-guide-to-aeronautics/drag-equation/" },
      { title: "NASA Glenn · Air Properties Definitions", href: "https://www1.grc.nasa.gov/beginners-guide-to-aeronautics/air-properties-definitions/" },
    ],
  },
  {
    id: "prismatic_salt_flat",
    prompt: "What can happen to dissolved minerals when the water that carried them evaporates?",
    answer: "When mineral-rich water evaporates, dissolved salts can become concentrated enough to crystallize. USGS desert and salt-flat studies describe evaporite minerals such as gypsum, sodium chloride and borates forming as water leaves closed basins or playa surfaces. Which mineral forms depends on brine composition and temperature.",
    assumptions: "Crystallization needs saturation. Fresh recharge can redissolve a salt crust. Evaporite deposits are not all the same salt, and they are not always prismatic crystals.",
    metaphorBreaks: "Pearl Sands is a game salt flat. The protocol id prismatic_salt_flat is a place name, not a crystal-habit survey. Stone, Ferro and Lux spirits are fictional. There is no mining or brine chemistry in play.",
    sources: [
      { title: "USGS · Mineral Resources in Deserts", href: "https://pubs.usgs.gov/gip/deserts/minerals/" },
      { title: "USGS · Bonneville Salt Flats hydrology", href: "https://www.usgs.gov/publications/hydrology-and-surface-morphology-bonneville-salt-flats-and-pilot-valley-playa-utah" },
    ],
  },
  {
    id: "magma_chamber",
    prompt: "When is molten rock called magma, and when is it called lava?",
    answer: "USGS uses magma for molten rock that is underground and lava for molten rock that breaks through Earth’s surface. Magma can contain crystals and dissolved gases. After lava cools, it solidifies into igneous rock.",
    assumptions: "The magma/lava distinction is about location, not a different substance family. Eruption style still depends on composition, gas and viscosity.",
    metaphorBreaks: "Ember Basin is walkable game terrain, not a magma chamber with measured temperature or pressure. Ember and Stone spirits are fictional. Standing here does not expose the explorer to molten rock.",
    sources: [
      { title: "USGS · Magma and lava", href: "https://www.usgs.gov/faqs/what-difference-between-magma-and-lava" },
      { title: "USGS · About Volcanoes", href: "https://www.usgs.gov/programs/vhp/about-volcanoes" },
    ],
  },
  {
    id: "volcanic_rift",
    prompt: "Why can cooling lava crack into columns?",
    answer: "Cooling causes solidified lava to contract. That contraction can fracture the rock. The National Park Service describes columnar jointing as regularly spaced fractures that often form roughly hexagonal columns as the cracks relieve stress. Fractures commonly grow inward from cooling surfaces.",
    assumptions: "Not every cooled lava flow forms neat columns. Composition, thickness, cooling rate and later erosion all matter. Columns can have three to seven sides.",
    metaphorBreaks: "Cinder Rift is game terrain. The columns in the notebook are a science note, not a collision mesh. Ember, Ferro and Stone spirits are fictional. The explorer can walk the rift without a heat hazard.",
    sources: [
      { title: "NPS · Columnar Jointing", href: "https://www.nps.gov/subjects/volcanoes/columnar-jointing.htm" },
      { title: "NPS · Devils Postpile geology", href: "https://www.nps.gov/depo/learn/nature/geology.htm" },
    ],
  },
  {
    id: "crystalline_cavern",
    prompt: "What sets a crystal’s preferred shape?",
    answer: "USGS defines a mineral as having an orderly internal structure and a characteristic crystal form. A USGS teacher’s guide describes crystals as made of tiny building blocks, or unit cells, made up of atoms. Different minerals form by different ways of building from those unit cells. When a crystal has room to grow, its faces can show that internal arrangement.",
    assumptions: "Well-formed faces need space to grow. Many mineral grains in rock never show textbook faces. Impurities, twinning and breakage can hide the ideal shape.",
    metaphorBreaks: "Glass Hollow is illustrated game scenery, not a mineral specimen drawer. Ferro, Lux and Umbra spirits are fictional. The cavern does not identify real minerals or measure interfacial angles.",
    sources: [
      { title: "USGS · Minerals 101", href: "https://www.usgs.gov/science/science-explorer/minerals/minerals-101" },
      { title: "USGS · Teacher’s Guide, Little Spokane River area", href: "https://pubs.usgs.gov/of/1994/0636/report.pdf" },
    ],
  },
  {
    id: "thunderhead_storm",
    prompt: "How can ice particles inside a storm cloud help separate electric charge?",
    answer: "NOAA’s National Severe Storms Laboratory reports that graupel, a form of small hail, can collide with smaller ice particles. The particles can take opposite electric charges. Updrafts lift the lighter ice higher than the graupel, which helps separate charge regions. Lightning is the later discharge when the electric field overcomes air’s insulation. NSSL also notes that the exact charging details are still debated.",
    assumptions: "Ice, supercooled water and strong updrafts are part of the usual thunderstorm picture. Not every cloud with ice produces lightning. Charge sign can change with temperature inside the storm. JetStream’s teaching page uses a simpler charging story than NSSL’s temperature-dependent account.",
    metaphorBreaks: "Storm Ridge weather is host rain, wind and sun, not a lightning simulation. Volt combat uses a game chart, not atmospheric electricity. Zephyr and Frost spirits are fictional.",
    sources: [
      { title: "NOAA NSSL · Lightning Basics", href: "https://www.nssl.noaa.gov/education/svrwx101/lightning/" },
      { title: "NOAA JetStream · How Lightning is Created", href: "https://www.noaa.gov/jetstream/lightning/how-lightning-is-created" },
    ],
  },
  {
    id: "tundra_shelf",
    prompt: "Why does fresh snow warm less in sunlight than bare ground?",
    answer: "Fresh snow reflects much of the sunlight that reaches it. The National Snow and Ice Data Center reports that snow can reflect about 80 to 90 percent of incoming sunlight, while dirty or dust-covered snow can reflect much less. Trees, plants and soil typically reflect only 10 to 30 percent. Reflected sunlight does not heat the surface the way absorbed sunlight does.",
    assumptions: "NSIDC’s 80–90 percent figure is for snow in general, not a measurement of every snow surface. Dirty or dust-covered snow reflects less. Air temperature and wind still matter.",
    metaphorBreaks: "Rime Shelf is a game tundra. Snow albedo is not a combat stat. Frost, Zephyr and Umbra spirits are fictional. The map does not compute a surface energy balance.",
    sources: [
      { title: "NSIDC · Why Snow Matters", href: "https://nsidc.org/learn/parts-cryosphere/snow/why-snow-matters" },
      { title: "NSIDC · Albedo", href: "https://nsidc.org/learn/cryosphere-glossary/albedo" },
    ],
  },
  {
    id: "near_vacuum_expanse",
    prompt: "Why does air pressure fall as you climb?",
    answer: "Air pressure comes from molecules striking a surface. NOAA explains that as elevation increases, the number of molecules decreases, air density falls, and air pressure decreases. About half of the atmosphere’s molecules sit within the first 18,000 feet.",
    assumptions: "Pressure also changes with weather and temperature, not only height. Station readings are often converted to sea-level equivalents so places at different elevations can be compared.",
    metaphorBreaks: "High Aerie is high ground in a game world, not a vacuum. The protocol id near_vacuum_expanse overstates the thin air. The explorer still walks and breathes with no hypoxia rule. Zephyr, Frost and Lux spirits are fictional.",
    sources: [
      { title: "NOAA JetStream · Air Pressure", href: "https://www.noaa.gov/jetstream/atmosphere/air-pressure" },
      { title: "NWS · Pressure Definitions", href: "https://www.weather.gov/bou/pressure_definitions" },
    ],
  },
];

const notebookById = new Map(ECOLOGY_NOTEBOOK.map(entry => [entry.id, entry]));

export function ecologyAnswerVisible(habitatId: string, visited: readonly string[], biome?: string): boolean {
  return visited.includes(habitatId) || biome === habitatId;
}

function localSpirits(kinds: Kind[] | undefined): string {
  return kinds?.map(kind => species[kind]).join(", ") ?? "";
  // Affinity labels, not species names. Species rolls vary inside each habitat.
}

export function EcologyNotebook({ visited, biome, close }: {
  visited: readonly string[]; biome: string; close: () => void;
}) {
  const ids = Object.keys(habitats);
  const recorded = ids.filter(id => ecologyAnswerVisible(id, visited, biome)).length;
  return <div className="ecology-notebook">
    <h2>Ecology notebook</h2>
    <p>Observation prompts for all ten regions. Answers appear after you enter a region. Meeting a local spirit is optional. This is not a quiz and never blocks play.</p>
    <p>{recorded} of {ids.length} region notes recorded.</p>
    {ids.map(id => {
      const habitat = habitats[id];
      const entry = notebookById.get(id);
      const open = ecologyAnswerVisible(id, visited, biome);
      if (!habitat || !entry) return null;
      return <details key={id} className="details ecology-entry" open={biome === id}>
        <summary>{habitat.name}{open ? "" : " · locked"}</summary>
        <p><b>Observe:</b> {entry.prompt}</p>
        <p>Local spirits: {localSpirits(habitat.kinds)}.</p>
        {open ? <>
          <p>{entry.answer}</p>
          <p><b>Assumptions.</b> {entry.assumptions}</p>
          <p><b>Where the metaphor breaks.</b> {entry.metaphorBreaks}</p>
          <ul className="ecology-sources">
            {entry.sources.map(source => <li key={source.href}>
              <a href={source.href} target="_blank" rel="noopener noreferrer">{source.title}</a>
            </li>)}
          </ul>
        </> : <p>Enter {habitat.name} to record this observation. You can keep exploring without opening the answer.</p>}
      </details>;
    })}
    <button type="button" className="flee" onClick={close}>Back to journal</button>
  </div>;
}
