# WP0-D — Species ability pools (draft for Thomas's review)

Proposed `ability_pool` for all 100 species, fitted to each species'
morphology/theme. **Nothing ships until this table is approved** — edit any
row and send it back. Current pools still reference the retired 18-sixteen;
`rollPassives` filters those out meanwhile, so spawns stay passive-less
until this lands (by design — no default passives).

## Design rules applied

- **3 IDs per species** (matches `rollPassives` stage counts: 1 at S1, 2 at
  S2, 3 at S3).
- **Combat-only pools**: no `world`, `legend`, or `domination` families in
  wild pools — those stay earned/trainer-side so wild spawns can't roll
  capstones. (Flag: say the word if you want domination in some apex pools.)
- **Elemental passives** (edge/ward/flow) only where the theme suggests an
  element (light→LU, shadow→VO, sonic→SO, flora→FL, aqua→AQ, wind→AE).
- Mix of offense / defense / utility per species so no pool is one-note.

Format: `id | stage names | pool | rationale`

## Mammals, reptiles, birds (001–020)

| id | species | pool | rationale |
|---|---|---|---|
| 001 | Murodite / Rodentia / Megaglires | in_swift, ct_momentum, ae_ward | small→giant rodent: speed, momentum, wind ward |
| 002 | Canidra / Lupinus / Lycotherium | ct_hunt, po_might, in_swift | wolf: hunting, might, speed |
| 003 | Felidis / Panthera / Smilodex | md_flay, ct_fortune, in_swift | cat: slashing claws, crits, agility |
| 004 | Ursidex / Arctodon / Ursarctos | pm_iron, st_vitality, ct_jugg | bear: iron skin, vitality, juggernaut |
| 005 | Bovidis / Taurodont / Bosgalith | mi_ward, pm_iron, st_vitality | bovine→stone golem: mineral ward, tank |
| 006 | Cervida / Odocoil / Megaloceros | in_swift, md_lance, po_might | elk: speed, antler impale, might |
| 007 | Vulpeca / Alopex / Vulpescent | ut_tactic, in_swift, ct_fortune | fox: trickster tactics, speed, crits |
| 008 | Simidia / Pithecon / Anthropops | ut_scholar, ct_versatile, cp_conduit | ape→humanoid: scholar, versatile, conduit |
| 009 | Chiropra / Pteropod / Noctisbat | so_flow, in_swift, ct_solo | bat: sonic flow, flight speed, nocturnal solo |
| 010 | Cetacea / Mysticete / Leviathodon | st_vitality, pm_iron, ct_giant | leviathan: huge tank, giant slayer |
| 011 | Aviala / Archaeotrix / Theroraptor | md_lance, ct_hunt, in_swift | raptor bird: talon impale, hunt, speed |
| 012 | Squamis / Lacertia / Lepidosaur | ct_first, md_flay, po_might | lizard: ambush first strike, claws, might |
| 013 | Chelonia / Testudo / Cryptodira | pm_guard, pm_iron, st_vitality | turtle: guard, iron skin, vitality |
| 014 | Ophidia / Serpens / Colubridon | sx_nerve, md_conc, ct_first | snake: nerve lock, constrict concuss, ambush |
| 015 | Sauridia / Archosaur / Dinosaurox | po_brute, pm_iron, ct_jugg | dino-ox: brute force, iron skin, juggernaut |
| 016 | Crocodis / Alligatia / Eusuchus | ct_first, pm_iron, md_conc | croc: ambush, iron skin, death-roll concuss |
| 017 | Pennula / Pteryla / Plumacea | ae_ward, in_swift, ae_edge | feathered bird: wind ward, speed, zephyr edge |
| 018 | Rhamphia / Rostruma / Rhamphorhynch | md_point, md_lance, ct_first | beak: lance point, peck impale, ambush |
| 019 | Pterygea / Pterodon / Pterosaurix | ae_edge, in_swift, ct_hunt | pterosaur: wind edge, flight, dive hunt |
| 020 | Dromea / Velocir / Deinonyx | in_swift, ct_momentum, ct_first | fast raptor: speed, momentum, first strike |

## Arthropods, mollusks, invertebrates (021–031)

| id | species | pool | rationale |
|---|---|---|---|
| 021 | Arachnia / Araneae / Cheliceron | sx_nerve, sx_blood, ct_counter | spider: nerve lock, venom bleed, counter |
| 022 | Coleoptis / Scarabae / Polyphaga | pm_iron, mi_ward, pm_guard | beetle: iron skin, mineral ward, guard |
| 023 | Lepidia / Nymphal / Macrolepid | in_swift, ae_ward, ct_glass | butterfly: speed, wind ward, glass cannon |
| 024 | Crustacea / Decapoda / Malacostrax | pm_iron, md_point, pm_guard | crab: iron skin, pincer point, guard |
| 025 | Myriapia / Chilopoda / Scolopendrix | ct_momentum, sx_blood, in_swift | centipede: many hits, venom, speed |
| 026 | Mollusca / Gastropod / Cephalopodix | ut_adapt, sx_brain, pm_iron | cephalopod: adaptive ink, brain shake, shell |
| 027 | Echinia / Asteroidea / Echinodermis | rc_rapid, st_endless, pm_iron | starfish: rapid mend, endless, iron skin |
| 028 | Cnidaria / Medusoa / Scyphozoan | sx_nerve, sx_charge, ct_counter | jellyfish: nerve lock, static sting, counter |
| 029 | Annelidia / Polychaet / Clitellon | rc_rapid, st_endless, ut_resil | segmented worm: mend, endless, resilient |
| 030 | Porifera / Demospong / Calcareon | pm_guard, pm_iron, st_vitality | sponge: sessile tank — guard, iron, vitality |
| 031 | Tardigra / Tardimorph / Megagrada | ct_last, st_endless, ut_resil | tardigrade: last stand, endless, resilient |

## Fish, amphibians, early reptiles (032–050)

| id | species | pool | rationale |
|---|---|---|---|
| 032 | Osteichia / Actinopt / Sarcopterix | in_swift, aq_flow, po_might | lobe-finned fish: speed, soak flow, might |
| 033 | Chondria / Elasmob / Holocephalix | ct_hunt, po_might, md_lance | shark: hunt, might, tooth impale |
| 034 | Amphibia / Lissamph / Batrachia | rc_rapid, aq_flow, ut_adapt | amphibian: mend, soak, adaptive |
| 035 | Urodelia / Salamand / Cryptobranch | sx_burn, rc_rapid, th_ward | salamander: deep burns (fire lore), mend, heat ward |
| 036 | Salientia / Anura / Neobatrach | in_swift, ct_first, aq_flow | frog: leap speed, ambush, soak |
| 037 | Gymnophia / Caecilia / Apodan | md_conc, st_endless, po_might | caecilian: burrow concuss, endless, might |
| 038 | Nematoda / Chromador / Enoplea | sx_nerve, sx_blood, ct_solo | parasite worm: nerve, bleed, solo |
| 039 | Rotifera / Bdelloid / Monogonox | in_swift, ct_glass, ct_solo | micro-rotifer: speed, glass cannon, solo |
| 040 | Platyhel / Turbellar / Cestodan | rc_rapid, sx_blood, ut_scav | flatworm: mend, bleed, scavenger |
| 041 | Morphida / Morphogen / Polymorpha | ct_versatile, ut_adapt, cp_conduit | morphogen: versatile, adaptive, conduit |
| 042 | Sphaeria / Sphaeron / Macrodome | pm_guard, pm_iron, st_vitality | sphere/dome: tank — guard, iron, vitality |
| 043 | Acanthia / Spinosia / Acanthodon | ct_counter, md_gash, pm_iron | spiny: counter, gash, iron skin |
| 044 | Placodia / Stegoron / Placoderm | pm_iron, mi_ward, st_vitality | placoderm: armored — iron, mineral ward, vitality |
| 045 | Malacia / Malacostr / Malacotheria | st_endless, ut_adapt, rc_rapid | soft-bodied: endless, adaptive, mend |
| 046 | Ceratidia / Ceratops / Ceratomimus | md_point, po_brute, ct_first | ceratops: horn point, brute, charge |
| 047 | Caudatia / Uromastix / Uromimus | md_conc, in_swift, ct_counter | tail-lizard: tail concuss, speed, counter |
| 048 | Dentidia / Odontops / Macrodont | md_gash, po_might, sx_blood | big-tooth: gash, might, bleed |
| 049 | Ocellia / Ommatid / Ocellops | pr_keen, ut_focus2, sx_brain | eyespots: keen eye, focus fire, brain shake |
| 050 | Gnathia / Mandibula / Prognathos | md_skull, po_brute, sx_blood | jaws: skullcrack, brute, bleed |

## Dinosaur-types (051–060)

| id | species | pool | rationale |
|---|---|---|---|
| 051 | Saltidia / Salient / Saltasaur | in_swift, ct_first, md_conc | jumping dino: leap speed, ambush, landing concuss |
| 052 | Cursidia / Dromeon / Cursoris | in_swift, ct_momentum, in_quick | running dino: speed, momentum, quick draw |
| 053 | Herpidia / Herpeton / Reptilia | po_might, pm_iron, ct_versatile | basal reptile: might, iron, versatile |
| 054 | Fossidia / Fossor / Fossoria | pm_iron, st_endless, md_conc | burrower/fossil: iron, endless, burrow concuss |
| 055 | Scandidia / Scansor / Scansoria | pr_keen, in_swift, ut_focus2 | scout: keen eye, speed, focus fire |
| 056 | Nectidia / Natantia / Natator | aq_flow, in_swift, aq_edge | swimmer: soak flow, speed, tide edge |
| 057 | Volidia / Volitant / Volitantia | ae_edge, in_swift, ct_solo | flyer: wind edge, speed, solo |
| 058 | Patagidia / Patagium / Patagisaura | ae_ward, in_swift, ct_first | glider: wind ward, speed, dive ambush |
| 059 | Cryptidia / Calypto / Cryptobranch | ct_solo, ut_adapt, vo_ward | hidden: solo, adaptive, shade ward |
| 060 | Venidia / Predator / Venatorix | ct_hunt, po_might, ct_exec | apex predator: hunt, might, executioner |

## Plants, fungi, cells (061–070)

| id | species | pool | rationale |
|---|---|---|---|
| 061 | Caulidia / Stipule / Cauliflor | fl_edge, fl_flow, fl_ward | flowering plant: thorn edge, bloom flow, bark ward |
| 062 | Phyllidia / Folia / Macrophyll | fl_flow, rc_rapid, fl_ward | leaf: bloom flow (photosynthesis), mend, ward |
| 063 | Rhizidia / Radicle / Mycorrhiz | ch_bio_bloom, fl_flow, rc_rapid | mycorrhiza: overgrowth network, bloom, mend |
| 064 | Xylidia / Lignin / Xylophag | pm_iron, mi_ward, st_vitality | wood: iron skin, mineral ward, vitality |
| 065 | Sporidia / Hyphae / Sporangium | sx_fallout, sx_blood, ch_bio_bloom | fungus: fallout spores, bleed, overgrowth |
| 066 | Cytidia / Organell / Eukaryot | cp_conduit, ct_versatile, st_vitality | cell: conduit, versatile, vitality |
| 067 | Cilidia / Trichome / Polytrich | ct_counter, md_conc, ut_resil | trichome: counter (touch), concuss, resilient |
| 068 | Squamidia / Lepidon / Lepidoste | mi_ward, pm_iron, md_point | scaled: mineral ward, iron, scale point |
| 069 | Conchidia / Bivalvia / Gastropoda | pm_guard, pm_iron, st_vitality | shell: guard, iron, vitality |
| 070 | Ossicula / Chondril / Osteichthyes | pm_iron, st_vitality, md_skull | bone: iron, vitality, skullcrack |

## Sensory species (071–077)

| id | species | pool | rationale |
|---|---|---|---|
| 071 | Luxidia / Photic / Biolucid | lu_edge, lu_ward, lu_flow | bioluminescent: full light suite |
| 072 | Scotidia / Umbral / Tenebrion | vo_edge, vo_ward, ct_solo | shadow: void edge/ward, solo stalker |
| 073 | Chromidia / Pigmenta / Chromatoph | sx_brain, sx_nerve, ct_versatile | chromatophore: brain shake, nerve, versatile |
| 074 | Audidia / Sonar / Resonatus | so_edge, so_flow, ch_sonic_resonance | sonar: sonic edge/flow, resonant cascade |
| 075 | Olfacia / Olfacta / Osmaticus | pr_tracker, sx_blood, ct_hunt | scent: tracker, blood scent, hunt |
| 076 | Tactidia / Tactil / Somatosens | ct_counter, md_conc, pr_keen | touch: counter, concuss, keen |
| 077 | Radidia / Trigon / Angularis | md_point, cv_peak, pr_keen | geometry: lance point, late peak, keen |

## Math / computing species (078–100)

| id | species | pool | rationale |
|---|---|---|---|
| 078 | Modulo / Divisora / Quotientia | md_point, cv_bar, cp_conduit | division: point, bar breaker, conduit |
| 079 | Quanta / Positia / Entanglon | ch_amp_synergy, ch_elem_chain, cp_overclock | quantum: linked specs, elemental chain, overclock |
| 080 | Binaria / Octalium / Hexadecima | cp_conduit, ct_versatile, cv_bar | numeral base: conduit, versatile, bar |
| 081 | Ciphra / Codia / Cryptographa | vo_edge, vo_ward, sx_brain | cipher: void edge/ward, brain shake |
| 082 | Nodulus / Topolog / Topologia | ch_amp_synergy, ch_bio_bloom, cp_conduit | topology: linked specs, overgrowth, conduit |
| 083 | Datula / Packetia / Datagramma | cp_conduit, ch_charge_overload, ut_tactic | packet: conduit, overcharge, tactic |
| 084 | Acerva / Cumulus / Matricis | pm_guard, cp_conduit, ct_versatile | matrix: guard, conduit, versatile |
| 085 | Latebra / Bufferon / Registrix | pm_guard, pm_iron, ct_grit | buffer: guard, iron, grit (absorbs) |
| 086 | Seriatia / Parallela / Multiplex | ct_momentum, ch_multi_hit, cp_overclock | parallel: momentum, flurry, overclock |
| 087 | Apicis / Terminus / Terminalis | ct_exec, ct_last, md_skull | terminal: executioner, last stand, skullcrack |
| 088 | Fluxidia / Eutectis / Amalgama | ct_versatile, ut_adapt, cp_conduit | alloy: versatile, adaptive, conduit |
| 089 | Porta / Logica / Booleana | ct_counter, cv_bar, cp_conduit | logic gate: counter, bar, conduit |
| 090 | Iteratia / Recursiva / Recursion | ch_status_stack, ct_momentum, ch_amp_synergy | recursion: overload stacks, momentum, linked |
| 091 | Erratia / Anomalia / Exceptia | ct_glass, sx_brain, ct_counter | exception: glass cannon, brain shake, counter |
| 092 | Atypia / Parallax / Parallaxis | pr_keen, ut_focus2, cv_peak | parallax: keen, focus, late peak |
| 093 | Heurisia / Stochast / Stochastica | ct_fortune, ct_versatile, cv_flash | stochastic: fortune, versatile, flash |
| 094 | Diagnosia / Resolva / Diagnostica | pr_keen, ut_tactic, sx_brain | diagnosis: keen, tactic, brain shake |
| 095 | Stasis / Homeos / Homeostasis | st_endless, rc_rapid, ut_resil | homeostasis: endless, mend, resilient |
| 096 | Probatia / Verific / Empirica | pr_keen, ut_tactic, ct_grit | empirical: keen, tactic, grit |
| 097 | Normia / Calibra / Standardia | pm_guard, pr_keen, ut_resil | calibration: guard, keen, resilient |
| 098 | Metria / Metrica / Metrologia | pr_keen, md_point, cv_bar | metrology: keen, point, bar |
| 099 | Libridia / Aequalis / Aequilibrium | ut_resil, st_endless, pm_guard | equilibrium: resilient, endless, guard |
| 100 | Symetria / Bilatera / Symmetrica | ct_versatile, ut_resil, pm_guard | symmetry: versatile, resilient, guard |

## Review notes / open flags

1. **Domination/legend/world excluded** from wild pools — confirm, or name
   apex species (010, 033, 060, 015?) that should roll domination.
2. **Elemental coverage** is theme-driven only; if you want every species to
   have a shot at its biome's element, I can swap 1 slot per species.
3. Some defensive/utility passives (pm_guard, ut_resil, pr_keen) recur —
   intentional for tanky/scout archetypes, but I can diversify if it reads
   too samey.
4. On approval I'll: rewrite `species_catalog.json` pools, add a validation
   test (every pool id exists in the catalog), and re-run the suites.