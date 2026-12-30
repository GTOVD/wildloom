# Elemental forms

Wildloom creatures evolve by affinity, not by a shared palette swap.

Each species has one physical base body. When a player raises a creature, or
when the wild rolls stats and a dominant affinity, that creature leans into
one of the twelve scientific affinities and takes an elemental form of the
same species. The form stays recognizably the same animal, the way an Eevee
line stays recognizably related, but the body, silhouette, and features
change with the element.

## Rule

A recolor is not an elemental form. Wet fur, a few droplets, a glow, a few
drips, a few sparks, tiny fin nubs, a hue shift, a darker copy of the
base body, hollow eyes with a few shadow wisps, a plasma orb stamped on an
unchanged body, or speaker discs and sound rings stamped on an unchanged
body is also not an elemental form. The affinity has to change the
creature's anatomy in a way that is obvious at sprite size.

The form must remain the same species as the base body. Aqueous does not
turn a land animal into a generic fish, tadpole, or mermaid. A mouse stays
a mouse. A fox stays a fox. A bird stays a bird. Water reshapes that body:
large fins grown from the existing silhouette, visible gills, webbed feet
or flippers grown from the existing limbs, and swimming membranes. The
same identity rule applies to every affinity. Thermal does not replace the
animal with a generic fire elemental. Flora does not bury the species
until it is unreadable.

The elemental version must be heavily shaped by the affinity:

- Thermal grows heat organs, flame crests, ember vents, or scorched plating.
- Cryo grows frost fur, ice plates, frozen breath, or crystal rime.
- Aqueous grows large fins, gills, wet membranes, or a swimming body without replacing the species with a generic fish. Tiny fin nubs are not a form.
- Galvanic grows spark organs, charged anatomy, or lightning channels. A few sparks on the base body are not a form.
- Mineral grows stone hide, crystal growths, or plated mass.
- Flora grows leaves, vines, bark, flowers, or living moss.
- Aero grows wings, sails, lighter bones, or wind-swept plumage.
- Luminous grows lantern organs, radiant crests, or light-built anatomy. A glow or sparkle on the base body is not a form.
- Void grows shadow mass, hollow eyes, void vents, or a shadow-stretched silhouette. A darker recolor of the base body is not a form. Hollow eyes, a purple tint, or a few shadow wisps on an otherwise unchanged body are also not a form.
- Sonic grows resonators, oversized ears, or visible sound organs as part of the body. Speaker discs, speaker ears, tuning-fork tails, or sound rings stamped on an otherwise unchanged body are not a form.
- Corrosive grows acid glands, chemically changed anatomy, or a weathered hide. A few drips on the base body are not a form.
- Plasmic grows plasma cores, magenta energy seams, or unstable light as part of the body. A plasma orb stamped on an otherwise unchanged body is not a form.

The form may also look bigger, stronger, or more impressive than the base.
It must still read as that species.

## Files

| Body | Base file | Elemental files |
|---|---|---|
| Catalog species `001`–`100` | `apps/web/public/art/species/{id}.png` | `{id}-{affinity}.png`, for example `003-TH.png` |
| Original ten-creature cast | `ember.png`, `tide.png`, `bloom.png`, `volt.png`, `frost.png`, `stone.png`, `zephyr.png`, `umbra.png`, `lux.png`, `ferro.png` | `{cast}-{affinity}.png`, for example `ember-AQ.png` |

The original ten base files stay as they are. Their elemental forms are new
files. Catalog bases stay the physical body; catalog elemental files are
unique illustrations, not hue shifts of the base.

## Affinities

`TH` Thermal, `CY` Cryo, `AQ` Aqueous, `GA` Galvanic, `MI` Mineral, `FL` Flora,
`AE` Aero, `LU` Luminous, `VO` Void, `SO` Sonic, `CR` Corrosive, `PL` Plasmic.
