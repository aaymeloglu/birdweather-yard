# Yard birds

A live page for any [BirdWeather](https://app.birdweather.com) station: who's singing right now, today's species with playable clips drawn as field-guide sonograms, and history over time (species by day, time-of-day patterns, the station's own sensor readings, and a life list).

It's one static page with no build step and no backend. It reads BirdWeather's public GraphQL API directly from the browser and gets new detections pushed over BirdWeather's live feed, with polling as a fallback.

## Choosing a station

No station is built in. Open the page and search for a station by name, paste a station link or ID, or tap one on the map of every station that heard birds in the last day. Map tiles come from OpenStreetMap. Choosing a station puts its link, ending in `#station=<id>`, in the address bar to share or bookmark. The browser also remembers the last station opened, so the plain address brings you straight back to it and stays plain. Anything after `#` stays in the browser and isn't sent to the web server.

## Bird pages

Tap a bird's name on the station page, or search for one where you choose a station or at the top of any bird page, to open its own page at `bird.html#species=<id>`. It has a map of the past year that plays week by week, showing what share of the BirdWeather stations in each area heard the bird. Switch the map to "Last 24 hours" for a dot at every station that heard it in that time; point at or tap one to see how often and how recently, or to open that station. The page also has when stations heard it over the last 24 hours, the highest-scoring recordings, and, when you've chosen a station, how often that station has heard it. Stations that heard a bird with no other station within 800 km hearing it the same week are left off the yearly map, since those are usually misidentifications.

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
- `js/ultrasound.js` - shifts bat calls down in pitch so they can be heard
- `js/charts.js` - SVG charts (d3)
- `js/data.js`, `js/time.js`, `js/sun.js` - data shaping, station-timezone helpers, sunrise and sunset
- `js/app.js` - wires it together

Sound, identifications, photos and sensor data belong to BirdWeather and the station owners.
