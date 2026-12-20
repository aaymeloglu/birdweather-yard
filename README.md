# Yard birds

A live page for any [BirdWeather](https://app.birdweather.com) station: who's singing right now, today's species with playable clips drawn as field-guide sonograms, and history over time (species by day, time-of-day patterns, the station's own sensor readings including a strip of sky color for each day, and a life list).

It's one static page with no build step and no backend. It reads BirdWeather's public GraphQL API directly from the browser and gets new detections pushed over BirdWeather's live feed, with polling as a fallback.

## Choosing a station

No station is built in. Open the page and search for a station by name, paste a station link or ID, or tap one on the map of every station that heard birds in the last day. Map tiles come from OpenStreetMap. Choosing a station puts its link, ending in `#station=<id>`, in the address bar to share or bookmark. The browser also remembers the last station opened, so the plain address brings you straight back to it and stays plain. Anything after `#` stays in the browser and isn't sent to the web server.

## Running locally

```sh
python3 -m http.server 8000
# open http://localhost:8000
npm test   # logic tests, Node 20+
```

## Layout

- `js/api.js` - GraphQL queries
- `js/live.js` - live detections (ActionCable subscription plus polling)
- `js/spectrogram.js` - decodes a clip, runs an STFT, draws the sonogram, plays audio
- `js/charts.js` - SVG charts (d3)
- `js/data.js`, `js/time.js`, `js/sun.js` - data shaping, station-timezone helpers, sunrise and sunset
- `js/app.js` - wires it together

Sound, identifications, photos and sensor data belong to BirdWeather and the station owners.
