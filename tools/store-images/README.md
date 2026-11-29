# Store images

## Photos (current)
The App Store images are photos generated with ChatGPT from the prompts in
`chatgpt-prompts.md`; the originals are in `photos/` (app 1536×1024, drivers 1024×1024).
`photoserver.js` + `photos.html` turn them into the store sizes in a browser canvas:

- app image: centre crop to 10:7 → 1000×700 / 500×350 / 250×175 JPEG
- driver images: the semi-transparent outer pixel ring of the PNGs is replaced by the pixel
  inside it, the background connected to the edge is made pure #FFFFFF (contact shadows and
  the products are untouched), → 1000×1000 / 500×500 / 75×75 PNG (lossless, so white stays white)

```
node tools/store-images/photoserver.js .
# open http://127.0.0.1:8768/ in a browser and run  await run()  in the console
```

## Illustrations (earlier)
`art.js` + `pngserver.js` draw SVG illustrations and render them the same way (port 8767).
