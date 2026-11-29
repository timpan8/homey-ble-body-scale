# Store images

`art.js` draws the App Store images as SVG; `pngserver.js` serves them and saves PNGs
rendered by a browser (canvas, exact sizes) into the app:

```
node tools/store-images/pngserver.js .
# open http://127.0.0.1:8767/ in a browser and run  await run()  in the console
```

Sizes: app 250×175 / 500×350 / 1000×700, drivers 75×75 / 500×500 / 1000×1000.
