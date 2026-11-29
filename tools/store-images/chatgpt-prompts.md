# Bilder från ChatGPT till appbutiken

Generera en bild per prompt nedan i ChatGPT och spara dem som PNG i
`tools/store-images/photos/` med exakt dessa filnamn:

| Fil | Används till | Format att be om |
|---|---|---|
| `app.png` | Appbilden (blir 1000×700, 500×350, 250×175) | Liggande 3:2 (1536×1024) |
| `scale.png` | Drivrutin "Våg (känd modell)" (1000×1000, 500×500, 75×75) | Kvadrat (1024×1024) |
| `generic_scale.png` | Drivrutin "Generisk Bluetooth-våg" | Kvadrat (1024×1024) |
| `person.png` | Drivrutin "Person" | Kvadrat (1024×1024) |

Säg sedan till Claude, som beskär och skalar dem till rätt storlekar och kopplar in dem.

**Regler från Athom att hålla koll på när du väljer bild:** ingen text, inga logotyper eller
varumärken (inte Xiaomi, inte Homey), inga mobil- eller appskärmar. Drivrutinsbilder ska ha
**helt vit bakgrund** och visa själva produkten tydligt. Undvik bilder som ser "AI-genererade"
ut (plastig hud, konstiga fötter, för perfekt) – generera om tills den ser ut som ett riktigt foto.

Prompterna är på engelska eftersom bildmodellen följer dem bättre då.

---

## 1. Appbild (`app.png`, liggande)

```
Photorealistic lifestyle photo, landscape 3:2. A bright, minimal Scandinavian bathroom in soft
morning light. On a light oak floor next to a white bath mat stands a sleek white square
tempered-glass smart bathroom scale with four small round brushed-metal electrode pads in the
corners. The scale's display is off. Calm, airy mood, natural daylight from a window on the
left, subtle green plant and a folded towel in the background, shallow depth of field with the
scale in sharp focus, slightly from above. Leave some calm empty space on the right side.
No people, no text, no numbers, no logos, no brand names, no phones or screens.
```

## 2. Våg, känd modell (`scale.png`, kvadrat)

```
Photorealistic studio product photo, square 1:1, pure white background (#FFFFFF), soft natural
shadow underneath. A white square tempered-glass smart body composition bathroom scale with four
round brushed-metal electrode pads near the corners and a small hidden LED display in the
middle (switched off). Three-quarter view from the front right, slightly from above, the scale
filling about 75% of the frame and centered. Clean e-commerce style lighting.
No text, no numbers, no logos, no brand names.
```

## 3. Generisk Bluetooth-våg (`generic_scale.png`, kvadrat)

```
Photorealistic studio product photo, square 1:1, pure white background (#FFFFFF), soft natural
shadow underneath. A round black tempered-glass digital bathroom scale with a thin silver rim
and a small rectangular LED display near the front edge (switched off). Three-quarter view from
the front right, slightly from above, the scale filling about 75% of the frame and centered.
Clean e-commerce style lighting. No text, no numbers, no logos, no brand names.
```

## 4. Person (`person.png`, kvadrat)

```
Photorealistic close-up photo, square 1:1, pure white seamless background (#FFFFFF). Two bare
feet of an adult standing naturally on a white square glass bathroom scale, seen from the front
and slightly above, cropped just above the ankles. Natural relaxed foot position, realistic skin,
soft even studio light, gentle shadow under the scale. The scale's display is off.
No text, no numbers, no logos, no brand names.
```

Tips: om ChatGPT ritar text eller siffror på displayen, svara "Remove all text and numbers
from the display, keep everything else identical."
